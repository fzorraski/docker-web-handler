package br.com.fzdevx.application.dto;

/**
 * Where errors and warnings sit along the filtered lines, cut into equal slices.
 *
 * @param total      filtered lines the slices cover
 * @param errors     ERROR/SEVERE/FATAL lines per slice
 * @param warns      WARN/WARNING lines per slice
 * @param firstLines line number of the first line of each slice
 */
public record LogLineDensity(int total, int[] errors, int[] warns, int[] firstLines, int[] firstPositions) {
}
