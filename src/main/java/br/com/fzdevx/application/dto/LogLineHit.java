package br.com.fzdevx.application.dto;

import br.com.fzdevx.domain.model.LogLine;

/**
 * A line returned by the raw log viewer.
 *
 * @param context true when the line did not match the filters and is shown only as a neighbour of one that did
 */
public record LogLineHit(LogLine line, boolean context, int position) {
}
