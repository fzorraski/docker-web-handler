package br.com.fzdevx.domain.model;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public class LogAnalysis {

    private final String id;
    private final List<SourceFile> sourceFiles;
    private final int totalLineCount;
    private final Instant uploadedAt;
    private final LocalDateTime timeRangeStart;
    private final LocalDateTime timeRangeEnd;
    private final List<String> threads;
    private final List<String> endpoints;
    private final List<ApiCallPair> apiCalls;
    private final List<EndpointStats> endpointStats;
    private final Map<String, Integer> levelCounts;
    private final List<LogLine> errors;
    private final List<JobExecution> jobExecutions;
    private final List<RepeatedFailure> repeatedFailures;
    private final List<LogLine> allLines;
    private final List<OrphanRequest> orphanRequests;
    private final List<OrphanJob> orphanJobs;
    private List<CustomFieldResult> customFieldResults;
    private List<CriticalIssueSummary> criticalIssues;
    private List<CriticalIssueSummary> cachedBursts;
    private List<NpeLocationSummary> npeAnalysis;
    private List<ExceptionLocationSummary> exceptionAnalysis;
    private List<ScreenMetric> screenMetrics = List.of();
    private boolean screenMetricsTruncated;
    private List<HttpRequestError> httpErrors = List.of();
    private boolean httpErrorsTruncated;
    private List<ContentionEvent> contentionEvents = List.of();
    private boolean contentionEventsTruncated;
    /**
     * Label and uploader are stamped by the creating request and then read by other
     * users' request threads through the shared analysis cache. Both are volatile so
     * a reader cannot observe a half-stamped entry — the instances are @ApplicationScoped
     * and shared across simultaneous users.
     */
    private volatile String label;
    /** Username of whoever uploaded/created this analysis; null in legacy password mode. */
    private volatile String uploadedBy;

    public LogAnalysis(List<SourceFile> sourceFiles, int totalLineCount,
                       LocalDateTime timeRangeStart, LocalDateTime timeRangeEnd,
                       List<String> threads, List<String> endpoints,
                       List<ApiCallPair> apiCalls, List<EndpointStats> endpointStats,
                       Map<String, Integer> levelCounts, List<LogLine> errors,
                       List<JobExecution> jobExecutions, List<RepeatedFailure> repeatedFailures,
                       List<LogLine> allLines, List<OrphanRequest> orphanRequests,
                       List<OrphanJob> orphanJobs) {
        this.id = UUID.randomUUID().toString();
        this.sourceFiles = sourceFiles;
        this.totalLineCount = totalLineCount;
        this.uploadedAt = Instant.now();
        this.timeRangeStart = timeRangeStart;
        this.timeRangeEnd = timeRangeEnd;
        this.threads = threads;
        this.endpoints = endpoints;
        this.apiCalls = apiCalls;
        this.endpointStats = endpointStats;
        this.levelCounts = levelCounts;
        this.errors = errors;
        this.jobExecutions = jobExecutions;
        this.repeatedFailures = repeatedFailures;
        this.allLines = allLines;
        this.orphanRequests = orphanRequests != null ? orphanRequests : List.of();
        this.orphanJobs = orphanJobs != null ? orphanJobs : List.of();
        this.customFieldResults = List.of();
        this.criticalIssues = List.of();
        this.npeAnalysis = List.of();
        this.exceptionAnalysis = List.of();
    }

    /** Backwards-compatible constructor without orphans. */
    public LogAnalysis(List<SourceFile> sourceFiles, int totalLineCount,
                       LocalDateTime timeRangeStart, LocalDateTime timeRangeEnd,
                       List<String> threads, List<String> endpoints,
                       List<ApiCallPair> apiCalls, List<EndpointStats> endpointStats,
                       Map<String, Integer> levelCounts, List<LogLine> errors,
                       List<JobExecution> jobExecutions, List<RepeatedFailure> repeatedFailures,
                       List<LogLine> allLines) {
        this(sourceFiles, totalLineCount, timeRangeStart, timeRangeEnd, threads, endpoints,
                apiCalls, endpointStats, levelCounts, errors, jobExecutions, repeatedFailures,
                allLines, List.of(), List.of());
    }

    public record SourceFile(String filename, long size) {}

    public String getId() { return id; }
    public List<SourceFile> getSourceFiles() { return sourceFiles; }
    public int getTotalLineCount() { return totalLineCount; }
    public Instant getUploadedAt() { return uploadedAt; }
    public LocalDateTime getTimeRangeStart() { return timeRangeStart; }
    public LocalDateTime getTimeRangeEnd() { return timeRangeEnd; }
    public List<String> getThreads() { return threads; }
    public List<String> getEndpoints() { return endpoints; }
    public List<ApiCallPair> getApiCalls() { return apiCalls; }
    public List<EndpointStats> getEndpointStats() { return endpointStats; }
    public Map<String, Integer> getLevelCounts() { return levelCounts; }
    public List<LogLine> getErrors() { return errors; }
    public List<JobExecution> getJobExecutions() { return jobExecutions; }
    public List<RepeatedFailure> getRepeatedFailures() { return repeatedFailures; }
    public List<LogLine> getAllLines() { return allLines; }
    public List<OrphanRequest> getOrphanRequests() { return orphanRequests; }
    public List<OrphanJob> getOrphanJobs() { return orphanJobs; }
    public List<CustomFieldResult> getCustomFieldResults() { return customFieldResults; }

    public void setCustomFieldResults(List<CustomFieldResult> customFieldResults) {
        this.customFieldResults = customFieldResults != null ? customFieldResults : List.of();
    }

    public List<CriticalIssueSummary> getCriticalIssues() { return criticalIssues; }

    public void setCriticalIssues(List<CriticalIssueSummary> criticalIssues) {
        this.criticalIssues = criticalIssues != null ? criticalIssues : List.of();
    }

    public List<CriticalIssueSummary> getCachedBursts() { return cachedBursts; }
    public void setCachedBursts(List<CriticalIssueSummary> cachedBursts) { this.cachedBursts = cachedBursts; }

    public List<NpeLocationSummary> getNpeAnalysis() { return npeAnalysis; }

    public void setNpeAnalysis(List<NpeLocationSummary> npeAnalysis) {
        this.npeAnalysis = npeAnalysis != null ? npeAnalysis : List.of();
    }

    public String getLabel() { return label; }
    public void setLabel(String label) { this.label = label; }

    public String getUploadedBy() { return uploadedBy; }
    public void setUploadedBy(String uploadedBy) { this.uploadedBy = uploadedBy; }

    /** Web-client metric events (screen openings, searches), one per matching log line. */
    public List<ScreenMetric> getScreenMetrics() { return screenMetrics; }

    /** True when the log had more events than the configured limit and the rest were left out. */
    public boolean isScreenMetricsTruncated() { return screenMetricsTruncated; }

    public void setScreenMetrics(List<ScreenMetric> screenMetrics, boolean truncated) {
        this.screenMetrics = screenMetrics != null ? screenMetrics : List.of();
        this.screenMetricsTruncated = truncated;
    }

    /** Requests answered with HTTP 500 because an exception escaped the handler. */
    public List<HttpRequestError> getHttpErrors() { return httpErrors; }

    /** True when the log had more HTTP errors than the configured limit and the rest were left out. */
    public boolean isHttpErrorsTruncated() { return httpErrorsTruncated; }

    public void setHttpErrors(List<HttpRequestError> httpErrors, boolean truncated) {
        this.httpErrors = httpErrors != null ? httpErrors : List.of();
        this.httpErrorsTruncated = truncated;
    }

    /** Transaction contention incidents (optimistic lock, marked rollback, idle in transaction...). */
    public List<ContentionEvent> getContentionEvents() { return contentionEvents; }

    /** True when the log had more incidents than the configured limit and the rest were left out. */
    public boolean isContentionEventsTruncated() { return contentionEventsTruncated; }

    public void setContentionEvents(List<ContentionEvent> contentionEvents, boolean truncated) {
        this.contentionEvents = contentionEvents != null ? contentionEvents : List.of();
        this.contentionEventsTruncated = truncated;
    }

    public List<ExceptionLocationSummary> getExceptionAnalysis() { return exceptionAnalysis; }

    public void setExceptionAnalysis(List<ExceptionLocationSummary> exceptionAnalysis) {
        this.exceptionAnalysis = exceptionAnalysis != null ? exceptionAnalysis : List.of();
    }
}
