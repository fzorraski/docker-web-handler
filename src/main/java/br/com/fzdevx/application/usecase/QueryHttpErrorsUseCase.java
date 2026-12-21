package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.domain.model.HttpRequestError;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Filters the HTTP 500 requests of an analysis and groups them by URL. */
@ApplicationScoped
public class QueryHttpErrorsUseCase {

    private static final int TOP_CAUSES = 3;

    public record CauseCount(String type, int count) {}

    /** @param withRequest how many of the errors were linked to the orphan request they ended */
    public record UrlSummary(String url, int count, LocalDateTime firstSeen, LocalDateTime lastSeen,
                             int withRequest, List<CauseCount> causes) {}

    public PaginatedResult<HttpRequestError> query(List<HttpRequestError> errors, String url, String cause,
                                                   String thread, int page, int size) {
        var stream = errors.stream();
        if (url != null && !url.isBlank()) stream = stream.filter(e -> url.equals(e.url()));
        if (cause != null && !cause.isBlank()) stream = stream.filter(e -> cause.equals(e.rootCauseType()));
        if (thread != null && !thread.isBlank()) stream = stream.filter(e -> thread.equals(e.thread()));
        return PaginatedResult.of(stream.toList(), page, size);
    }

    /** One entry per URL, most errors first. */
    public List<UrlSummary> summary(List<HttpRequestError> errors) {
        Map<String, List<HttpRequestError>> byUrl = new LinkedHashMap<>();
        for (HttpRequestError error : errors) {
            byUrl.computeIfAbsent(error.url(), _ -> new ArrayList<>()).add(error);
        }
        List<UrlSummary> result = new ArrayList<>();
        for (var entry : byUrl.entrySet()) {
            List<HttpRequestError> group = entry.getValue();
            LocalDateTime first = null;
            LocalDateTime last = null;
            int withRequest = 0;
            Map<String, Integer> causes = new LinkedHashMap<>();
            for (HttpRequestError error : group) {
                LocalDateTime ts = error.timestamp();
                if (ts != null) {
                    if (first == null || ts.isBefore(first)) first = ts;
                    if (last == null || ts.isAfter(last)) last = ts;
                }
                if (error.requestLineNumber() != null) withRequest++;
                if (error.rootCauseType() != null) causes.merge(error.rootCauseType(), 1, Integer::sum);
            }
            List<CauseCount> topCauses = causes.entrySet().stream()
                    .map(c -> new CauseCount(c.getKey(), c.getValue()))
                    .sorted(Comparator.comparingInt(CauseCount::count).reversed())
                    .limit(TOP_CAUSES)
                    .toList();
            result.add(new UrlSummary(entry.getKey(), group.size(), first, last, withRequest, topCauses));
        }
        result.sort(Comparator.comparingInt(UrlSummary::count).reversed());
        return result;
    }

    public Map<String, Object> getFilters(List<HttpRequestError> errors) {
        var urls = errors.stream().map(HttpRequestError::url).distinct().sorted().toList();
        var causes = errors.stream().map(HttpRequestError::rootCauseType)
                .filter(c -> c != null).distinct().sorted().toList();
        return Map.of("urls", urls, "causes", causes);
    }
}
