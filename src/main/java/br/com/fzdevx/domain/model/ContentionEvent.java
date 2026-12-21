package br.com.fzdevx.domain.model;

import java.time.LocalDateTime;
import java.util.List;

/**
 * One contention incident: the log records a thread wrote about the same failure (the Hibernate
 * error, the EJB invocation failures up the call chain, the stack trace) folded into one.
 *
 * @param components EJB {@code Component.method} names that failed in the incident, innermost first;
 *                   empty when the log names none
 * @param lineNumber line of the first record of the incident
 * @param table      table of the statement that failed, when the log shows its SQL; null otherwise
 */
public record ContentionEvent(
        ContentionType type,
        List<String> components,
        String thread,
        LocalDateTime timestamp,
        int lineNumber,
        String sourceFile,
        String message,
        String table
) {}
