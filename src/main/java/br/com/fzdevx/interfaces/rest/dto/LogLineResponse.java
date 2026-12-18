package br.com.fzdevx.interfaces.rest.dto;

import java.time.LocalDateTime;

public record LogLineResponse(
        int lineNumber,
        LocalDateTime timestamp,
        String level,
        String logger,
        String thread,
        String message,
        String sourceFile,
        boolean messageTruncated,
        int messageSize,
        boolean contextLine,
        /** Index of the line among all the lines of the analysis: unique, unlike lineNumber in multi-file analyses; -1 when unknown. */
        int position
) {}
