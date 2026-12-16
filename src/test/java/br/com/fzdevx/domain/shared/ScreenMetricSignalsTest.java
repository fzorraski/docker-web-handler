package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.ScreenMetric;
import br.com.fzdevx.domain.model.anomaly.Signal;
import br.com.fzdevx.domain.model.anomaly.SignalType;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ScreenMetricSignalsTest {

    private static final LocalDateTime END = LocalDateTime.of(2026, 12, 15, 9, 0, 5);

    private static ScreenMetric metric(String action, String screen, long durationMs, String status, LocalDateTime timestamp) {
        return new ScreenMetric(action, screen, "admin", "System", durationMs, status, null, null, -1, List.of(),
                "default task-1", timestamp, 1, "server.log");
    }

    private final ScreenMetric ok = metric("OPEN", "Orders", 2000, "OK", END);
    private final ScreenMetric failed = metric("SEARCH", "Stock", 300, "ERROR", END.plusSeconds(10));
    private final ScreenMetric untimed = metric("OPEN", "Lost", 50, "ERROR", null);

    @Test
    void latencyCarriesTheDurationAtTheStartOfTheAction() {
        List<Signal> signals = ScreenMetricSignals.extract(SignalType.SCREEN_LATENCY, List.of(ok, failed, untimed));

        assertEquals(2, signals.size());
        Signal first = signals.getFirst();
        assertEquals(SignalType.SCREEN_LATENCY, first.signalType());
        assertEquals(2000L, first.numericValue());
        assertEquals(END.minusSeconds(2), first.timestamp());
        assertEquals("OPEN Orders 2000ms", first.rawMessage());
        assertEquals("Orders", first.loggerName());
        assertEquals("default task-1", first.threadName());
    }

    @Test
    void countIsOnePerEvent() {
        List<Signal> signals = ScreenMetricSignals.extract(SignalType.SCREEN_COUNT, List.of(ok, failed, untimed));

        assertEquals(2, signals.size());
        assertTrue(signals.stream().allMatch(s -> s.numericValue() == 1L));
        assertEquals("OPEN Orders", signals.getFirst().rawMessage());
    }

    @Test
    void errorsAreOnlyTheFailedEvents() {
        List<Signal> signals = ScreenMetricSignals.extract(SignalType.SCREEN_ERROR, List.of(ok, failed, untimed));

        assertEquals(1, signals.size());
        assertNull(signals.getFirst().numericValue());
        assertEquals("SEARCH Stock (ERROR)", signals.getFirst().rawMessage());
    }

    @Test
    void everyEventBecomesASignalHoweverManyThereAre() {
        List<ScreenMetric> many = java.util.Collections.nCopies(60_000, ok);

        assertEquals(60_000, ScreenMetricSignals.extract(SignalType.SCREEN_COUNT, many).size());
        assertEquals(60_000, ScreenMetricSignals.extract(SignalType.SCREEN_LATENCY, many).size());
    }

    @Test
    void otherSignalTypesAreNotHandled() {
        assertFalse(ScreenMetricSignals.handles(SignalType.API_LATENCY));
        assertTrue(ScreenMetricSignals.handles(SignalType.SCREEN_ERROR));
        assertTrue(ScreenMetricSignals.extract(SignalType.API_LATENCY, List.of(ok)).isEmpty());
    }

    @Test
    void extractAllLeavesOutTypesWithoutSignals() {
        assertEquals(List.of(SignalType.SCREEN_COUNT, SignalType.SCREEN_LATENCY),
                List.copyOf(ScreenMetricSignals.extractAll(List.of(ok)).keySet()));
        assertEquals(3, ScreenMetricSignals.extractAll(List.of(ok, failed)).size());
        assertTrue(ScreenMetricSignals.extractAll(List.of()).isEmpty());
        assertTrue(ScreenMetricSignals.extractAll(List.of(untimed)).isEmpty());
    }

    @Test
    void availableTypesMatchWhatExtractAllProduces() {
        assertEquals(List.of(), ScreenMetricSignals.availableTypes(List.of()));
        assertEquals(List.of(), ScreenMetricSignals.availableTypes(List.of(untimed)));
        assertEquals(List.of(SignalType.SCREEN_COUNT, SignalType.SCREEN_LATENCY),
                ScreenMetricSignals.availableTypes(List.of(ok)));
        assertEquals(ScreenMetricSignals.TYPES, ScreenMetricSignals.availableTypes(List.of(failed, ok)));
    }
}
