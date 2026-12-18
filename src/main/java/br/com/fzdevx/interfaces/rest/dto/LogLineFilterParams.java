package br.com.fzdevx.interfaces.rest.dto;

import br.com.fzdevx.application.dto.LogLineQuery;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.QueryParam;

import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;

/** Query parameters shared by every raw log endpoint that filters lines. */
public class LogLineFilterParams {

    @QueryParam("thread")
    public String thread;

    @QueryParam("level")
    public String level;

    @QueryParam("search")
    public String search;

    @QueryParam("exclude")
    public String exclude;

    @QueryParam("regex")
    @DefaultValue("false")
    public boolean regex;

    @QueryParam("caseSensitive")
    @DefaultValue("false")
    public boolean caseSensitive;

    @QueryParam("timeFrom")
    public String timeFrom;

    @QueryParam("timeTo")
    public String timeTo;

    @QueryParam("context")
    @DefaultValue("0")
    public int context;

    @QueryParam("sourceFile")
    public String sourceFile;

    @QueryParam("lineFrom")
    @DefaultValue("0")
    public int lineFrom;

    @QueryParam("lineTo")
    @DefaultValue("0")
    public int lineTo;

    public LogLineQuery toQuery() {
        return new LogLineQuery(thread, level, search, exclude, regex, caseSensitive,
                parseDateTime(timeFrom), parseDateTime(timeTo), context,
                sourceFile, lineFrom, lineTo);
    }

    public static LocalDateTime parseDateTime(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return LocalDateTime.parse(value);
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
