package br.com.fzdevx.application.dto;

import java.time.LocalDateTime;

/**
 * Filters of the raw log viewer.
 *
 * @param level         one level group or several separated by commas (ERROR,WARN)
 * @param search        text a line must contain; a regular expression when {@code regex} is set
 * @param exclude       comma-separated texts a line must not contain (always literal, case-insensitive)
 * @param caseSensitive applies to {@code search} only
 * @param timeTo        inclusive; a value without a fraction covers that whole second
 * @param context       neighbouring lines kept around every matching line (0 = none)
 * @param sourceFile    only lines read from this file (analyses composed from several files)
 * @param lineFrom      first line number kept (0 = no lower bound)
 * @param lineTo        last line number kept (0 = no upper bound)
 */
public record LogLineQuery(String thread, String level, String search, String exclude,
                           boolean regex, boolean caseSensitive,
                           LocalDateTime timeFrom, LocalDateTime timeTo, int context,
                           String sourceFile, int lineFrom, int lineTo) {

    public static final int MAX_CONTEXT = 100;

    public LogLineQuery(String thread, String level, String search, String exclude,
                        boolean regex, boolean caseSensitive,
                        LocalDateTime timeFrom, LocalDateTime timeTo, int context) {
        this(thread, level, search, exclude, regex, caseSensitive, timeFrom, timeTo, context, null, 0, 0);
    }

    public LogLineQuery {
        thread = blankToNull(thread);
        level = blankToNull(level);
        search = (search == null || search.isEmpty()) ? null : search;
        exclude = blankToNull(exclude);
        context = Math.clamp(context, 0, MAX_CONTEXT);
        sourceFile = blankToNull(sourceFile);
        lineFrom = Math.max(0, lineFrom);
        lineTo = Math.max(0, lineTo);
    }

    public static LogLineQuery of(String thread, String level, String search, String exclude) {
        return new LogLineQuery(thread, level, search, exclude, false, false, null, null, 0);
    }

    public boolean hasFilters() {
        return thread != null || level != null || search != null || exclude != null
                || timeFrom != null || timeTo != null
                || sourceFile != null || lineFrom > 0 || lineTo > 0;
    }

    /** The same filters without the search text, used when the text is only being looked for. */
    public LogLineQuery withSearch(String newSearch) {
        return new LogLineQuery(thread, level, newSearch, exclude, regex, caseSensitive, timeFrom, timeTo, context,
                sourceFile, lineFrom, lineTo);
    }

    /**
     * The query as far as it decides which lines are kept: without a search text the regex and
     * case options change nothing, so two queries that differ only there select the same lines.
     */
    public LogLineQuery selectionKey() {
        if (search != null || (!regex && !caseSensitive)) return this;
        return new LogLineQuery(thread, level, null, exclude, false, false, timeFrom, timeTo, context,
                sourceFile, lineFrom, lineTo);
    }

    private static String blankToNull(String s) {
        return (s == null || s.isBlank()) ? null : s;
    }
}
