package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.ScreenMetric;
import br.com.fzdevx.domain.model.anomaly.Signal;
import br.com.fzdevx.domain.model.anomaly.SignalType;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

/**
 * Turns web-client screen events into System Health / Anomaly Detection signals, so slow or
 * failing screens sit on the same timeline as slow queries, GC pauses and API latency.
 *
 * <p>Unlike the pattern-based signals these need no log scan: the events were already extracted
 * when the log was analyzed. A signal is placed at the start of the action, as API latency is
 * placed at the request, so both line up in a bucket.
 *
 * <p>There is deliberately no per-type cap here, unlike the pattern-based extraction: the events
 * are already held in memory (bounded by {@code log.analyzer.screen-metrics.max-events} or its
 * runtime override), and cutting the list would draw a drop to zero at the end of the timeline
 * that never happened.
 */
public final class ScreenMetricSignals {

    /** In causal order: load first, then the slowness and the failures users saw. */
    public static final List<SignalType> TYPES =
            List.of(SignalType.SCREEN_COUNT, SignalType.SCREEN_LATENCY, SignalType.SCREEN_ERROR);

    private ScreenMetricSignals() {}

    public static boolean handles(SignalType type) {
        return TYPES.contains(type);
    }

    /** The types that have at least one signal; a log without failed screens has no SCREEN_ERROR. */
    public static List<SignalType> availableTypes(List<ScreenMetric> metrics) {
        List<SignalType> types = new ArrayList<>(TYPES.size());
        boolean timed = false;
        boolean failed = false;
        for (ScreenMetric m : metrics) {
            if (m.timestamp() == null) continue;
            timed = true;
            if (m.failed()) {
                failed = true;
                break;
            }
        }
        if (timed) {
            types.add(SignalType.SCREEN_COUNT);
            types.add(SignalType.SCREEN_LATENCY);
        }
        if (failed) types.add(SignalType.SCREEN_ERROR);
        return types;
    }

    public static List<Signal> extract(SignalType type, List<ScreenMetric> metrics) {
        if (!handles(type)) return List.of();
        List<Signal> signals = new ArrayList<>(type == SignalType.SCREEN_ERROR ? 16 : metrics.size());
        for (ScreenMetric m : metrics) {
            if (m.timestamp() == null) continue;
            if (type == SignalType.SCREEN_ERROR && !m.failed()) continue;
            signals.add(new Signal(type, numericValue(type, m), describe(type, m),
                    m.startTimestamp(), m.thread(), m.screen()));
        }
        return signals;
    }

    /** Only the types that produced signals, like the pattern-based extraction. */
    public static Map<SignalType, List<Signal>> extractAll(List<ScreenMetric> metrics) {
        Map<SignalType, List<Signal>> result = new EnumMap<>(SignalType.class);
        if (metrics.isEmpty()) return result;
        for (SignalType type : TYPES) {
            List<Signal> signals = extract(type, metrics);
            if (!signals.isEmpty()) result.put(type, signals);
        }
        return result;
    }

    private static Long numericValue(SignalType type, ScreenMetric m) {
        return switch (type) {
            case SCREEN_LATENCY -> m.durationMs();
            case SCREEN_COUNT -> 1L;
            default -> null;
        };
    }

    private static String describe(SignalType type, ScreenMetric m) {
        String name = m.action().isEmpty() ? m.screen() : m.action() + " " + m.screen();
        return switch (type) {
            case SCREEN_LATENCY -> name + " " + m.durationMs() + "ms";
            case SCREEN_ERROR -> name + " (" + m.status() + ")";
            default -> name;
        };
    }
}
