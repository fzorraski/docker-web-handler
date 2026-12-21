package br.com.fzdevx.domain.model;

import java.util.List;

/**
 * API traffic of one analysis folded onto the clock: every call lands in the bucket of its
 * time of day, whatever its date, so two profiles line up bucket by bucket (13:00 on one
 * day next to 13:00 on another). It is self-contained on purpose: a comparison needs only
 * two profiles, never the calls, which lets a profile travel inside an exported file.
 *
 * @param version                format version, bumped when the shape changes
 * @param bucketMinutes          bucket width
 * @param from                   lower bound applied (inclusive, ISO local date-time), or null
 * @param to                     upper bound applied (exclusive, ISO local date-time), or null
 * @param days                   dates that contributed calls, ascending; more than one means
 *                               the buckets add several days together
 * @param buckets                non-empty buckets only, ascending by minute of day
 * @param callsWithoutTimestamp  calls left out because they carry no request timestamp
 * @param foldedEndpoints        how many rarely called endpoints were grouped into the
 *                               {@link #OTHER_ENDPOINTS} slice to bound the size; 0 when none
 */
public record TimeProfile(
        int version,
        int bucketMinutes,
        String from,
        String to,
        List<Day> days,
        List<Bucket> buckets,
        long callsWithoutTimestamp,
        int foldedEndpoints
) {
    public static final int CURRENT_VERSION = 1;
    /** Name of the slice that stands for every endpoint beyond the cap. */
    public static final String OTHER_ENDPOINTS = "(other endpoints)";

    public record Day(String date, long calls) {}

    /** Sums are kept (not averages) so buckets can be merged into a wider window; the median and P95 cannot be merged. */
    public record Bucket(
            int minuteOfDay,
            long calls,
            long totalDurationMs,
            long p50DurationMs,
            long p95DurationMs,
            long maxDurationMs,
            long slowCalls,
            List<EndpointSlice> endpoints
    ) {}

    public record EndpointSlice(String endpoint, long calls, long totalDurationMs, long slowCalls) {}
}
