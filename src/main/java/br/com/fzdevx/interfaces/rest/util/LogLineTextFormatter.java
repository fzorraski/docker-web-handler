package br.com.fzdevx.interfaces.rest.util;

import br.com.fzdevx.domain.model.LogLine;

import java.time.format.DateTimeFormatter;

/** Writes a parsed log line back as one line of text for the raw log export. */
public final class LogLineTextFormatter {

    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS");

    private LogLineTextFormatter() {
    }

    /** "2026-03-30 10:00:00.490 ERROR [thread] logger message"; an unparsed line is written as it was read. */
    public static String format(LogLine line) {
        StringBuilder sb = new StringBuilder();
        if (line.timestamp() != null) sb.append(TIMESTAMP.format(line.timestamp())).append(' ');
        if (line.level() != null) sb.append(line.level()).append(' ');
        if (line.thread() != null) sb.append('[').append(line.thread()).append("] ");
        if (line.logger() != null) sb.append(line.logger()).append(' ');
        if (line.message() != null) sb.append(line.message());
        return sb.toString();
    }
}
