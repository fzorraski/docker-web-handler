package br.com.fzdevx.domain.model;

/**
 * @param p50DurationMs median duration; {@link #UNKNOWN} when built without one. Stats exported
 *                      before the median existed still load for a comparison, which does not
 *                      read it: there the missing field arrives as 0, not as unknown.
 */
public record EndpointStats(
        String endpoint,
        int callCount,
        double avgDurationMs,
        long minDurationMs,
        long maxDurationMs,
        long p95DurationMs,
        int slowCount,
        double avgConnectionDelayMs,
        long p95ConnectionDelayMs,
        int slowConnectionCount,
        long p50DurationMs
) {
    public static final long UNKNOWN = -1;

    /** Stats without a median. */
    public EndpointStats(String endpoint, int callCount, double avgDurationMs, long minDurationMs,
                         long maxDurationMs, long p95DurationMs, int slowCount,
                         double avgConnectionDelayMs, long p95ConnectionDelayMs, int slowConnectionCount) {
        this(endpoint, callCount, avgDurationMs, minDurationMs, maxDurationMs, p95DurationMs, slowCount,
                avgConnectionDelayMs, p95ConnectionDelayMs, slowConnectionCount, UNKNOWN);
    }
}
