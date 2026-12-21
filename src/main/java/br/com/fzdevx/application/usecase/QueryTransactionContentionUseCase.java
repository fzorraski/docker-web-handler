package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.domain.model.ContentionEvent;
import br.com.fzdevx.domain.model.ContentionType;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Filters the contention incidents of an analysis and totals them by type, component and time window. */
@ApplicationScoped
public class QueryTransactionContentionUseCase {

    static final int DEFAULT_BUCKET_MINUTES = 10;
    private static final int MAX_BUCKET_MINUTES = 24 * 60;
    private static final int TOP_COMPONENTS = 50;
    /** Incidents that name no EJB component are filtered with this value. */
    public static final String NO_COMPONENT = "-";

    public record TypeCount(ContentionType type, int count, LocalDateTime firstSeen, LocalDateTime lastSeen) {}

    public record ComponentCount(String component, ContentionType type, int count) {}

    /** Incidents whose log shows the failing statement, per table of that statement. */
    public record TableCount(String table, int count) {}

    /** @param bucketStart start of the window; it lasts {@code bucketMinutes} */
    public record Bucket(LocalDateTime bucketStart, int total, Map<ContentionType, Integer> counts) {}

    /** @param peak the window with most incidents, or null when no incident has a timestamp */
    public record Summary(int total, int bucketMinutes, List<TypeCount> byType,
                          List<ComponentCount> byComponent, List<TableCount> byTable,
                          List<Bucket> timeline, Bucket peak) {}

    public record Query(String type, String component, String table, String thread,
                        LocalDateTime timeFrom, LocalDateTime timeTo, int page, int size) {}

    public PaginatedResult<ContentionEvent> query(List<ContentionEvent> events, Query q) {
        var stream = events.stream();
        if (q.type() != null && !q.type().isBlank()) {
            stream = stream.filter(e -> e.type().name().equalsIgnoreCase(q.type()));
        }
        if (q.component() != null && !q.component().isBlank()) {
            stream = NO_COMPONENT.equals(q.component())
                    ? stream.filter(e -> e.components().isEmpty())
                    : stream.filter(e -> e.components().contains(q.component()));
        }
        if (q.table() != null && !q.table().isBlank()) {
            stream = stream.filter(e -> q.table().equals(e.table()));
        }
        if (q.thread() != null && !q.thread().isBlank()) {
            stream = stream.filter(e -> q.thread().equals(e.thread()));
        }
        if (q.timeFrom() != null) {
            stream = stream.filter(e -> e.timestamp() != null && !e.timestamp().isBefore(q.timeFrom()));
        }
        if (q.timeTo() != null) {
            stream = stream.filter(e -> e.timestamp() != null && e.timestamp().isBefore(q.timeTo()));
        }
        return PaginatedResult.of(stream.toList(), q.page(), q.size());
    }

    public Summary summary(List<ContentionEvent> events, int bucketMinutes) {
        int minutes = bucketMinutes <= 0 ? DEFAULT_BUCKET_MINUTES : Math.min(bucketMinutes, MAX_BUCKET_MINUTES);

        Map<ContentionType, int[]> typeCounts = new EnumMap<>(ContentionType.class);
        Map<ContentionType, LocalDateTime[]> typeRange = new EnumMap<>(ContentionType.class);
        Map<String, ComponentCount> components = new LinkedHashMap<>();
        Map<String, Integer> tables = new LinkedHashMap<>();
        TreeMap<LocalDateTime, Map<ContentionType, Integer>> buckets = new TreeMap<>();

        for (ContentionEvent event : events) {
            typeCounts.computeIfAbsent(event.type(), _ -> new int[1])[0]++;
            LocalDateTime ts = event.timestamp();
            if (ts != null) {
                LocalDateTime[] range = typeRange.computeIfAbsent(event.type(), _ -> new LocalDateTime[2]);
                if (range[0] == null || ts.isBefore(range[0])) range[0] = ts;
                if (range[1] == null || ts.isAfter(range[1])) range[1] = ts;
                buckets.computeIfAbsent(bucketStart(ts, minutes), _ -> new EnumMap<>(ContentionType.class))
                        .merge(event.type(), 1, Integer::sum);
            }
            if (event.table() != null) tables.merge(event.table(), 1, Integer::sum);
            List<String> names = event.components().isEmpty() ? List.of(NO_COMPONENT) : event.components();
            for (String name : names) {
                components.merge(name + "|" + event.type(), new ComponentCount(name, event.type(), 1),
                        (a, b) -> new ComponentCount(a.component(), a.type(), a.count() + 1));
            }
        }

        List<TypeCount> byType = typeCounts.entrySet().stream()
                .map(e -> {
                    LocalDateTime[] range = typeRange.getOrDefault(e.getKey(), new LocalDateTime[2]);
                    return new TypeCount(e.getKey(), e.getValue()[0], range[0], range[1]);
                })
                .sorted(Comparator.comparingInt(TypeCount::count).reversed())
                .toList();
        List<ComponentCount> byComponent = components.values().stream()
                .sorted(Comparator.comparingInt(ComponentCount::count).reversed())
                .limit(TOP_COMPONENTS)
                .toList();
        List<TableCount> byTable = tables.entrySet().stream()
                .map(e -> new TableCount(e.getKey(), e.getValue()))
                .sorted(Comparator.comparingInt(TableCount::count).reversed())
                .limit(TOP_COMPONENTS)
                .toList();
        List<Bucket> timeline = new ArrayList<>(buckets.size());
        Bucket peak = null;
        for (var entry : buckets.entrySet()) {
            int total = entry.getValue().values().stream().mapToInt(Integer::intValue).sum();
            Bucket bucket = new Bucket(entry.getKey(), total, entry.getValue());
            timeline.add(bucket);
            if (peak == null || total > peak.total()) peak = bucket;
        }
        return new Summary(events.size(), minutes, byType, byComponent, byTable, timeline, peak);
    }

    public Map<String, Object> getFilters(List<ContentionEvent> events) {
        var types = events.stream().map(e -> e.type().name()).distinct().sorted().toList();
        var components = events.stream().flatMap(e -> e.components().stream()).distinct().sorted().toList();
        var tables = events.stream().map(ContentionEvent::table).filter(t -> t != null).distinct().sorted().toList();
        return Map.of("types", types, "components", components, "tables", tables);
    }

    private static LocalDateTime bucketStart(LocalDateTime ts, int minutes) {
        LocalDateTime dayStart = ts.truncatedTo(ChronoUnit.DAYS);
        long minuteOfDay = ChronoUnit.MINUTES.between(dayStart, ts);
        return dayStart.plusMinutes(minuteOfDay / minutes * minutes);
    }
}
