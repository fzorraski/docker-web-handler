package br.com.fzdevx.application.dto;

/**
 * Occurrences of a searched text among the lines the viewer is showing.
 *
 * @param total     every occurrence, even past the limit
 * @param truncated true when {@code lines} stops before {@code total}
 * @param lines     line numbers of the occurrences, in order
 * @param indexes   position of each of those lines in the filtered list (page = index / page size)
 */
public record LogLineMatches(int total, boolean truncated, int[] lines, int[] indexes, int[] positions) {
}
