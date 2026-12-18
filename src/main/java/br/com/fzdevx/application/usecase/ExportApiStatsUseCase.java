/**
 * Layer: application/usecase
 * SOLID: S (single responsibility — builds API stats export payload),
 *        D (depends on domain model only)
 * Behavior: the per-endpoint totals of an analysis, or the same shape per screen
 */
package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.EndpointStats;
import br.com.fzdevx.domain.model.LogAnalysis;
import br.com.fzdevx.domain.shared.AnalysisLabelResolver;
import br.com.fzdevx.domain.shared.EndpointStatsCalculator;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@ApplicationScoped
public class ExportApiStatsUseCase {

    public Map<String, Object> execute(LogAnalysis analysis) {
        return export(analysis, analysis.getEndpointStats());
    }

    /**
     * The same export built from the web-client screen events, given as timed calls named
     * after their screen: each "endpoint" is then a screen. Screens have no slow threshold,
     * so nothing counts as slow.
     */
    public Map<String, Object> executeForScreens(LogAnalysis analysis, List<ApiCallPair> screenCalls) {
        return export(analysis, EndpointStatsCalculator.compute(screenCalls, Integer.MAX_VALUE));
    }

    private Map<String, Object> export(LogAnalysis analysis, List<EndpointStats> endpoints) {
        var export = new LinkedHashMap<String, Object>();
        export.put("version", 1);
        export.put("label", AnalysisLabelResolver.resolve(analysis));
        export.put("exportedAt", Instant.now().toString());
        export.put("timeRangeStart", analysis.getTimeRangeStart() != null ? analysis.getTimeRangeStart().toString() : null);
        export.put("timeRangeEnd", analysis.getTimeRangeEnd() != null ? analysis.getTimeRangeEnd().toString() : null);
        export.put("endpoints", endpoints);
        return export;
    }

    public String buildFilename(LogAnalysis analysis) {
        return AnalysisLabelResolver.toSafeFilenamePrefix(analysis) + "-stats.json";
    }
}
