package br.com.fzdevx.application.dto;

/**
 * The API call a log line belongs to: the lines between its request and its response on one thread.
 */
public record LogLineRequestSpan(String endpoint, String thread, String correlationId, String sourceFile,
                                 int fromLine, int toLine, long durationMs) {
}
