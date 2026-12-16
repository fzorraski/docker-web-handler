package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.application.dto.ScreenMetricStats;
import br.com.fzdevx.domain.model.ScreenMetric;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class QueryScreenMetricsUseCaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 12, 15, 9, 0);

    private final QueryScreenMetricsUseCase useCase = new QueryScreenMetricsUseCase();

    private static ScreenMetric.Grid grid(String name, String search, long countMs, long pageMs, int errors) {
        return new ScreenMetric.Grid(name, search, 1, 10, countMs, errors,
                List.of(new ScreenMetric.Page(0, 40, 10, pageMs)));
    }

    private static ScreenMetric metric(int line, String action, String screen, String user, long durationMs,
                                       String status, Boolean firstOpen, long openMs, ScreenMetric.Grid... grids) {
        return new ScreenMetric(action, screen, user, "System", durationMs, status,
                firstOpen != null ? "MENU" : null, firstOpen, openMs, List.of(grids),
                "default task-1", T0.plusSeconds(line), line, "server.log");
    }

    private final List<ScreenMetric> metrics = List.of(
            metric(1, "OPEN", "Orders", "admin", 1000, "OK", true, 700, grid("Orders", "QUERY", 50, 150, 0)),
            metric(2, "OPEN", "Orders", "admin", 200, "OK", false, 20, grid("Orders", "JPQL", 30, 70, 0)),
            metric(3, "SEARCH", "Orders", "bob", 400, "OK", null, -1, grid("Orders", "QUERY", 100, 200, 0)),
            metric(4, "OPEN", "Stock", "bob", 300, "ERROR", true, 100, grid("StockUnit", "QUERY", 10, 20, 1)),
            metric(5, "OPEN", "Home", "admin", 50, "OK", true, 5));

    private PaginatedResult<ScreenMetric> query(String action, String screen, String user, String status,
                                                String sort, String sortDir, int page, int size) {
        return useCase.query(metrics, new QueryScreenMetricsUseCase.Query(action, screen, user, status,
                null, null, null, sort, sortDir, page, size));
    }

    private List<Integer> linesBetween(LocalDateTime from, LocalDateTime to, LocalDateTime timelineStart) {
        var q = new QueryScreenMetricsUseCase.Query(null, null, null, null, from, to, timelineStart, "time", "asc", 0, 50);
        return useCase.query(metrics, q).data().stream().map(ScreenMetric::lineNumber).toList();
    }

    @Test
    void filtersByTheStartOfTheActionWithAnExclusiveEnd() {
        // Starts: line 1 at T0 (ends +1s after 1000 ms), 2 at +1.8s, 3 at +2.6s, 4 at +3.7s, 5 at +4.95s.
        assertEquals(List.of(1, 2), linesBetween(T0, T0.plusSeconds(2), null));
        assertEquals(List.of(5), linesBetween(T0.plusSeconds(4), null, null));
        // The end is exclusive, so two adjacent ranges never share an event
        assertEquals(List.of(1), linesBetween(T0, T0.plusNanos(1_800_000_000L), null));
        assertEquals(List.of(2), linesBetween(T0.plusNanos(1_800_000_000L), T0.plusSeconds(2), null));
    }

    @Test
    void anActionThatBeganBeforeTheLogStartsBelongsToTheFirstRange() {
        LocalDateTime logStart = T0.plusNanos(500_000_000L);   // line 1 began at T0, before the first log line
        assertEquals(List.of(), linesBetween(logStart, T0.plusSeconds(1), null));
        assertEquals(List.of(1), linesBetween(logStart, T0.plusSeconds(1), logStart));
    }

    @Test
    void anEventWithoutATimestampIsListedOnlyWhenNoPeriodIsAsked() {
        var untimed = new ScreenMetric("OPEN", "Lost", null, null, 10, "OK", null, null, -1, List.of(),
                null, null, 9, "server.log");
        var all = new QueryScreenMetricsUseCase.Query(null, null, null, null, null, null, null, "time", "asc", 0, 50);
        var period = new QueryScreenMetricsUseCase.Query(null, null, null, null, T0, null, null, "time", "asc", 0, 50);

        assertEquals(1, useCase.query(List.of(untimed), all).total());
        assertEquals(0, useCase.query(List.of(untimed), period).total());
    }

    @Test
    void exposesTheEventsAsTimedCallsNamedAfterTheScreen() {
        var noTimestamp = new ScreenMetric("OPEN", "Lost", null, null, 10, "OK", null, null, -1, List.of(),
                null, null, 9, "server.log");
        var calls = useCase.asCalls(List.of(metrics.getFirst(), noTimestamp));

        assertEquals(1, calls.size());
        var call = calls.getFirst();
        assertEquals("Orders", call.endpoint());
        assertEquals(1000, call.durationMs());
        assertEquals(T0, call.requestTimestamp());
        assertEquals(T0.plusSeconds(1), call.responseTimestamp());
        assertEquals(1, call.requestLineNumber());
        assertEquals(-1, call.upstreamDurationMs());
    }

    @Test
    void filtersByActionScreenUserAndStatus() {
        assertEquals(4, query("OPEN", null, null, null, "time", "asc", 0, 50).total());
        assertEquals(3, query(null, "Orders", null, null, "time", "asc", 0, 50).total());
        assertEquals(2, query(null, null, "bob", null, "time", "asc", 0, 50).total());
        assertEquals(1, query(null, null, null, "error", "time", "asc", 0, 50).total());
        assertEquals(4, query(null, null, null, "ok", "time", "asc", 0, 50).total());
        assertEquals(1, query("OPEN", "Orders", "admin", "ok", "duration", "desc", 0, 1).data().size());
    }

    @Test
    void sortsAndPaginates() {
        var slowest = query(null, null, null, null, "duration", "desc", 0, 2);
        assertEquals(5, slowest.total());
        assertEquals(List.of(1, 3), slowest.data().stream().map(ScreenMetric::lineNumber).toList());

        var byData = query(null, null, null, null, "data", "desc", 0, 1);
        assertEquals(3, byData.data().getFirst().lineNumber());

        var byTime = query(null, null, null, null, null, null, 1, 2);
        assertEquals(List.of(3, 4), byTime.data().stream().map(ScreenMetric::lineNumber).toList());
    }

    @Test
    void listsTheFilterValues() {
        Map<String, Object> filters = useCase.getFilters(metrics);
        assertEquals(List.of("OPEN", "SEARCH"), filters.get("actions"));
        assertEquals(List.of("Home", "Orders", "Stock"), filters.get("screens"));
        assertEquals(List.of("admin", "bob"), filters.get("users"));
    }

    @Test
    void aggregatesPerScreenSlowestFirst() {
        ScreenMetricStats stats = useCase.stats(metrics, null, null);

        assertEquals(List.of("Orders", "Stock", "Home"),
                stats.screens().stream().map(ScreenMetricStats.ScreenStat::screen).toList());

        var orders = stats.screens().getFirst();
        assertEquals(3, orders.count());
        assertEquals(0, orders.errorCount());
        assertEquals(533, orders.avgMs());
        assertEquals(1000, orders.p95Ms());
        assertEquals(1000, orders.maxMs());
        assertEquals(360, orders.avgOpenMs());          // (700 + 20) / 2 — the SEARCH has no open time
        assertEquals(200, orders.avgDataMs());          // (200 + 100 + 300) / 3
        assertEquals(1, orders.firstOpenCount());
        assertEquals(1000, orders.avgFirstOpenMs());
        assertEquals(200, orders.avgReopenMs());

        var stock = stats.screens().get(1);
        assertEquals(1, stock.errorCount());
        assertEquals(-1, stock.avgReopenMs());

        var home = stats.screens().get(2);
        assertEquals(-1, home.avgDataMs());
    }

    @Test
    void aggregatesPerGrid() {
        ScreenMetricStats stats = useCase.stats(metrics, null, null);

        assertEquals(2, stats.grids().size());
        var orders = stats.grids().getFirst();
        assertEquals("Orders", orders.grid());
        assertEquals("Orders", orders.screen());
        assertEquals(List.of("JPQL", "QUERY"), orders.searchTypes());
        assertEquals(3, orders.count());
        assertEquals(60, orders.avgCountMs());
        assertEquals(140, orders.avgFetchMs());
        assertEquals(200, orders.avgTotalMs());
        assertEquals(300, orders.p95TotalMs());
        assertEquals(300, orders.maxTotalMs());

        var stock = stats.grids().get(1);
        assertEquals("StockUnit", stock.grid());
        assertEquals(1, stock.errorCount());
    }

    @Test
    void statsHonourTheActionAndUserFilters() {
        ScreenMetricStats opens = useCase.stats(metrics, "OPEN", null);
        assertEquals(2, opens.screens().stream().filter(s -> s.screen().equals("Orders")).findFirst().orElseThrow().count());

        ScreenMetricStats bob = useCase.stats(metrics, null, "bob");
        assertEquals(2, bob.screens().size());

        ScreenMetricStats none = useCase.stats(List.of(), null, null);
        assertTrue(none.screens().isEmpty());
        assertTrue(none.grids().isEmpty());
    }
}
