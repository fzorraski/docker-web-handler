package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.JobExecution;
import br.com.fzdevx.domain.model.JobHealth;
import br.com.fzdevx.domain.model.OrphanJob;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GetJobHealthUseCaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 5, 11, 0, 0);

    private final GetJobHealthUseCase useCase = new GetJobHealthUseCase();

    private static JobExecution run(String job, int startMinute, long durationMs, String result) {
        LocalDateTime start = T0.plusMinutes(startMinute);
        return new JobExecution(job, "trigger", "worker-1", start, start.plusNanos(durationMs * 1_000_000),
                durationMs, result, startMinute, startMinute + 1, "server.log");
    }

    @Test
    void computesFailureRateDurationsIntervalAndOccupancy() {
        var runs = List.of(
                run("StartOrder", 0, 120_000, "null"),
                run("StartOrder", 10, 180_000, "org.quartz.SchedulerException: boom"),
                run("StartOrder", 20, 150_000, "null"),
                // a skipped run must not move the interval: the median stays at 10 minutes
                run("StartOrder", 50, 150_000, "null"));

        JobHealth health = useCase.execute(runs, List.of()).getFirst();

        assertEquals("StartOrder", health.jobName());
        assertEquals(4, health.executions());
        assertEquals(1, health.failures());
        assertEquals(25.0, health.failureRatePct());
        assertEquals(150_000, health.avgDurationMs());
        assertEquals(180_000, health.maxDurationMs());
        assertEquals(600_000, health.totalDurationMs());
        assertEquals(600_000, health.medianIntervalMs());
        assertEquals(25.0, health.occupancyPct());
        assertFalse(health.alwaysFailing());
    }

    @Test
    void flagsAJobWhoseEveryExecutionFailedAndSortsByTotalTime() {
        var runs = new ArrayList<JobExecution>();
        for (int i = 0; i < 3; i++) runs.add(run("StockIntegration", i * 5, 10, "java.lang.NullPointerException"));
        runs.add(run("Slow", 0, 60_000, "null"));

        List<JobHealth> health = useCase.execute(runs, List.of());

        assertEquals(List.of("Slow", "StockIntegration"), health.stream().map(JobHealth::jobName).toList());
        assertTrue(health.get(1).alwaysFailing());
        assertEquals(100.0, health.get(1).failureRatePct());
        // one execution is not enough for an interval, nor for "always"
        assertEquals(-1, health.get(0).medianIntervalMs());
        assertEquals(-1, health.get(0).occupancyPct());
        assertFalse(health.get(0).alwaysFailing());
    }

    @Test
    void countsUnfinishedRunsAndUsesTheirStartForTheInterval() {
        var runs = List.of(run("Replenish", 0, 1000, "null"));
        var orphans = List.of(new OrphanJob("Replenish", "trigger", "worker-1", T0.plusMinutes(20), 99, "server.log"));

        JobHealth health = useCase.execute(runs, orphans).getFirst();

        assertEquals(1, health.unfinished());
        assertEquals(20 * 60_000, health.medianIntervalMs());
    }

    @Test
    void aJobThatNeverFinishedStillGetsARow() {
        var orphans = List.of(
                new OrphanJob("Hangs", "trigger", "worker-1", T0, 1, "server.log"),
                new OrphanJob("Hangs", "trigger", "worker-2", T0.plusMinutes(5), 9, "server.log"));

        List<JobHealth> health = useCase.execute(List.of(run("Fine", 0, 1000, "null")), orphans);

        assertEquals(List.of("Fine", "Hangs"), health.stream().map(JobHealth::jobName).toList());
        JobHealth hangs = health.get(1);
        assertEquals(0, hangs.executions());
        assertEquals(2, hangs.unfinished());
        assertEquals(0.0, hangs.failureRatePct());
        assertEquals(0, hangs.avgDurationMs());
        assertEquals(5 * 60_000, hangs.medianIntervalMs());
        assertFalse(hangs.alwaysFailing());
    }

    @Test
    void startsFiredTogetherByDifferentTriggersDoNotShrinkTheInterval() {
        var runs = new ArrayList<JobExecution>();
        for (int tick = 0; tick < 3; tick++) {
            for (int trigger = 0; trigger < 3; trigger++) {
                LocalDateTime start = T0.plusMinutes(tick * 10L).plusNanos(trigger * 3_000_000L);
                runs.add(new JobExecution("SyncJob", "trigger-" + trigger, "worker-" + trigger, start,
                        start.plusSeconds(6), 6000, "null", tick * 10 + trigger, tick * 10 + trigger + 1, "server.log"));
            }
        }

        JobHealth health = useCase.execute(runs, List.of()).getFirst();

        assertTrue(Math.abs(health.medianIntervalMs() - 600_000) < 100);
        assertEquals(1.0, health.occupancyPct());
    }
}
