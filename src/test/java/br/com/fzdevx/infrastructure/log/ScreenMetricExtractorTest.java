package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.LogLine;
import br.com.fzdevx.domain.model.ScreenMetric;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

class ScreenMetricExtractorTest {

    private static final LocalDateTime TS = LocalDateTime.of(2026, 12, 15, 8, 56, 56, 124_000_000);
    private static final String OPEN = "WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"CustomerOrder\",\"user\":\"admin\","
            + "\"client\":\"System\",\"durationMs\":1332,\"status\":\"OK\","
            + "\"open\":{\"source\":\"MENU\",\"firstOpen\":true,\"ms\":949},"
            + "\"grids\":[{\"grid\":\"CustomerOrder\",\"search\":\"QUERY\",\"filters\":1,\"total\":13,\"countMs\":32,"
            + "\"pages\":[{\"offset\":0,\"limit\":40,\"rows\":13,\"ms\":224}]},"
            + "{\"grid\":\"CustomerOrderPosition\",\"search\":\"JPQL\",\"filters\":2,\"total\":0,\"countMs\":19,"
            + "\"pages\":[{\"offset\":0,\"limit\":40,\"rows\":0,\"ms\":60}]}]}";

    private final ScreenMetricExtractor extractor = new ScreenMetricExtractor();

    private static LogLine line(int number, String message) {
        return new LogLine(number, TS, "INFO", "br.com.sparkag.wms2.metrics", "default task-3", message, "server.log");
    }

    private List<ScreenMetric> extract(String... messages) {
        List<LogLine> lines = new ArrayList<>();
        for (int i = 0; i < messages.length; i++) lines.add(line(i + 1, messages[i]));
        return extractor.extract(lines, "WMS2_METRIC", 0, new AtomicBoolean(false)).metrics();
    }

    @Test
    void readsAnOpenEventWithItsGridsAndPages() {
        List<ScreenMetric> metrics = extract("unrelated line", OPEN);

        assertEquals(1, metrics.size());
        ScreenMetric m = metrics.getFirst();
        assertEquals("OPEN", m.action());
        assertEquals("CustomerOrder", m.screen());
        assertEquals("admin", m.user());
        assertEquals("System", m.client());
        assertEquals(1332, m.durationMs());
        assertEquals("OK", m.status());
        assertFalse(m.failed());
        assertEquals("MENU", m.openSource());
        assertEquals(Boolean.TRUE, m.firstOpen());
        assertEquals(949, m.openMs());
        assertEquals(2, m.lineNumber());
        assertEquals("default task-3", m.thread());
        assertEquals(TS, m.timestamp());
        assertEquals("server.log", m.sourceFile());

        assertEquals(2, m.grids().size());
        ScreenMetric.Grid grid = m.grids().getFirst();
        assertEquals("CustomerOrder", grid.grid());
        assertEquals("QUERY", grid.search());
        assertEquals(1, grid.filters());
        assertEquals(13, grid.total());
        assertEquals(32, grid.countMs());
        assertEquals(0, grid.errors());
        assertEquals(new ScreenMetric.Page(0, 40, 13, 224), grid.pages().getFirst());
        assertEquals(224, grid.fetchMs());
        assertEquals(256, grid.totalMs());
        assertEquals(256 + 79, m.dataMs());
    }

    @Test
    void searchEventHasNoOpenSection() {
        ScreenMetric m = extract("WMS2_METRIC {\"action\":\"SEARCH\",\"screen\":\"CustomerOrder\",\"durationMs\":770,"
                + "\"status\":\"OK\",\"grids\":[]}").getFirst();

        assertEquals("SEARCH", m.action());
        assertNull(m.openSource());
        assertNull(m.firstOpen());
        assertEquals(-1, m.openMs());
        assertTrue(m.grids().isEmpty());
        assertEquals(0, m.dataMs());
    }

    @Test
    void errorEventKeepsTheGridErrorCountAndTheMissingRows() {
        ScreenMetric m = extract("WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"ReplenishOrder\",\"durationMs\":279,"
                + "\"status\":\"ERROR\",\"grids\":[{\"grid\":\"ReplenishOrder\",\"search\":\"QUERY\",\"total\":83,"
                + "\"countMs\":97,\"pages\":[{\"offset\":0,\"limit\":40,\"ms\":32}],\"errors\":1}]}").getFirst();

        assertTrue(m.failed());
        assertEquals(1, m.grids().getFirst().errors());
        assertEquals(-1, m.grids().getFirst().pages().getFirst().rows());
    }

    @Test
    void skipsLinesThatAreNotACompleteEvent() {
        List<ScreenMetric> metrics = extract(
                "WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"Cut",          // truncated JSON
                "WMS2_METRIC not json at all",
                "WMS2_METRIC_OTHER {\"action\":\"OPEN\",\"screen\":\"X\"}",   // a different marker
                "prefix WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"X\"}",  // marker is not at the start
                "WMS2_METRIC {\"action\":\"SEARCH\",\"durationMs\":900}",       // names no screen
                "WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\" \"}",
                "WMS2_METRIC [1,2]");

        assertTrue(metrics.isEmpty());
    }

    @Test
    void toleratesWrongValueTypes() {
        ScreenMetric m = extract("WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"X\",\"durationMs\":\"slow\","
                + "\"open\":\"nope\",\"grids\":{\"grid\":\"X\"}}").getFirst();

        assertEquals(0, m.durationMs());
        assertEquals(-1, m.openMs());
        assertTrue(m.grids().isEmpty());
    }

    @Test
    void usesTheConfiguredMarkerAndFallsBackToTheDefault() {
        List<LogLine> lines = List.of(
                line(1, "APP_METRIC {\"action\":\"OPEN\",\"screen\":\"A\"}"),
                line(2, "WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"B\"}"),
                new LogLine(3, null, null, null, null, null, "server.log"));

        assertEquals("A", extractor.extract(lines, "APP_METRIC", 0, null).metrics().getFirst().screen());
        assertEquals("B", extractor.extract(lines, " ", 0, null).metrics().getFirst().screen());
        assertEquals("B", extractor.extract(lines, null, 0, null).metrics().getFirst().screen());
    }

    @Test
    void acceptsBlanksAroundTheMarker() {
        List<ScreenMetric> metrics = extract(
                "  WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"A\"}",
                "WMS2_METRIC{\"action\":\"OPEN\",\"screen\":\"B\"}",
                "\tWMS2_METRIC \t{\"action\":\"OPEN\",\"screen\":\"C\"}",
                "WMS2_METRIC",
                "   ");

        assertEquals(List.of("A", "B", "C"), metrics.stream().map(ScreenMetric::screen).toList());
    }

    @Test
    void keepsTheFirstEventsUpToTheLimitAndReportsTheCut() {
        List<LogLine> lines = new ArrayList<>();
        for (int i = 1; i <= 3; i++) lines.add(line(i, "WMS2_METRIC {\"action\":\"OPEN\",\"screen\":\"S" + i + "\"}"));

        var cut = extractor.extract(lines, null, 2, null);
        assertTrue(cut.truncated());
        assertEquals(List.of("S1", "S2"), cut.metrics().stream().map(ScreenMetric::screen).toList());

        var exact = extractor.extract(lines, null, 3, null);
        assertFalse(exact.truncated());
        assertEquals(3, exact.metrics().size());
    }

    @Test
    void stopsWhenCancelled() {
        List<LogLine> lines = new ArrayList<>();
        for (int i = 1; i <= 5000; i++) lines.add(line(i, "noise"));

        assertThrows(CancellationException.class,
                () -> extractor.extract(lines, "WMS2_METRIC", 0, new AtomicBoolean(true)));
    }
}
