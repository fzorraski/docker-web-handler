package br.com.fzdevx.application.dto;

import java.util.List;

/** Aggregated web-client metrics: one row per screen and one per grid. Averages of -1 mean "no sample". */
public record ScreenMetricStats(List<ScreenStat> screens, List<GridStat> grids) {

    public record ScreenStat(String screen, int count, int errorCount,
                             long avgMs, long p95Ms, long maxMs,
                             long avgOpenMs, long avgDataMs,
                             int firstOpenCount, long avgFirstOpenMs, long avgReopenMs) {}

    public record GridStat(String grid, String screen, List<String> searchTypes, int count, int errorCount,
                           long avgCountMs, long avgFetchMs, long avgTotalMs, long p95TotalMs, long maxTotalMs,
                           long maxTotalRows) {}
}
