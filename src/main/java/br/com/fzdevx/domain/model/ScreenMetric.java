package br.com.fzdevx.domain.model;

import java.time.LocalDateTime;
import java.util.List;

/**
 * One web-client metric event (a screen being opened, a search being run), logged by the
 * application as a single self-contained line: a marker followed by a JSON document. Unlike an
 * API call there is no request/response pair to match — the line already carries the duration.
 *
 * <p>{@code openMs} is -1 and {@code openSource}/{@code firstOpen} are null when the event has
 * no "open" section (a SEARCH, for example). The timestamp is the moment the line was written,
 * which is the end of the measured action.
 */
public record ScreenMetric(
        String action,
        String screen,
        String user,
        String client,
        long durationMs,
        String status,
        String openSource,
        Boolean firstOpen,
        long openMs,
        List<Grid> grids,
        String thread,
        LocalDateTime timestamp,
        int lineNumber,
        String sourceFile
) {

    /** A grid loaded by the screen: one count query plus one fetch per page. */
    public record Grid(String grid, String search, int filters, long total, long countMs,
                       int errors, List<Page> pages) {

        /** Time spent fetching rows, without the count query. */
        public long fetchMs() {
            long sum = 0;
            for (Page p : pages) sum += Math.max(0, p.ms());
            return sum;
        }

        public long totalMs() {
            return Math.max(0, countMs) + fetchMs();
        }
    }

    /** {@code rows} is -1 when the fetch did not report it (it failed). */
    public record Page(int offset, int limit, int rows, long ms) {}

    /** When the measured action began: the line is written at its end. Null without a timestamp. */
    public LocalDateTime startTimestamp() {
        return timestamp == null ? null : timestamp.minusNanos(Math.max(0, durationMs) * 1_000_000);
    }

    public boolean failed() {
        return status != null && !"OK".equalsIgnoreCase(status);
    }

    /** Time spent loading data for all grids of the event. */
    public long dataMs() {
        long sum = 0;
        for (Grid g : grids) sum += g.totalMs();
        return sum;
    }
}
