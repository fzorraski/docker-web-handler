package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.JobExecution;
import br.com.fzdevx.domain.model.JobHealth;
import br.com.fzdevx.domain.model.OrphanJob;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Summarizes the job executions of an analysis per job: how often it fails, how long it runs and
 * how much of its own schedule it occupies. The interval is the median gap between consecutive
 * starts, so one late or skipped run does not distort it.
 */
@ApplicationScoped
public class GetJobHealthUseCase {

    /** Starts closer than this are the same firing, not two consecutive ones. */
    static final long MIN_INTERVAL_MS = 1000;

    public List<JobHealth> execute(List<JobExecution> executions, List<OrphanJob> orphanJobs) {
        Map<String, List<JobExecution>> byJob = new LinkedHashMap<>();
        for (JobExecution execution : executions) {
            byJob.computeIfAbsent(execution.jobName(), _ -> new ArrayList<>()).add(execution);
        }
        Map<String, List<LocalDateTime>> orphanStarts = new LinkedHashMap<>();
        if (orphanJobs != null) {
            for (OrphanJob orphan : orphanJobs) {
                orphanStarts.computeIfAbsent(orphan.jobName(), _ -> new ArrayList<>()).add(orphan.timestamp());
            }
        }

        // A job that never finished a run has no execution at all, and is the one most worth showing.
        for (String orphanOnly : orphanStarts.keySet()) {
            byJob.computeIfAbsent(orphanOnly, _ -> new ArrayList<>());
        }

        List<JobHealth> result = new ArrayList<>();
        for (var entry : byJob.entrySet()) {
            List<JobExecution> runs = entry.getValue();
            int failures = 0;
            long total = 0;
            long max = 0;
            List<LocalDateTime> starts = new ArrayList<>();
            for (JobExecution run : runs) {
                if (run.isFailed()) failures++;
                total += run.durationMs();
                max = Math.max(max, run.durationMs());
                if (run.startTimestamp() != null) starts.add(run.startTimestamp());
            }
            // A run that never finished still started on schedule.
            List<LocalDateTime> unfinished = orphanStarts.getOrDefault(entry.getKey(), List.of());
            unfinished.stream().filter(Objects::nonNull).forEach(starts::add);

            int count = runs.size();
            long avg = count > 0 ? total / count : 0;
            long interval = medianInterval(starts);
            double occupancy = interval > 0 ? round1(avg * 100.0 / interval) : -1;
            result.add(new JobHealth(
                    entry.getKey(), count, failures, count > 0 ? round1(failures * 100.0 / count) : 0,
                    avg, max, total, interval, occupancy,
                    count >= 2 && failures == count, unfinished.size()));
        }
        result.sort(Comparator.comparingLong(JobHealth::totalDurationMs).reversed()
                .thenComparing(Comparator.comparingInt(JobHealth::unfinished).reversed()));
        return result;
    }

    private static long medianInterval(List<LocalDateTime> starts) {
        if (starts.size() < 2) return -1;
        starts.sort(Comparator.naturalOrder());
        List<Long> gaps = new ArrayList<>(starts.size() - 1);
        for (int i = 1; i < starts.size(); i++) {
            long gap = Duration.between(starts.get(i - 1), starts.get(i)).toMillis();
            // Several triggers or threads firing the same job together are one tick of the schedule.
            if (gap >= MIN_INTERVAL_MS) gaps.add(gap);
        }
        if (gaps.isEmpty()) return -1;
        gaps.sort(Comparator.naturalOrder());
        int mid = gaps.size() / 2;
        return gaps.size() % 2 == 1 ? gaps.get(mid) : (gaps.get(mid - 1) + gaps.get(mid)) / 2;
    }

    private static double round1(double value) {
        return Math.round(value * 10) / 10.0;
    }
}
