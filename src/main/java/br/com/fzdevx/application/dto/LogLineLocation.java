package br.com.fzdevx.application.dto;

/**
 * Where a line sits: its position among all the lines of the analysis (unique, unlike the line
 * number, which restarts in every file) and the page of the filtered list that holds it.
 */
public record LogLineLocation(int page, int position, int lineNumber) {
}
