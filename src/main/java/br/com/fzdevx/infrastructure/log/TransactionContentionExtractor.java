package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.ContentionEvent;
import br.com.fzdevx.domain.model.ContentionType;
import br.com.fzdevx.domain.model.LogLine;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Finds transaction contention (optimistic lock failures, work on a transaction marked for
 * rollback, sessions killed while idle in a transaction, deadlocks, lock timeouts) and says which
 * EJB component failed with it.
 *
 * <p>One failure is logged several times: by Hibernate, by each EJB up the call chain
 * ({@code WFLYEJB0034 ... on component X for method ...}) and again in the stack trace. Counting
 * lines would overstate it, so records of the same type on the same thread that follow each other
 * within {@link #INCIDENT_GAP_MS} are folded into one incident, for at most
 * {@link #INCIDENT_MAX_SPAN_MS}. A loop that fails on every iteration must not collapse into one, so
 * a new incident also starts when a component shows up a second time or when a record that names
 * no component repeats a log message the incident already has.
 */
public class TransactionContentionExtractor {

    static final long INCIDENT_GAP_MS = 1000;
    static final long INCIDENT_MAX_SPAN_MS = 5000;
    /** How far after "for method" the opening parenthesis of the signature may be. */
    private static final int MAX_SIGNATURE_PREFIX = 1000;
    private static final int SIGNATURE_MESSAGE_LENGTH = 200;
    private static final int MAX_MESSAGE_LENGTH = 500;

    private record Marker(ContentionType type, String text) {}

    // Case-sensitive on purpose, as in CriticalIssueDetector: these are class names and server codes.
    private static final List<Marker> MARKERS = List.of(
            new Marker(ContentionType.IDLE_IN_TRANSACTION, "idle-in-transaction timeout"),
            new Marker(ContentionType.MARKED_ROLLBACK, "IJ031070"),
            new Marker(ContentionType.MARKED_ROLLBACK, "STATUS_MARKED_ROLLBACK"),
            new Marker(ContentionType.DEADLOCK, "deadlock detected"),
            new Marker(ContentionType.DEADLOCK, "Deadlock found when trying to get lock"),
            new Marker(ContentionType.LOCK_TIMEOUT, "Lock wait timeout exceeded"),
            new Marker(ContentionType.LOCK_TIMEOUT, "canceling statement due to lock timeout"),
            new Marker(ContentionType.LOCK_TIMEOUT, "LockTimeoutException"),
            new Marker(ContentionType.LOCK_TIMEOUT, "PessimisticLockException"),
            new Marker(ContentionType.OPTIMISTIC_LOCK, "StaleStateException"),
            new Marker(ContentionType.OPTIMISTIC_LOCK, "StaleObjectStateException"),
            new Marker(ContentionType.OPTIMISTIC_LOCK, "OptimisticLockException"),
            new Marker(ContentionType.OPTIMISTIC_LOCK, "Batch update returned unexpected row count")
    );

    private static final String EJB_FAILURE_CODE = "WFLYEJB0034";
    private static final String ON_COMPONENT = "on component ";
    private static final String FOR_METHOD = " for method ";
    private static final List<String> STATEMENT_INTROS = List.of("SQL: ", "Batch entry ");
    private static final List<String> STATEMENT_VERBS = List.of("update ", "delete from ", "insert into ");
    /** How far after the introduction the table name may end (the SQL comment names the entity class). */
    private static final int MAX_STATEMENT_PREFIX = 600;

    /** {@code truncated} is true when the log had more incidents than {@code maxEvents}. */
    public record Result(List<ContentionEvent> events, boolean truncated) {}

    private static final class Incident {
        final ContentionType type;
        final Set<String> components = new LinkedHashSet<>();
        /** Log messages that reported the incident, to tell a repetition from the same failure going on. */
        final Set<String> signatures = new java.util.HashSet<>();
        final String thread;
        final LocalDateTime start;
        LocalDateTime last;
        final int lineNumber;
        final String sourceFile;
        final String message;
        String table;

        Incident(ContentionType type, String thread, LocalDateTime start, int lineNumber,
                 String sourceFile, String message) {
            this.type = type;
            this.thread = thread;
            this.start = start;
            this.last = start;
            this.lineNumber = lineNumber;
            this.sourceFile = sourceFile;
            this.message = message;
        }

        ContentionEvent toEvent() {
            return new ContentionEvent(type, List.copyOf(components), thread, start, lineNumber, sourceFile, message, table);
        }
    }

    /** A log record: a line the preset recognized plus the unrecognized lines (stack trace) under it. */
    private static final class Record {
        String thread;
        LocalDateTime timestamp;
        int lineNumber;
        String sourceFile;
        String component;
        ContentionType type;
        String message;
        /** Logger and start of the message, when the recognized line itself (not its stack trace) matched. */
        String signature;
        String table;
    }

    /**
     * @param maxEvents incidents kept, in log order. Zero or negative means no limit.
     */
    public Result extract(List<LogLine> lines, int maxEvents, AtomicBoolean cancelled) {
        // Incidents enter the list when they open, so the limit keeps the first ones of the log.
        List<Incident> incidents = new ArrayList<>();
        Map<String, Incident> open = new HashMap<>();
        boolean[] truncated = {false};
        Record current = null;
        int index = 0;

        for (LogLine line : lines) {
            if (++index % 5000 == 0 && cancelled != null && cancelled.get()) {
                throw new CancellationException("Analysis cancelled");
            }
            String message = line.message();
            boolean continuation = line.timestamp() == null && line.thread() == null;
            if (!continuation || current == null || !java.util.Objects.equals(current.sourceFile, line.sourceFile())) {
                close(current, open, incidents, maxEvents, truncated);
                current = new Record();
                current.thread = line.thread();
                current.timestamp = line.timestamp();
                current.lineNumber = line.lineNumber();
                current.sourceFile = line.sourceFile();
                if (message != null && message.contains(EJB_FAILURE_CODE)) {
                    current.component = ejbComponent(message);
                }
            }
            if (message == null) continue;
            // Any line of the record may quote the statement, not only the one that names the failure.
            if (current.table == null) current.table = statementTable(message);
            ContentionType type = classify(message);
            if (type == null) continue;
            // The whole record decides, not its first matching line: a wrapper exception in the header
            // (PessimisticLockException) must not hide the deadlock named in its "Caused by".
            if (current.type == null || type.ordinal() < current.type.ordinal()) {
                current.type = type;
                current.message = shorten(message);
            }
            if (line.lineNumber() == current.lineNumber && !continuation) {
                String text = message.strip();
                current.signature = line.logger() + "|"
                        + (text.length() <= SIGNATURE_MESSAGE_LENGTH ? text : text.substring(0, SIGNATURE_MESSAGE_LENGTH));
            }
        }
        close(current, open, incidents, maxEvents, truncated);
        List<ContentionEvent> events = new ArrayList<>(incidents.size());
        for (Incident incident : incidents) events.add(incident.toEvent());
        events.sort(Comparator.comparing(ContentionEvent::sourceFile, Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparingInt(ContentionEvent::lineNumber));
        return new Result(events, truncated[0]);
    }

    /**
     * "... on component FooBean for method public abstract void a.b.Foo.doIt(java.lang.Long) throws ..."
     * gives "FooBean.doIt". Read with index scans, not a regex: the line comes from an uploaded file
     * and can be arbitrarily long.
     */
    static String ejbComponent(String message) {
        int start = message.indexOf(ON_COMPONENT);
        if (start < 0) return null;
        start += ON_COMPONENT.length();
        int end = message.indexOf(' ', start);
        if (end <= start || !message.startsWith(FOR_METHOD, end)) return null;
        int signature = end + FOR_METHOD.length();
        int limit = Math.min(message.length(), signature + MAX_SIGNATURE_PREFIX);
        int paren = -1;
        for (int i = signature; i < limit; i++) {
            if (message.charAt(i) == '(') {
                paren = i;
                break;
            }
        }
        if (paren < 0) return null;
        int nameStart = paren;
        while (nameStart > signature && isNameChar(message.charAt(nameStart - 1))) nameStart--;
        if (nameStart == paren) return null;
        return message.substring(start, end) + "." + message.substring(nameStart, paren);
    }

    /**
     * Table of the statement Hibernate quotes when a batch fails, e.g.
     * {@code ... SQL: /* update org.mywms.model.StockUnit *&#47; update mywms_stockunit set ...} or
     * {@code Batch entry 0 /* update ... *&#47; update spk_customerorder_integration set ...}.
     * Null when the line quotes no statement. Index scans over a bounded window, as in
     * {@link #ejbComponent}: the line can be arbitrarily long.
     */
    static String statementTable(String message) {
        // Every introduction is tried, earliest first: "SQL: " may also sit inside a string literal
        // of the statement a "Batch entry" quotes. Each index is looked up again only once the scan
        // has passed it, so a line full of introductions is still read in one pass.
        int[] next = new int[STATEMENT_INTROS.size()];
        java.util.Arrays.fill(next, -2);
        int from = 0;
        while (true) {
            int intro = -1;
            for (int i = 0; i < next.length; i++) {
                if (next[i] != -1 && next[i] < from) next[i] = message.indexOf(STATEMENT_INTROS.get(i), from);
                if (next[i] >= 0 && (intro < 0 || next[i] < next[intro])) intro = i;
            }
            if (intro < 0) return null;
            String table = tableAfter(message, next[intro] + STATEMENT_INTROS.get(intro).length());
            if (table != null) return table;
            from = next[intro] + 1;
        }
    }

    private static String tableAfter(String message, int at) {
        int limit = Math.min(message.length(), at + MAX_STATEMENT_PREFIX);
        // "Batch entry 12 " carries the entry number before the statement
        while (at < limit && (Character.isDigit(message.charAt(at)) || message.charAt(at) == ' ')) at++;
        if (message.startsWith("/*", at)) {
            int end = message.indexOf("*/", at);
            if (end < 0 || end >= limit) return null;
            at = end + 2;
        }
        while (at < limit && message.charAt(at) == ' ') at++;
        for (String verb : STATEMENT_VERBS) {
            if (!message.regionMatches(true, at, verb, 0, verb.length())) continue;
            int start = at + verb.length();
            int end = start;
            while (end < limit && isTableChar(message.charAt(end))) end++;
            return end > start ? message.substring(start, end).toLowerCase(java.util.Locale.ROOT) : null;
        }
        return null;
    }

    private static boolean isTableChar(char c) {
        return Character.isLetterOrDigit(c) || c == '_' || c == '.' || c == '$';
    }

    private static boolean isNameChar(char c) {
        return Character.isLetterOrDigit(c) || c == '_' || c == '$';
    }

    private void close(Record record, Map<String, Incident> open, List<Incident> incidents,
                       int maxEvents, boolean[] truncated) {
        if (record == null || record.type == null) return;
        String key = record.sourceFile + "|" + record.thread + "|" + record.type;
        Incident incident = open.get(key);
        if (incident == null || !continues(incident, record)) {
            if (maxEvents > 0 && incidents.size() >= maxEvents) {
                truncated[0] = true;
                // Nothing may be folded into the incident this record would have replaced.
                open.remove(key);
                return;
            }
            incident = new Incident(record.type, record.thread, record.timestamp, record.lineNumber,
                    record.sourceFile, record.message);
            incidents.add(incident);
            open.put(key, incident);
        }
        if (record.component != null) incident.components.add(record.component);
        if (incident.table == null) incident.table = record.table;
        if (record.signature != null) incident.signatures.add(record.signature);
        if (record.timestamp != null) incident.last = record.timestamp;
    }

    /** Whether the record is one more report of the failure the incident stands for. */
    private static boolean continues(Incident incident, Record record) {
        if (record.timestamp == null || incident.last == null || incident.start == null) return false;
        if (Duration.between(incident.last, record.timestamp).toMillis() > INCIDENT_GAP_MS) return false;
        if (Duration.between(incident.start, record.timestamp).toMillis() > INCIDENT_MAX_SPAN_MS) return false;
        // Two statements on different tables are two failures, however close together.
        if (record.table != null && incident.table != null && !record.table.equals(incident.table)) return false;
        if (record.component != null) return !incident.components.contains(record.component);
        // A record that names no EJB starts a new failure when it is the same message again.
        return record.signature == null || !incident.signatures.contains(record.signature);
    }

    static ContentionType classify(String message) {
        for (Marker marker : MARKERS) {
            if (message.contains(marker.text())) return marker.type();
        }
        return null;
    }

    private static String shorten(String message) {
        String trimmed = message.strip();
        return trimmed.length() <= MAX_MESSAGE_LENGTH ? trimmed : trimmed.substring(0, MAX_MESSAGE_LENGTH) + "…";
    }
}
