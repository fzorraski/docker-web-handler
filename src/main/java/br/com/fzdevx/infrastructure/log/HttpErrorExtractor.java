package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.HttpRequestError;
import br.com.fzdevx.domain.model.LogLine;
import br.com.fzdevx.domain.model.OrphanRequest;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Extracts the requests that ended in HTTP 500: Undertow logs
 * {@code UT005023: Exception handling request to <url>: <exception>} followed by the stack trace.
 * The last {@code Caused by} of that trace is kept as the root cause, and the error is linked to
 * the orphan request (a Request with no Response) the same thread left just before it. "Just
 * before" means the thread completed no other call in between: an older orphan belongs to some
 * earlier failure, not to this one.
 */
public class HttpErrorExtractor {

    private static final String CODE = "UT005023";
    private static final Pattern HEADER = Pattern.compile(
            "Exception handling request to (\\S+?)(?::\\s+(.*))?$", Pattern.DOTALL);
    private static final String CAUSED_BY = "Caused by: ";
    private static final int MAX_CAUSE_LENGTH = 500;

    /** {@code truncated} is true when the log had more errors than {@code maxEvents}. */
    public record Result(List<HttpRequestError> errors, boolean truncated) {}

    private static final class Pending {
        final LogLine header;
        final String url;
        final String exception;
        String lastCause;

        Pending(LogLine header, String url, String exception) {
            this.header = header;
            this.url = url;
            this.exception = exception;
        }
    }

    /**
     * @param orphans   orphan requests of the same analysis, used to find the request behind each error
     * @param apiCalls  paired calls of the same analysis; one between an orphan and an error rules the link out
     * @param maxEvents errors kept, in log order. Zero or negative means no limit.
     */
    public Result extract(List<LogLine> lines, List<OrphanRequest> orphans, List<ApiCallPair> apiCalls,
                          int maxEvents, AtomicBoolean cancelled) {
        // file|thread -> request line -> orphan
        Map<String, TreeMap<Integer, OrphanRequest>> orphansByThread = new HashMap<>();
        if (orphans != null) {
            for (OrphanRequest orphan : orphans) {
                orphansByThread.computeIfAbsent(orphan.sourceFile() + "|" + orphan.thread(), _ -> new TreeMap<>())
                        .put(orphan.lineNumber(), orphan);
            }
        }

        // file|thread -> lines where that thread started a call that did get its response
        Map<String, TreeSet<Integer>> pairedByThread = new HashMap<>();
        if (apiCalls != null) {
            for (ApiCallPair call : apiCalls) {
                pairedByThread.computeIfAbsent(call.sourceFile() + "|" + call.thread(), _ -> new TreeSet<>())
                        .add(call.requestLineNumber());
            }
        }

        // file|thread|line of the orphans already linked; local, the extractor is shared by concurrent analyses
        Set<String> claimed = new HashSet<>();
        List<HttpRequestError> errors = new ArrayList<>();
        boolean truncated = false;
        Pending pending = null;
        int index = 0;

        for (LogLine line : lines) {
            if (++index % 5000 == 0 && cancelled != null && cancelled.get()) {
                throw new CancellationException("Analysis cancelled");
            }
            String message = line.message();
            boolean continuation = line.timestamp() == null && line.thread() == null;
            if (continuation && pending != null && Objects.equals(pending.header.sourceFile(), line.sourceFile())) {
                if (message != null && message.startsWith(CAUSED_BY)) pending.lastCause = message;
                continue;
            }
            if (pending != null) {
                if (maxEvents > 0 && errors.size() >= maxEvents) {
                    truncated = true;
                    pending = null;
                    break;
                }
                errors.add(build(pending, orphansByThread, pairedByThread, claimed));
                pending = null;
            }
            if (message == null || !message.contains(CODE)) continue;
            Matcher m = HEADER.matcher(message);
            if (!m.find()) continue;
            String url = m.group(1);
            // "... request to /api/x:" with the exception on the next line leaves the separator on the URL.
            if (m.group(2) == null && url.length() > 1 && url.endsWith(":")) url = url.substring(0, url.length() - 1);
            pending = new Pending(line, url, m.group(2));
        }
        if (pending != null) {
            if (maxEvents > 0 && errors.size() >= maxEvents) truncated = true;
            else errors.add(build(pending, orphansByThread, pairedByThread, claimed));
        }
        return new Result(errors, truncated);
    }

    private HttpRequestError build(Pending pending, Map<String, TreeMap<Integer, OrphanRequest>> orphansByThread,
                                   Map<String, TreeSet<Integer>> pairedByThread, Set<String> claimed) {
        LogLine header = pending.header;
        String exception = pending.exception == null ? "" : pending.exception.strip();
        String cause = pending.lastCause != null
                ? pending.lastCause.substring(CAUSED_BY.length()).strip()
                : exception;

        OrphanRequest request = null;
        String threadKey = header.sourceFile() + "|" + header.thread();
        TreeMap<Integer, OrphanRequest> candidates = orphansByThread.get(threadKey);
        if (candidates != null) {
            var entry = candidates.lowerEntry(header.lineNumber());
            // The nearest request the thread left open is the only candidate. If an earlier error
            // already took it, this error's own request was not logged; reaching further back would
            // link it to an unrelated one.
            if (entry != null && notAfter(entry.getValue().timestamp(), header.timestamp())
                    && !completedCallBetween(pairedByThread.get(threadKey), entry.getKey(), header.lineNumber())
                    && claimed.add(threadKey + "|" + entry.getKey())) {
                request = entry.getValue();
            }
        }

        return new HttpRequestError(
                pending.url, header.thread(), header.timestamp(),
                typeOf(exception), typeOf(cause), shorten(cause),
                header.lineNumber(), header.sourceFile(),
                request != null ? request.lineNumber() : null,
                request != null ? request.endpoint() : null);
    }

    private static boolean completedCallBetween(TreeSet<Integer> pairedRequestLines, int requestLine, int errorLine) {
        if (pairedRequestLines == null) return false;
        Integer next = pairedRequestLines.higher(requestLine);
        return next != null && next < errorLine;
    }

    private static boolean notAfter(LocalDateTime request, LocalDateTime error) {
        return request == null || error == null || !request.isAfter(error);
    }

    /** "a.b.FooException: message" -> "a.b.FooException". */
    static String typeOf(String exception) {
        if (exception == null || exception.isBlank()) return null;
        int end = 0;
        while (end < exception.length()) {
            char c = exception.charAt(end);
            if (c == ':' || Character.isWhitespace(c)) break;
            end++;
        }
        return end == 0 ? null : exception.substring(0, end);
    }

    private static String shorten(String text) {
        if (text == null || text.isEmpty()) return null;
        return text.length() <= MAX_CAUSE_LENGTH ? text : text.substring(0, MAX_CAUSE_LENGTH) + "…";
    }
}
