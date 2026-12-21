package br.com.fzdevx.domain.model;

/**
 * Health of one job over the analyzed period.
 *
 * @param failureRatePct   failures / executions, 0-100
 * @param medianIntervalMs median time between two consecutive starts; -1 with fewer than two starts
 * @param occupancyPct     average duration as a share of that interval (how much of its own schedule
 *                         the job spends running); -1 when the interval is unknown
 * @param alwaysFailing    every execution failed, and there were at least two
 * @param unfinished       starts with no end in the log (orphan jobs)
 */
public record JobHealth(
        String jobName,
        int executions,
        int failures,
        double failureRatePct,
        long avgDurationMs,
        long maxDurationMs,
        long totalDurationMs,
        long medianIntervalMs,
        double occupancyPct,
        boolean alwaysFailing,
        int unfinished
) {}
