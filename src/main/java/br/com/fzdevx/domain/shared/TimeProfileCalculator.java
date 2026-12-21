package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.TimeProfile;
import br.com.fzdevx.domain.model.TimeProfile.Bucket;
import br.com.fzdevx.domain.model.TimeProfile.Day;
import br.com.fzdevx.domain.model.TimeProfile.EndpointSlice;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

/** Builds a {@link TimeProfile} from paired API calls. Pure: no clock, no I/O. */
public final class TimeProfileCalculator {

    public static final int DEFAULT_BUCKET_MINUTES = 15;
    public static final Set<Integer> ALLOWED_BUCKET_MINUTES = Set.of(5, 10, 15, 30, 60);
    /**
     * Endpoints kept by name. Every bucket lists its endpoints, so without a cap a log with
     * thousands of distinct paths yields a response of endpoints x buckets entries.
     */
    public static final int MAX_ENDPOINTS = 150;

    private TimeProfileCalculator() {}

    /**
     * @param from keeps calls requested at or after it; null for no lower bound
     * @param to   keeps calls requested before it; null for no upper bound
     * @throws IllegalArgumentException when the bucket width is not allowed or the window is empty
     */
    public static TimeProfile compute(List<ApiCallPair> calls, int bucketMinutes,
                                      LocalDateTime from, LocalDateTime to) {
        return compute(calls, bucketMinutes, from, to, MAX_ENDPOINTS);
    }

    /** @param maxEndpoints most-called endpoints kept by name; the rest share one slice per bucket */
    static TimeProfile compute(List<ApiCallPair> calls, int bucketMinutes,
                               LocalDateTime from, LocalDateTime to, int maxEndpoints) {
        if (!ALLOWED_BUCKET_MINUTES.contains(bucketMinutes)) {
            throw new IllegalArgumentException("bucketMinutes must be one of 5, 10, 15, 30, 60.");
        }
        if (from != null && to != null && !from.isBefore(to)) {
            throw new IllegalArgumentException("'from' must be before 'to'.");
        }

        Map<Integer, BucketAccumulator> buckets = new TreeMap<>();
        Map<LocalDate, Long> days = new TreeMap<>();
        Map<String, Long> callsPerEndpoint = new HashMap<>();
        long withoutTimestamp = 0;

        if (calls != null) {
            for (ApiCallPair call : calls) {
                LocalDateTime at = call.requestTimestamp();
                if (at == null) {
                    withoutTimestamp++;
                    continue;
                }
                if (from != null && at.isBefore(from)) continue;
                if (to != null && !at.isBefore(to)) continue;

                int minuteOfDay = at.getHour() * 60 + at.getMinute();
                int bucketStart = (minuteOfDay / bucketMinutes) * bucketMinutes;
                buckets.computeIfAbsent(bucketStart, k -> new BucketAccumulator()).add(call);
                days.merge(at.toLocalDate(), 1L, Long::sum);
                callsPerEndpoint.merge(endpointOf(call), 1L, Long::sum);
            }
        }

        List<Bucket> bucketList = new ArrayList<>(buckets.size());
        Set<String> named = mostCalled(callsPerEndpoint, maxEndpoints);
        buckets.forEach((minuteOfDay, acc) -> bucketList.add(acc.toBucket(minuteOfDay, named)));
        List<Day> dayList = new ArrayList<>(days.size());
        days.forEach((date, count) -> dayList.add(new Day(date.toString(), count)));

        return new TimeProfile(TimeProfile.CURRENT_VERSION, bucketMinutes,
                from != null ? from.toString() : null, to != null ? to.toString() : null,
                dayList, bucketList, withoutTimestamp, callsPerEndpoint.size() - named.size());
    }

    private static String endpointOf(ApiCallPair call) {
        return call.endpoint() != null ? call.endpoint() : "";
    }

    /** The endpoints that keep their own slice: all of them, or the most called up to the cap. */
    private static Set<String> mostCalled(Map<String, Long> callsPerEndpoint, int max) {
        if (callsPerEndpoint.size() <= max) return callsPerEndpoint.keySet();
        return callsPerEndpoint.entrySet().stream()
                .sorted(Map.Entry.<String, Long>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                .limit(max)
                .map(Map.Entry::getKey)
                .collect(Collectors.toSet());
    }

    private static final class BucketAccumulator {
        private final List<Long> durations = new ArrayList<>();
        private final Map<String, long[]> endpoints = new HashMap<>(); // calls, totalMs, slow
        private long totalDurationMs;
        private long maxDurationMs;
        private long slowCalls;

        void add(ApiCallPair call) {
            long duration = Math.max(0, call.durationMs());
            durations.add(duration);
            totalDurationMs += duration;
            maxDurationMs = Math.max(maxDurationMs, duration);
            if (call.slow()) slowCalls++;

            long[] slice = endpoints.computeIfAbsent(endpointOf(call), k -> new long[3]);
            slice[0]++;
            slice[1] += duration;
            if (call.slow()) slice[2]++;
        }

        Bucket toBucket(int minuteOfDay, Set<String> named) {
            long[] sorted = durations.stream().mapToLong(Long::longValue).sorted().toArray();
            int p50Idx = Math.max(0, (int) Math.ceil(sorted.length * 0.50) - 1);
            int p95Idx = Math.max(0, (int) Math.ceil(sorted.length * 0.95) - 1);
            Map<String, long[]> kept = new HashMap<>();
            endpoints.forEach((endpoint, slice) -> {
                String name = named.contains(endpoint) ? endpoint : TimeProfile.OTHER_ENDPOINTS;
                long[] target = kept.computeIfAbsent(name, k -> new long[3]);
                for (int i = 0; i < target.length; i++) target[i] += slice[i];
            });
            List<EndpointSlice> slices = kept.entrySet().stream()
                    .map(e -> new EndpointSlice(e.getKey(), e.getValue()[0], e.getValue()[1], e.getValue()[2]))
                    .sorted(Comparator.comparingLong(EndpointSlice::calls).reversed()
                            .thenComparing(EndpointSlice::endpoint))
                    .toList();
            return new Bucket(minuteOfDay, sorted.length, totalDurationMs, sorted[p50Idx], sorted[p95Idx],
                    maxDurationMs, slowCalls, slices);
        }
    }
}
