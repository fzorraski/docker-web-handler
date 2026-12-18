package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.application.dto.ScreenMetricStats;
import br.com.fzdevx.application.dto.ScreenMetricStats.GridStat;
import br.com.fzdevx.application.dto.ScreenMetricStats.ScreenStat;
import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.ScreenMetric;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import java.util.stream.Stream;

/** Filter/sort/paginate web-client metric events and aggregate them per screen and per grid. */
@ApplicationScoped
public class QueryScreenMetricsUseCase {

    /**
     * Blank filters match everything. The time range is {@code [timeFrom, timeTo)} and is tested
     * against the start of the action, the way the Performance Insights charts place an event, so
     * a chart bucket and the list it opens hold the same events. {@code timelineStart} is the
     * first timestamp of the log: an action that began before it sits in the first bucket.
     */
    public record Query(String action, String screen, String user, String status,
                        LocalDateTime timeFrom, LocalDateTime timeTo, LocalDateTime timelineStart,
                        String sort, String sortDir, int page, int size) {}

    public PaginatedResult<ScreenMetric> query(List<ScreenMetric> metrics, Query q) {
        Comparator<ScreenMetric> comparator = switch (q.sort() != null ? q.sort() : "time") {
            case "duration" -> Comparator.comparingLong(ScreenMetric::durationMs);
            case "open" -> Comparator.comparingLong(ScreenMetric::openMs);
            case "data" -> Comparator.comparingLong(ScreenMetric::dataMs);
            case "screen" -> Comparator.comparing(ScreenMetric::screen);
            default -> Comparator.comparing(ScreenMetric::timestamp, Comparator.nullsLast(Comparator.naturalOrder()));
        };
        if ("desc".equalsIgnoreCase(q.sortDir())) comparator = comparator.reversed();
        // Stable tie-break so paging does not shuffle events with the same key.
        comparator = comparator.thenComparing(ScreenMetric::sourceFile, Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparingInt(ScreenMetric::lineNumber);
        var selected = filter(metrics, q.action(), q.screen(), q.user(), q.status())
                .filter(m -> inRange(m.startTimestamp(), q))
                .sorted(comparator)
                .toList();
        return PaginatedResult.of(selected, q.page(), q.size());
    }

    /**
     * The events as timed calls named after their screen, so the Performance Insights charts can
     * plot them like API calls. Events without a timestamp cannot be placed on a timeline.
     */
    public List<ApiCallPair> asCalls(List<ScreenMetric> metrics) {
        List<ApiCallPair> calls = new ArrayList<>(metrics.size());
        for (ScreenMetric m : metrics) {
            if (m.timestamp() == null) continue;
            calls.add(new ApiCallPair(m.screen(), null, m.thread(), m.startTimestamp(), m.timestamp(),
                    m.durationMs(), -1, false, null, null, m.lineNumber(), m.lineNumber(), m.sourceFile(), false));
        }
        return calls;
    }

    /**
     * Every event as a call named after its screen, the ones without a timestamp included:
     * totals per screen do not need one, and a time profile counts those it has to leave out.
     * An event without a screen name goes under the empty name instead of being dropped.
     */
    public List<ApiCallPair> asAllCalls(List<ScreenMetric> metrics) {
        List<ApiCallPair> calls = new ArrayList<>(metrics.size());
        for (ScreenMetric m : metrics) {
            calls.add(new ApiCallPair(m.screen() != null ? m.screen() : "", null, m.thread(), m.startTimestamp(),
                    m.timestamp(), m.durationMs(), -1, false, null, null, m.lineNumber(), m.lineNumber(),
                    m.sourceFile(), false));
        }
        return calls;
    }

    public Map<String, Object> getFilters(List<ScreenMetric> metrics) {
        return Map.of(
                "actions", distinct(metrics.stream().map(ScreenMetric::action)),
                "screens", distinct(metrics.stream().map(ScreenMetric::screen)),
                "users", distinct(metrics.stream().map(ScreenMetric::user)));
    }

    public ScreenMetricStats stats(List<ScreenMetric> metrics, String action, String user) {
        List<ScreenMetric> selected = filter(metrics, action, null, user, null).toList();

        Map<String, List<ScreenMetric>> byScreen = new LinkedHashMap<>();
        Map<GridKey, List<ScreenMetric.Grid>> byGrid = new LinkedHashMap<>();
        for (ScreenMetric m : selected) {
            byScreen.computeIfAbsent(m.screen(), _ -> new ArrayList<>()).add(m);
            for (ScreenMetric.Grid g : m.grids()) {
                var key = new GridKey(m.screen(), g.grid() != null ? g.grid() : "");
                byGrid.computeIfAbsent(key, _ -> new ArrayList<>()).add(g);
            }
        }

        List<ScreenStat> screens = byScreen.entrySet().stream()
                .map(e -> screenStat(e.getKey(), e.getValue()))
                .sorted(Comparator.comparingLong(ScreenStat::avgMs).reversed())
                .toList();
        List<GridStat> grids = byGrid.entrySet().stream()
                .map(e -> gridStat(e.getKey(), e.getValue()))
                .sorted(Comparator.comparingLong(GridStat::avgTotalMs).reversed())
                .toList();
        return new ScreenMetricStats(screens, grids);
    }

    private ScreenStat screenStat(String screen, List<ScreenMetric> events) {
        long[] durations = events.stream().mapToLong(ScreenMetric::durationMs).sorted().toArray();
        List<ScreenMetric> first = events.stream().filter(m -> Boolean.TRUE.equals(m.firstOpen())).toList();
        List<ScreenMetric> reopen = events.stream().filter(m -> Boolean.FALSE.equals(m.firstOpen())).toList();
        return new ScreenStat(screen, events.size(),
                (int) events.stream().filter(ScreenMetric::failed).count(),
                avg(events.stream().map(ScreenMetric::durationMs)),
                percentile(durations, 95), durations[durations.length - 1],
                avg(events.stream().filter(m -> m.openMs() >= 0).map(ScreenMetric::openMs)),
                avg(events.stream().filter(m -> !m.grids().isEmpty()).map(ScreenMetric::dataMs)),
                first.size(),
                avg(first.stream().map(ScreenMetric::durationMs)),
                avg(reopen.stream().map(ScreenMetric::durationMs)));
    }

    /** The same grid name on two screens is two different grids. */
    private record GridKey(String screen, String grid) {}

    private GridStat gridStat(GridKey key, List<ScreenMetric.Grid> grids) {
        long[] totals = grids.stream().mapToLong(ScreenMetric.Grid::totalMs).sorted().toArray();
        var searchTypes = new TreeSet<String>();
        for (ScreenMetric.Grid g : grids) {
            if (g.search() != null) searchTypes.add(g.search());
        }
        return new GridStat(key.grid(), key.screen(), List.copyOf(searchTypes), grids.size(),
                (int) grids.stream().filter(g -> g.errors() > 0).count(),
                avg(grids.stream().map(ScreenMetric.Grid::countMs)),
                avg(grids.stream().map(ScreenMetric.Grid::fetchMs)),
                avg(grids.stream().map(ScreenMetric.Grid::totalMs)),
                percentile(totals, 95), totals[totals.length - 1],
                grids.stream().mapToLong(ScreenMetric.Grid::total).max().orElse(0));
    }

    private Stream<ScreenMetric> filter(List<ScreenMetric> metrics, String action, String screen,
                                        String user, String status) {
        var stream = metrics.stream();
        if (action != null && !action.isBlank()) stream = stream.filter(m -> action.equals(m.action()));
        if (screen != null && !screen.isBlank()) stream = stream.filter(m -> screen.equals(m.screen()));
        if (user != null && !user.isBlank()) stream = stream.filter(m -> user.equals(m.user()));
        if ("error".equalsIgnoreCase(status)) stream = stream.filter(ScreenMetric::failed);
        else if ("ok".equalsIgnoreCase(status)) stream = stream.filter(m -> !m.failed());
        return stream;
    }

    private static boolean inRange(LocalDateTime start, Query q) {
        // An event without a timestamp is on no chart, so it belongs to no period either
        if (start == null) return q.timeFrom() == null && q.timeTo() == null;
        if (q.timelineStart() != null && start.isBefore(q.timelineStart())) start = q.timelineStart();
        return (q.timeFrom() == null || !start.isBefore(q.timeFrom()))
                && (q.timeTo() == null || start.isBefore(q.timeTo()));
    }

    private static List<String> distinct(Stream<String> values) {
        return values.filter(Objects::nonNull).filter(v -> !v.isEmpty()).distinct().sorted().toList();
    }

    /** Rounded mean, or -1 when there is nothing to average. */
    private static long avg(Stream<Long> values) {
        var stats = values.mapToLong(Long::longValue).summaryStatistics();
        return stats.getCount() == 0 ? -1 : Math.round(stats.getAverage());
    }

    /** Nearest-rank percentile of an ascending array. */
    private static long percentile(long[] sorted, int pct) {
        int rank = (int) Math.ceil(pct / 100.0 * sorted.length);
        return sorted[Math.max(0, Math.min(sorted.length - 1, rank - 1))];
    }
}
