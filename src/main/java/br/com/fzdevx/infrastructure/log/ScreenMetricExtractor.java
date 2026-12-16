package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.LogLine;
import br.com.fzdevx.domain.model.ScreenMetric;
import jakarta.json.Json;
import jakarta.json.JsonArray;
import jakarta.json.JsonNumber;
import jakarta.json.JsonObject;
import jakarta.json.JsonReader;
import jakarta.json.JsonReaderFactory;
import jakarta.json.JsonValue;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Extracts web-client metric events from log lines whose message is
 * {@code <marker> {json}}, e.g.
 * {@code WMS2_METRIC {"action":"OPEN","screen":"CustomerOrder","durationMs":1332,...}}.
 * Each matching line is a complete event. Lines whose JSON cannot be read, or that name no
 * screen, are skipped: a truncated line must not fail the whole analysis.
 */
public class ScreenMetricExtractor {

    public static final String DEFAULT_MARKER = "WMS2_METRIC";

    /** Json.createReader looks the provider up through ServiceLoader on every call; one factory does it once. */
    private static final JsonReaderFactory READERS = Json.createReaderFactory(Map.of());

    /** {@code truncated} is true when the log had more events than {@code maxEvents}. */
    public record Result(List<ScreenMetric> metrics, boolean truncated) {}

    /**
     * @param maxEvents events kept, in log order; the scan stops at the first one beyond it.
     *                  Zero or negative means no limit.
     */
    public Result extract(List<LogLine> lines, String marker, int maxEvents, AtomicBoolean cancelled) {
        String prefix = marker == null || marker.isBlank() ? DEFAULT_MARKER : marker.trim();
        List<ScreenMetric> metrics = new ArrayList<>();
        int index = 0;
        for (LogLine line : lines) {
            if (++index % 5000 == 0 && cancelled != null && cancelled.get()) {
                throw new CancellationException("Analysis cancelled");
            }
            String message = line.message();
            if (message == null) continue;
            // A custom preset may leave leading blanks in the message group.
            int start = 0;
            while (start < message.length() && Character.isWhitespace(message.charAt(start))) start++;
            if (!message.startsWith(prefix, start)) continue;
            int brace = start + prefix.length();
            while (brace < message.length() && Character.isWhitespace(message.charAt(brace))) brace++;
            if (brace >= message.length() || message.charAt(brace) != '{') continue;
            ScreenMetric metric = parse(message.substring(brace), line);
            if (metric == null) continue;
            if (maxEvents > 0 && metrics.size() >= maxEvents) return new Result(metrics, true);
            metrics.add(metric);
        }
        return new Result(metrics, false);
    }

    private ScreenMetric parse(String json, LogLine line) {
        JsonObject o;
        try (JsonReader reader = READERS.createReader(new StringReader(json))) {
            o = reader.readObject();
        } catch (RuntimeException e) {
            return null;
        }
        // Everything is grouped and filtered by screen, so an event that names none has no place to go.
        String screen = o.getString("screen", null);
        if (screen == null || screen.isBlank()) return null;
        String action = o.getString("action", null);

        JsonObject open = object(o, "open");
        Boolean firstOpen = null;
        if (open != null) {
            JsonValue v = open.get("firstOpen");
            if (v == JsonValue.TRUE) firstOpen = Boolean.TRUE;
            else if (v == JsonValue.FALSE) firstOpen = Boolean.FALSE;
        }

        List<ScreenMetric.Grid> grids = new ArrayList<>();
        for (JsonObject g : objects(o, "grids")) {
            List<ScreenMetric.Page> pages = new ArrayList<>();
            for (JsonObject p : objects(g, "pages")) {
                pages.add(new ScreenMetric.Page((int) number(p, "offset", 0), (int) number(p, "limit", 0),
                        (int) number(p, "rows", -1), number(p, "ms", 0)));
            }
            grids.add(new ScreenMetric.Grid(g.getString("grid", null), g.getString("search", null),
                    (int) number(g, "filters", 0), number(g, "total", 0), number(g, "countMs", 0),
                    (int) number(g, "errors", 0), List.copyOf(pages)));
        }

        return new ScreenMetric(
                action != null ? action : "", screen,
                o.getString("user", null), o.getString("client", null),
                number(o, "durationMs", 0), o.getString("status", null),
                open != null ? open.getString("source", null) : null, firstOpen,
                open != null ? number(open, "ms", -1) : -1,
                List.copyOf(grids),
                line.thread(), line.timestamp(), line.lineNumber(), line.sourceFile());
    }

    private static long number(JsonObject o, String key, long fallback) {
        return o.get(key) instanceof JsonNumber n ? n.longValue() : fallback;
    }

    private static JsonObject object(JsonObject o, String key) {
        return o.get(key) instanceof JsonObject child ? child : null;
    }

    private static List<JsonObject> objects(JsonObject o, String key) {
        if (!(o.get(key) instanceof JsonArray array)) return List.of();
        List<JsonObject> result = new ArrayList<>(array.size());
        for (JsonValue v : array) {
            if (v instanceof JsonObject child) result.add(child);
        }
        return result;
    }
}
