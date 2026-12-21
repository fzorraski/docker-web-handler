package br.com.fzdevx.domain.model;

import java.time.LocalDateTime;

/**
 * A request the server answered with HTTP 500 because an exception escaped the handler
 * (Undertow's {@code UT005023}).
 *
 * @param exceptionType     class of the exception Undertow reported
 * @param rootCauseType     class of the last {@code Caused by} in the stack trace (the exception itself when there is none)
 * @param rootCause         that last cause with its message, shortened
 * @param requestLineNumber line of the orphan request this error ended, or null when none was found
 * @param requestEndpoint   endpoint of that orphan request
 */
public record HttpRequestError(
        String url,
        String thread,
        LocalDateTime timestamp,
        String exceptionType,
        String rootCauseType,
        String rootCause,
        int lineNumber,
        String sourceFile,
        Integer requestLineNumber,
        String requestEndpoint
) {}
