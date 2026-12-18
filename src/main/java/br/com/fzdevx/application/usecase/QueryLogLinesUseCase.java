/**
 * Layer: application/usecase
 * SOLID: S (single responsibility — log line querying with filter/paginate),
 *        D (depends on domain shared LogLevelMatcher)
 */
package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.LogLineDensity;
import br.com.fzdevx.application.dto.LogLineHit;
import br.com.fzdevx.application.dto.LogLineLocation;
import br.com.fzdevx.application.dto.LogLineMatches;
import br.com.fzdevx.application.dto.LogLineQuery;
import br.com.fzdevx.application.dto.LogLineRequestSpan;
import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.LogLine;
import br.com.fzdevx.domain.shared.DeadlineCharSequence;
import br.com.fzdevx.domain.shared.LogLevelMatcher;
import jakarta.enterprise.context.ApplicationScoped;

import java.lang.ref.WeakReference;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.BitSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

@ApplicationScoped
public class QueryLogLinesUseCase {

    static final int MAX_PAGE_SIZE = 15000;
    static final int MAX_REGEX_LENGTH = 500;
    static final int MAX_MATCHES = 10_000;
    static final int MAX_DENSITY_SLICES = 500;
    /** Time one request may spend matching a user-supplied regular expression. */
    static final long REGEX_BUDGET_NANOS = 3_000_000_000L;
    private static final int DEADLINE_CHECK_EVERY_LINES = 512;
    /** Selections kept for one analysis: its lines, the find and a couple of recent filters. */
    static final int CACHE_PER_ANALYSIS = 6;
    static final int CACHE_SIZE = 48;
    /** Line indexes all the cached selections may hold together (4 bytes each). */
    static final long CACHE_MAX_INDEXES = 16_000_000L;

    /**
     * Last filtered selections, least recently used first. Paging, "go to line" and "find" all
     * need the same filtered list, so it is computed once per (lines, filters) instead of on
     * every request. Bounded per analysis, so one person changing filters does not push out the
     * selection someone else is scrolling through, and by total size.
     */
    private final Map<CacheKey, CachedSelection> cache = new LinkedHashMap<>(16, 0.75f, true);

    public PaginatedResult<LogLine> queryLines(List<LogLine> allLines,
                                               String thread, String level, String search,
                                               String exclude,
                                               int page, int size) {
        return queryLines(allLines, LogLineQuery.of(thread, level, search, exclude), page, size)
                .map(LogLineHit::line);
    }

    public PaginatedResult<LogLineHit> queryLines(List<LogLine> allLines, LogLineQuery query,
                                                  int page, int size) {
        Selection selection = select(allLines, query);
        page = Math.max(0, page);
        size = Math.clamp(size, 1, MAX_PAGE_SIZE);
        int total = selection.size();
        int from = (int) Math.min((long) page * size, total);
        int to = Math.min(from + size, total);
        List<LogLineHit> data = new ArrayList<>(to - from);
        for (int i = from; i < to; i++) {
            int index = selection.lineIndex(i);
            data.add(new LogLineHit(allLines.get(index), selection.isContext(i), index));
        }
        return new PaginatedResult<>(List.copyOf(data), total, page, size);
    }

    /**
     * Resolves which page a specific line number falls on within the filtered results.
     *
     * @return the zero-indexed page number, or -1 if the line is not in the filtered results
     */
    public int resolvePageForLine(List<LogLine> allLines,
                                  String thread, String level, String search,
                                  String exclude, int lineNumber, int size) {
        return resolvePageForLine(allLines, LogLineQuery.of(thread, level, search, exclude), lineNumber, size);
    }

    public int resolvePageForLine(List<LogLine> allLines, LogLineQuery query, int lineNumber, int size) {
        LogLineLocation location = locate(allLines, query, lineNumber, null, -1, size);
        return location == null ? -1 : location.page();
    }

    /**
     * Finds a line among the filtered ones, by its position in the analysis when {@code position}
     * is not negative, otherwise by line number — within {@code sourceFile} when given, since line
     * numbers restart in every file; without it the first line with that number wins.
     *
     * @return null when the filters do not keep such a line
     */
    public LogLineLocation locate(List<LogLine> allLines, LogLineQuery query,
                                  int lineNumber, String sourceFile, int position, int size) {
        size = Math.clamp(size, 1, MAX_PAGE_SIZE);
        Selection selection = select(allLines, query);
        if (position >= 0) {
            int at = selection.indexOf(position);
            return at < 0 ? null : new LogLineLocation(at / size, position, allLines.get(position).lineNumber());
        }
        int total = selection.size();
        for (int i = 0; i < total; i++) {
            int index = selection.lineIndex(i);
            LogLine line = allLines.get(index);
            if (line.lineNumber() != lineNumber) continue;
            if (sourceFile != null && !sourceFile.equals(line.sourceFile())) continue;
            return new LogLineLocation(i / size, index, lineNumber);
        }
        return null;
    }

    /**
     * Looks for {@code find} among the lines the filters keep, without removing the others.
     * The search text of {@code query} is ignored; its regex and case options apply to {@code find}.
     */
    public LogLineMatches findMatches(List<LogLine> allLines, LogLineQuery query, String find) {
        if (find == null || find.isEmpty()) return new LogLineMatches(0, false, new int[0], new int[0], new int[0]);
        Selection selection = select(allLines, query.withSearch(null));
        Deadline deadline = new Deadline(query.regex());
        Predicate<String> finder = textMatcher(find, query.regex(), query.caseSensitive(), deadline);

        int[] lines = new int[Math.min(MAX_MATCHES, 256)];
        int[] indexes = new int[lines.length];
        int[] positions = new int[lines.length];
        int kept = 0;
        int total = 0;
        int size = selection.size();
        try {
            for (int i = 0; i < size; i++) {
                deadline.checkEvery(i);
                int lineIndex = selection.lineIndex(i);
                LogLine line = allLines.get(lineIndex);
                if (line.message() == null || !finder.test(line.message())) continue;
                total++;
                if (kept == MAX_MATCHES) continue;
                if (kept == lines.length) {
                    int grown = Math.min(MAX_MATCHES, lines.length * 2);
                    lines = Arrays.copyOf(lines, grown);
                    indexes = Arrays.copyOf(indexes, grown);
                    positions = Arrays.copyOf(positions, grown);
                }
                lines[kept] = line.lineNumber();
                indexes[kept] = i;
                positions[kept] = lineIndex;
                kept++;
            }
        } catch (DeadlineCharSequence.DeadlineExceededException e) {
            throw regexTooSlow();
        }
        return new LogLineMatches(total, total > kept, Arrays.copyOf(lines, kept), Arrays.copyOf(indexes, kept),
                Arrays.copyOf(positions, kept));
    }

    /**
     * First line, among those the filters keep, logged at or after {@code time}.
     *
     * @return the line number, or -1 when every line is older
     */
    public int resolveLineAtTime(List<LogLine> allLines, LogLineQuery query, LocalDateTime time) {
        int position = positionAtTime(allLines, query, time);
        return position < 0 ? -1 : allLines.get(position).lineNumber();
    }

    /** Position in the analysis of the first filtered line logged at or after {@code time}, or -1. */
    public int positionAtTime(List<LogLine> allLines, LogLineQuery query, LocalDateTime time) {
        if (time == null) return -1;
        Selection selection = select(allLines, query);
        int size = selection.size();
        for (int i = 0; i < size; i++) {
            int index = selection.lineIndex(i);
            LogLine line = allLines.get(index);
            if (line.timestamp() != null && !line.timestamp().isBefore(time)) return index;
        }
        return -1;
    }

    /**
     * Counts errors and warnings along the filtered lines, in at most {@code slices} equal parts,
     * so the viewer can draw where the trouble is and jump there.
     */
    public LogLineDensity density(List<LogLine> allLines, LogLineQuery query, int slices) {
        Selection selection = select(allLines, query);
        int total = selection.size();
        slices = Math.min(Math.clamp(slices, 1, MAX_DENSITY_SLICES), total);
        int[] errors = new int[slices];
        int[] warns = new int[slices];
        int[] firstLines = new int[slices];
        int[] firstPositions = new int[slices];
        Arrays.fill(firstPositions, -1);
        for (int i = 0; i < total; i++) {
            int slice = (int) ((long) i * slices / total);
            LogLine line = allLines.get(selection.lineIndex(i));
            if (firstPositions[slice] < 0) {
                firstPositions[slice] = selection.lineIndex(i);
                firstLines[slice] = line.lineNumber();
            }
            if (line.level() == null || selection.isContext(i)) continue;
            if (LogLevelMatcher.matchesLevelGroup("ERROR", line.level())) errors[slice]++;
            else if (LogLevelMatcher.matchesLevelGroup("WARN", line.level())) warns[slice]++;
        }
        return new LogLineDensity(total, errors, warns, firstLines, firstPositions);
    }

    /** Hands every line the filters keep to {@code consumer}, in order, for exporting. */
    public void forEachLine(List<LogLine> allLines, LogLineQuery query, Consumer<LogLine> consumer) {
        Selection selection = select(allLines, query);
        int total = selection.size();
        for (int i = 0; i < total; i++) consumer.accept(allLines.get(selection.lineIndex(i)));
    }

    /**
     * Finds the API call whose request and response enclose a line on the same thread, so the
     * viewer can show that request alone. A stack trace line counts as the line that logged it.
     * When calls nest, the innermost wins.
     *
     * @return null when the line is unknown, has no thread or sits in no paired call
     */
    public LogLineRequestSpan findRequestSpan(List<LogLine> allLines, List<ApiCallPair> calls,
                                              int lineNumber, String sourceFile) {
        String thread = null;
        String file = sourceFile;
        for (int i = 0; i < allLines.size(); i++) {
            LogLine line = allLines.get(i);
            // line numbers restart in every file of a composed analysis
            if (line.lineNumber() != lineNumber) continue;
            if (sourceFile != null && !sourceFile.equals(line.sourceFile())) continue;
            file = line.sourceFile();
            for (int j = i; j >= 0; j--) {
                LogLine owner = allLines.get(j);
                if (!java.util.Objects.equals(file, owner.sourceFile())) break;
                if (isContinuation(owner)) continue;
                // a parsed line without a thread belongs to no request: never borrow one from above
                thread = owner.thread();
                break;
            }
            break;
        }
        if (thread == null || calls == null) return null;
        ApiCallPair best = null;
        for (ApiCallPair call : calls) {
            if (!thread.equals(call.thread())) continue;
            if (file != null && call.sourceFile() != null && !file.equals(call.sourceFile())) continue;
            if (call.requestLineNumber() <= 0 || call.responseLineNumber() < call.requestLineNumber()) continue;
            if (lineNumber < call.requestLineNumber() || lineNumber > call.responseLineNumber()) continue;
            if (best == null || call.responseLineNumber() - call.requestLineNumber()
                    < best.responseLineNumber() - best.requestLineNumber()) {
                best = call;
            }
        }
        return best == null ? null : new LogLineRequestSpan(best.endpoint(), best.thread(), best.correlationId(),
                best.sourceFile() != null ? best.sourceFile() : file,
                best.requestLineNumber(), best.responseLineNumber(), best.durationMs());
    }

    /** A line the log pattern did not recognise: a stack trace frame or the rest of a multi-line message. */
    static boolean isContinuation(LogLine line) {
        return line.level() == null && line.timestamp() == null && line.thread() == null;
    }

    // ---- selection ---------------------------------------------------------------------

    /** The lines a query keeps, as positions in the full list. */
    private record Selection(int[] indexes, BitSet contextOnly, int allCount) {
        static Selection everything(int count) {
            return new Selection(null, null, count);
        }

        int size() {
            return indexes == null ? allCount : indexes.length;
        }

        int lineIndex(int position) {
            return indexes == null ? position : indexes[position];
        }

        boolean isContext(int position) {
            return contextOnly != null && contextOnly.get(position);
        }

        /** Where the line at {@code lineIndex} of the analysis sits in this selection, or -1. */
        int indexOf(int lineIndex) {
            if (indexes == null) return lineIndex < allCount ? lineIndex : -1;
            int at = Arrays.binarySearch(indexes, lineIndex);
            return at < 0 ? -1 : at;
        }
    }

    private record CacheKey(int listIdentity, int listSize, LogLineQuery query) {
    }

    private record CachedSelection(WeakReference<List<LogLine>> lines, Selection selection) {
    }

    private Selection select(List<LogLine> allLines, LogLineQuery query) {
        if (!query.hasFilters()) return Selection.everything(allLines.size());

        query = query.selectionKey();
        CacheKey key = new CacheKey(System.identityHashCode(allLines), allLines.size(), query);
        synchronized (cache) {
            CachedSelection cached = cache.get(key);
            if (cached != null && cached.lines().get() == allLines) return cached.selection();
        }
        // Computed outside the lock: two identical requests may both scan, which is harmless.
        Selection selection = compute(allLines, query);
        synchronized (cache) {
            cache.put(key, new CachedSelection(new WeakReference<>(allLines), selection));
            trimCache(key);
        }
        return selection;
    }

    /** Called with the cache locked, right after {@code added} went in. */
    private void trimCache(CacheKey added) {
        // an analysis that is gone must not keep its indexes alive
        cache.values().removeIf(cached -> cached.lines().get() == null);

        int sameAnalysis = 0;
        long indexes = 0;
        for (var entry : cache.entrySet()) {
            if (entry.getKey().listIdentity() == added.listIdentity()) sameAnalysis++;
            indexes += entry.getValue().selection().size();
        }
        // iteration goes from the least recently used entry on
        var eldest = cache.entrySet().iterator();
        while (eldest.hasNext() && (sameAnalysis > CACHE_PER_ANALYSIS || cache.size() > CACHE_SIZE || indexes > CACHE_MAX_INDEXES)) {
            var entry = eldest.next();
            if (entry.getKey().equals(added)) continue;
            boolean same = entry.getKey().listIdentity() == added.listIdentity();
            // over the per-analysis limit only entries of that analysis go; over a global one, any
            if (!same && cache.size() <= CACHE_SIZE && indexes <= CACHE_MAX_INDEXES) continue;
            indexes -= entry.getValue().selection().size();
            if (same) sameAnalysis--;
            eldest.remove();
        }
    }

    /** Entries held for the given lines; for tests. */
    int cachedSelections(List<LogLine> allLines) {
        synchronized (cache) {
            return (int) cache.values().stream().filter(cached -> cached.lines().get() == allLines).count();
        }
    }

    private Selection compute(List<LogLine> allLines, LogLineQuery query) {
        Deadline deadline = new Deadline(query.regex() && query.search() != null);
        Predicate<String> searchMatcher = query.search() == null ? null
                : textMatcher(query.search(), query.regex(), query.caseSensitive(), deadline);
        List<String> excludePatterns = parseExcludePatterns(query.exclude());
        String[] levels = query.level() == null ? null
                : Arrays.stream(query.level().split(",")).map(String::trim).filter(s -> !s.isEmpty()).toArray(String[]::new);
        LocalDateTime timeFrom = query.timeFrom();
        // "until 10:00:05" includes 10:00:05.999
        LocalDateTime timeToExclusive = query.timeTo() == null ? null
                : query.timeTo().getNano() == 0 ? query.timeTo().plusSeconds(1) : query.timeTo().plusNanos(1);
        boolean timeFilter = timeFrom != null || timeToExclusive != null;

        int count = allLines.size();
        BitSet matched = new BitSet(count);
        LocalDateTime lastTimestamp = null;
        // A stack trace has no level or thread of its own: it goes where the line that logged it
        // goes. The owner is only looked into when one of its lines gets past the cheap checks,
        // so a narrow range or time filter does not run the search over the whole log.
        LogLine owner = null;
        boolean ownerChecked = false;
        boolean ownerPassesAttributes = false;
        boolean ownerPassesSearch = false;
        boolean ownerExcluded = false;
        try {
            for (int i = 0; i < count; i++) {
                deadline.checkEvery(i);
                LogLine line = allLines.get(i);
                if (line.timestamp() != null) lastTimestamp = line.timestamp();
                boolean continuation = owner != null && isContinuation(line)
                        && java.util.Objects.equals(owner.sourceFile(), line.sourceFile());
                if (!continuation) {
                    owner = isContinuation(line) ? null : line;
                    ownerChecked = false;
                }
                if (query.lineFrom() > 0 && line.lineNumber() < query.lineFrom()) continue;
                if (query.lineTo() > 0 && line.lineNumber() > query.lineTo()) continue;
                if (query.sourceFile() != null && !query.sourceFile().equals(line.sourceFile())) continue;
                if (timeFilter) {
                    if (lastTimestamp == null) continue;
                    if (timeFrom != null && lastTimestamp.isBefore(timeFrom)) continue;
                    if (timeToExclusive != null && !lastTimestamp.isBefore(timeToExclusive)) continue;
                }
                if (!ownerChecked) {
                    // a line that belongs to no other is judged by itself
                    LogLine judged = owner != null ? owner : line;
                    ownerPassesAttributes = matchesAttributes(judged, query.thread(), levels);
                    ownerPassesSearch = ownerPassesAttributes && matchesSearch(judged, searchMatcher);
                    ownerExcluded = ownerPassesAttributes && isExcluded(judged, excludePatterns);
                    ownerChecked = owner != null;
                }
                if (!ownerPassesAttributes) continue;
                if (!continuation) {
                    // its own verdict was just reached: no second pass over the same text
                    if (!ownerPassesSearch || ownerExcluded) continue;
                } else {
                    // a line that is excluded takes its stack trace with it
                    if (ownerExcluded) continue;
                    // the trace of a line that was searched for comes with it; a trace line can also match by itself
                    if (!ownerPassesSearch && !matchesSearch(line, searchMatcher)) continue;
                    if (isExcluded(line, excludePatterns)) continue;
                }
                matched.set(i);
            }
        } catch (DeadlineCharSequence.DeadlineExceededException e) {
            throw regexTooSlow();
        }

        int context = query.context();
        if (context == 0) {
            return new Selection(matched.stream().toArray(), null, count);
        }
        BitSet included = new BitSet(count);
        for (int i = matched.nextSetBit(0); i >= 0; i = matched.nextSetBit(i + 1)) {
            included.set(Math.max(0, i - context), Math.min(count, i + context + 1));
        }
        int[] indexes = included.stream().toArray();
        BitSet contextOnly = new BitSet(indexes.length);
        for (int position = 0; position < indexes.length; position++) {
            if (!matched.get(indexes[position])) contextOnly.set(position);
        }
        return new Selection(indexes, contextOnly, count);
    }

    private static List<String> parseExcludePatterns(String exclude) {
        return (exclude != null && !exclude.isBlank())
                ? Arrays.stream(exclude.split(","))
                        .map(s -> s.trim().toLowerCase())
                        .filter(s -> !s.isEmpty())
                        .toList()
                : List.of();
    }

    private static boolean matchesAttributes(LogLine l, String thread, String[] levels) {
        if (thread != null && !thread.equals(l.thread())) return false;
        return levels == null || levels.length == 0 || matchesAnyLevel(levels, l.level());
    }

    private static boolean matchesSearch(LogLine l, Predicate<String> searchMatcher) {
        if (searchMatcher == null) return true;
        return l.message() != null && searchMatcher.test(l.message());
    }

    private static boolean isExcluded(LogLine l, List<String> excludePatterns) {
        if (excludePatterns.isEmpty() || l.message() == null) return false;
        String msgLower = l.message().toLowerCase();
        for (String pattern : excludePatterns) {
            if (msgLower.contains(pattern)) return true;
        }
        return false;
    }

    private static boolean matchesAnyLevel(String[] levels, String lineLevel) {
        for (String level : levels) {
            if (LogLevelMatcher.matchesLevelGroup(level, lineLevel)) return true;
        }
        return false;
    }

    // ---- text matching -----------------------------------------------------------------

    /** Wall-clock limit for one request; only enforced when a regular expression is involved. */
    private static final class Deadline {
        private final boolean enforced;
        private final long at;

        Deadline(boolean enforced) {
            this.enforced = enforced;
            this.at = System.nanoTime() + REGEX_BUDGET_NANOS;
        }

        void checkEvery(int lineIndex) {
            if (enforced && lineIndex % DEADLINE_CHECK_EVERY_LINES == 0 && System.nanoTime() - at > 0) {
                throw new DeadlineCharSequence.DeadlineExceededException();
            }
        }
    }

    private static Predicate<String> textMatcher(String text, boolean regex, boolean caseSensitive, Deadline deadline) {
        if (!regex) {
            if (caseSensitive) return message -> message.contains(text);
            String lower = text.toLowerCase();
            return message -> message.toLowerCase().contains(lower);
        }
        if (text.length() > MAX_REGEX_LENGTH) {
            throw new InvalidInputException("Regular expression is too long (max " + MAX_REGEX_LENGTH + " characters).");
        }
        Pattern pattern;
        try {
            pattern = Pattern.compile(text, caseSensitive ? 0 : Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
        } catch (PatternSyntaxException e) {
            throw new InvalidInputException("Invalid regular expression: " + e.getDescription());
        }
        return message -> {
            try {
                return pattern.matcher(new DeadlineCharSequence(message, deadline.at)).find();
            } catch (StackOverflowError e) {
                // java.util.regex recurses on repeated groups such as (.|\\s)* and runs out of stack on long lines
                throw new InvalidInputException(
                        "Regular expression is too complex for the long lines of this log. Simplify it and try again.");
            }
        };
    }

    private static InvalidInputException regexTooSlow() {
        return new InvalidInputException("Regular expression took too long to evaluate. Simplify it and try again.");
    }

    public PaginatedResult<LogLine> queryLineRange(List<LogLine> allLines,
                                                   int from, int to, String level,
                                                   int page, int size) {
        var rangeLines = allLines.stream()
                .filter(l -> l.lineNumber() >= from && l.lineNumber() <= to)
                .filter(l -> level == null || level.isBlank() || LogLevelMatcher.matchesLevelGroup(level, l.level()))
                .toList();
        return PaginatedResult.of(rangeLines, page, Math.clamp(size, 1, 1000));
    }
}
