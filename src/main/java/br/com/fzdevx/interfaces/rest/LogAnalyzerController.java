/**
 * Layer: interfaces/rest (presentation)
 * SOLID: S (single responsibility — HTTP routing and response mapping only, zero business logic),
 *        D (depends on application use cases, not infrastructure)
 * Behavior: identical to original — all logic moved to use cases and helpers
 */
package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.application.dto.AnalyzeLogFileRequest;
import br.com.fzdevx.application.dto.ApiCallQuery;
import br.com.fzdevx.application.dto.PaginatedResult;
import br.com.fzdevx.application.usecase.*;
import br.com.fzdevx.domain.model.*;
import br.com.fzdevx.domain.model.anomaly.*;
import br.com.fzdevx.domain.model.auth.Permission;
import br.com.fzdevx.domain.shared.InputValidator;
import br.com.fzdevx.infrastructure.config.LogPresetProvider;
import br.com.fzdevx.interfaces.rest.dto.LogLineFilterParams;
import br.com.fzdevx.interfaces.rest.util.AnalysisSummaryMapper;
import br.com.fzdevx.interfaces.rest.util.ContentDispositionHelper;
import br.com.fzdevx.interfaces.rest.util.LogLineTextFormatter;
import br.com.fzdevx.interfaces.rest.util.PayloadTruncationMapper;
import br.com.fzdevx.interfaces.rest.util.UploadFormParser;
import io.quarkus.logging.Log;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.StreamingOutput;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.jboss.resteasy.plugins.providers.multipart.MultipartFormDataInput;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;

@Path("/logs/analyzer")
@RequiresPermission(Permission.LOGS_VIEW)
public class LogAnalyzerController {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    @Inject
    AnalyzeLogFileUseCase analyzeLogFileUseCase;

    @Inject
    AnalyzeContainerLogsUseCase analyzeContainerLogsUseCase;

    @Inject
    br.com.fzdevx.infrastructure.docker.ContainerTenantGuard containerTenantGuard;

    @Inject
    LogPresetProvider logPresetProvider;

    @Inject
    QueryApiCallsUseCase queryApiCallsUseCase;

    @Inject
    ExportApiStatsUseCase exportApiStatsUseCase;

    @Inject
    GetPerformanceInsightsUseCase getPerformanceInsightsUseCase;

    @Inject
    GetTimeProfileUseCase getTimeProfileUseCase;

    @Inject
    QueryLogLinesUseCase queryLogLinesUseCase;

    @Inject
    GetThreadSummaryUseCase getThreadSummaryUseCase;

    @Inject
    QueryJobExecutionsUseCase queryJobExecutionsUseCase;

    @Inject
    QueryScreenMetricsUseCase queryScreenMetricsUseCase;

    @Inject
    QueryOrphanRequestsUseCase queryOrphanRequestsUseCase;

    @Inject
    QueryOrphanJobsUseCase queryOrphanJobsUseCase;

    @Inject
    GetJobHealthUseCase getJobHealthUseCase;

    @Inject
    GetEndpointFailuresUseCase getEndpointFailuresUseCase;

    @Inject
    QueryHttpErrorsUseCase queryHttpErrorsUseCase;

    @Inject
    QueryTransactionContentionUseCase queryTransactionContentionUseCase;

    @Inject
    QueryCriticalIssuesUseCase queryCriticalIssuesUseCase;

    @Inject
    QueryNpeAnalysisUseCase queryNpeAnalysisUseCase;

    @Inject
    QueryExceptionAnalysisUseCase queryExceptionAnalysisUseCase;

    @Inject
    QueryCustomFieldsUseCase queryCustomFieldsUseCase;

    @Inject
    DetectAnomaliesUseCase detectAnomaliesUseCase;

    @Inject
    DetectDuplicateRequestsUseCase detectDuplicateRequestsUseCase;

    @Inject
    GetSystemHealthUseCase getSystemHealthUseCase;

    @Inject
    GenerateReportUseCase generateReportUseCase;

    @Inject
    br.com.fzdevx.interfaces.rest.util.LogAnalysisBroadcaster logAnalysisBroadcaster;

    @Inject
    br.com.fzdevx.infrastructure.config.RuntimeSettingsService runtimeSettings;

    @Inject
    br.com.fzdevx.infrastructure.config.ActorResolver actorResolver;

    @Inject
    br.com.fzdevx.infrastructure.config.CurrentUser currentUser;

    /** Creator attribution is its own permission, as it is for containers. */
    private boolean canSeeUploader() {
        return currentUser.hasPermission(Permission.AUDIT_VIEW);
    }

    @Inject
    @ConfigProperty(name = "log.analyzer.max-file-size-mb", defaultValue = "500")
    int maxFileSizeMb;

    @Inject
    @ConfigProperty(name = "log.analyzer.slow-threshold-ms", defaultValue = "1000")
    int defaultSlowThresholdMs;

    @Inject
    @ConfigProperty(name = "log.analyzer.container-tail", defaultValue = "10000")
    int defaultContainerTail;

    @Inject
    @ConfigProperty(name = "log.analyzer.default-preset", defaultValue = "WILDFLY")
    String defaultPresetName;

    @Inject
    @ConfigProperty(name = "log.analyzer.payload-truncate-threshold", defaultValue = "102400")
    int payloadTruncateThreshold;

    @GET
    @Path("/status")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getStatus() {
        return Response.ok(Map.of(
                "enabled", runtimeSettings.isLogAnalyzerEnabled(),
                "presets", logPresetProvider.allPresets().stream().map(AnalysisSummaryMapper::presetToMap).toList(),
                "defaultPreset", defaultPresetName,
                "containerTail", defaultContainerTail,
                "maxFiles", analyzeLogFileUseCase.getMaxFiles(),
                "currentFiles", analyzeLogFileUseCase.getAnalysisCount()
        )).build();
    }

    @RequiresPermission(Permission.LOGS_ANALYZE)
    @POST
    @Path("/upload")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    @Produces(MediaType.APPLICATION_JSON)
    public Response uploadAndAnalyze(MultipartFormDataInput input) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();

        AnalyzeLogFileRequest request = null;
        try {
            request = parseUploadForm(input);
            var duplicates = analyzeLogFileUseCase.findDuplicateFilenames(
                    request.getFilenames(), logAnalysisBroadcaster.getActiveFilenames());
            if (!duplicates.isEmpty()) {
                return Response.status(Response.Status.CONFLICT)
                        .entity(Map.of("error", "File(s) already analyzed: " + String.join(", ", duplicates),
                                "duplicates", duplicates))
                        .build();
            }
            var result = analyzeLogFileUseCase.analyze(
                    request.getTempFiles(), request.getFilenames(),
                    request.getPreset(), request.getSlowThresholdMs(), request.getOptions(),
                    new AnalyzeLogFileUseCase.Attribution(actorResolver.usernameOrSystem(), request.getLabel()));
            if (result.evictedId() != null) {
                logAnalysisBroadcaster.broadcastDeleted(result.evictedId());
            }
            return Response.ok(AnalysisSummaryMapper.toSummaryMap(result.analysis(), canSeeUploader())).build();
        } catch (IllegalArgumentException e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", e.getMessage())).build();
        } catch (Exception e) {
            Log.errorf("Log analysis failed: %s", e.getMessage());
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(Map.of("error", "Log analysis failed. Please try again.")).build();
        } finally {
            if (request != null) request.cleanupTempFiles();
        }
    }

    /**
     * Parse multipart upload form into an AnalyzeLogFileRequest.
     * Shared between the synchronous upload and the SSE prepare endpoint.
     * Throws IllegalArgumentException for validation errors.
     */
    AnalyzeLogFileRequest parseUploadForm(MultipartFormDataInput input) throws Exception {
        return UploadFormParser.parse(input, logPresetProvider, defaultPresetName,
                defaultSlowThresholdMs, maxFileSizeMb);
    }

    @RequiresPermission(Permission.LOGS_ANALYZE)
    @POST
    @Path("/from-container/{containerId}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response analyzeContainerLogs(@PathParam("containerId") String containerId,
                                         @QueryParam("containerName") String containerName,
                                         @QueryParam("preset") String presetName,
                                         @QueryParam("slowThresholdMs") Integer slowThresholdMs,
                                         @QueryParam("lines") Integer lines,
                                         @QueryParam("direction") @DefaultValue("tail") String direction) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();

        Optional<String> idError = InputValidator.validateContainerId(containerId);
        if (idError.isPresent()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", idError.get()))
                    .build();
        }

        // squad isolation: logs of another tenant's container must stay unreadable
        containerTenantGuard.requireVisible(containerId);

        int requestedLines = Math.clamp(lines != null ? lines : defaultContainerTail, 100, 100_000);
        LogPreset preset = presetName != null ? logPresetProvider.byName(presetName) : logPresetProvider.byName(defaultPresetName);
        int threshold = slowThresholdMs != null ? slowThresholdMs : defaultSlowThresholdMs;

        try {
            LogAnalysis analysis = analyzeContainerLogsUseCase.execute(
                    containerId, containerName, requestedLines, direction, preset, threshold,
                    new AnalyzeLogFileUseCase.Attribution(actorResolver.usernameOrSystem(), null)
            );
            return Response.ok(AnalysisSummaryMapper.toSummaryMap(analysis, canSeeUploader())).build();
        } catch (AnalyzeContainerLogsUseCase.ContainerLogException e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", e.getMessage()))
                    .build();
        } catch (Exception e) {
            Log.errorf("Container log analysis failed: %s", e.getMessage());
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(Map.of("error", "Failed to analyze container logs."))
                    .build();
        }
    }

    @RequiresPermission(Permission.LOGS_ANALYZE)
    @POST
    @Path("/compose")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response compose(Map<String, Object> body) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();

        Object idsObj = body.get("ids");
        if (!(idsObj instanceof List<?> rawList)) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "'ids' must be an array."))
                    .build();
        }
        List<String> ids = rawList.stream().map(Object::toString).toList();
        if (ids.size() < 2) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "At least 2 analysis IDs are required."))
                    .build();
        }

        String presetName = (String) body.get("preset");
        LogPreset preset = presetName != null ? logPresetProvider.byName(presetName) : logPresetProvider.byName(defaultPresetName);

        Object slowObj = body.get("slowThresholdMs");
        int slowThresholdMsValue = slowObj instanceof Number n ? n.intValue() : defaultSlowThresholdMs;

        var options = UploadFormParser.parseAnalysisOptionsFromMap(body.get("options"));

        LogAnalysis composed = analyzeLogFileUseCase.compose(ids, preset, slowThresholdMsValue, options,
                new AnalyzeLogFileUseCase.Attribution(actorResolver.usernameOrSystem(), null));
        if (composed == null) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("error", "No valid analyses found for the given IDs."))
                    .build();
        }
        return Response.ok(AnalysisSummaryMapper.toSummaryMap(composed, canSeeUploader())).build();
    }

    @GET
    @Path("/{id}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getAnalysis(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        return Response.ok(AnalysisSummaryMapper.toSummaryMap(analysis, canSeeUploader())).build();
    }

    @RequiresPermission(Permission.LOGS_ANALYZE)
    @DELETE
    @Path("/{id}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response deleteAnalysis(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        boolean deleted = analyzeLogFileUseCase.delete(id);
        if (!deleted) return analysisNotFound();
        logAnalysisBroadcaster.broadcastDeleted(id);
        return Response.ok(Map.of("deleted", true)).build();
    }

    @GET
    @Path("/{id}/api-calls")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getApiCalls(@PathParam("id") String id,
                                @QueryParam("endpoint") String endpoint,
                                @QueryParam("thread") String thread,
                                @QueryParam("minDuration") Long minDuration,
                                @QueryParam("maxDuration") Long maxDuration,
                                @QueryParam("slowOnly") @DefaultValue("false") boolean slowOnly,
                                @QueryParam("slowConnectionOnly") @DefaultValue("false") boolean slowConnectionOnly,
                                @QueryParam("minConnectionDelay") Long minConnectionDelay,
                                @QueryParam("maxConnectionDelay") Long maxConnectionDelay,
                                @QueryParam("search") String search,
                                @QueryParam("exclude") String exclude,
                                @QueryParam("timeFrom") String timeFromStr,
                                @QueryParam("timeTo") String timeToStr,
                                @QueryParam("sort") @DefaultValue("time") String sort,
                                @QueryParam("sortDir") @DefaultValue("asc") String sortDir,
                                @QueryParam("page") @DefaultValue("0") int page,
                                @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        LocalDateTime timeFrom = parseDateTime(timeFromStr);
        LocalDateTime timeTo = parseDateTime(timeToStr);

        var result = queryApiCallsUseCase.execute(analysis.getApiCalls(),
                new ApiCallQuery(endpoint, thread, minDuration, maxDuration, slowOnly,
                        slowConnectionOnly, minConnectionDelay, maxConnectionDelay,
                        search, exclude, timeFrom, timeTo, sort, sortDir, page, size));
        var truncated = result.map(p -> PayloadTruncationMapper.toResponse(p, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    private LocalDateTime parseDateTime(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return LocalDateTime.parse(value);
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    @GET
    @Path("/{id}/api-stats")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getApiStats(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        return Response.ok(analysis.getEndpointStats()).build();
    }

    @GET
    @Path("/{id}/api-stats/failures")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getApiStatsFailures(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        return Response.ok(getEndpointFailuresUseCase.execute(analysis.getOrphanRequests(), analysis.getHttpErrors())).build();
    }

    @GET
    @Path("/{id}/api-stats/export")
    @Produces(MediaType.APPLICATION_JSON)
    public Response exportApiStats(@PathParam("id") String id, @QueryParam("source") String source) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        if (unknownSource(source)) return badSource();

        // source=screens exports the web-client screen events in the same shape, one "endpoint" per screen.
        var export = screens(source)
                ? exportApiStatsUseCase.executeForScreens(analysis, queryScreenMetricsUseCase.asAllCalls(analysis.getScreenMetrics()))
                : exportApiStatsUseCase.execute(analysis);
        String filename = exportApiStatsUseCase.buildFilename(analysis);
        return Response.ok(export, MediaType.APPLICATION_JSON)
                .header("Content-Disposition", ContentDispositionHelper.buildAttachmentHeader(filename))
                .build();
    }

    @GET
    @Path("/{id}/performance-insights")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getPerformanceInsights(@PathParam("id") String id,
                                           @QueryParam("endpoint") String endpoint,
                                           @QueryParam("source") String source) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        if (unknownSource(source)) return badSource();

        // source=screens plots the web-client screen events instead of the API calls; "endpoint" is then a screen.
        var calls = screens(source)
                ? queryScreenMetricsUseCase.asCalls(analysis.getScreenMetrics())
                : analysis.getApiCalls();
        PerformanceInsights insights = getPerformanceInsightsUseCase.computeInsights(
                calls, endpoint,
                analysis.getTimeRangeStart(), analysis.getTimeRangeEnd());
        return Response.ok(insights).build();
    }

    /**
     * Traffic folded onto the clock, for comparing two analyses (or two windows of one) by time of day.
     * {@code from}/{@code to} narrow it to a window, e.g. a single day of a multi-day log.
     * {@code source=screens} profiles the web-client screen events instead of the API calls;
     * each "endpoint" of the profile is then a screen.
     */
    // only the compare page reads it
    @RequiresPermission(value = Permission.LOGS_VIEW, allOf = Permission.LOGS_COMPARE)
    @GET
    @Path("/{id}/time-profile")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getTimeProfile(@PathParam("id") String id,
                                   @QueryParam("bucketMinutes") Integer bucketMinutes,
                                   @QueryParam("from") String from,
                                   @QueryParam("to") String to,
                                   @QueryParam("source") String source) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        if (unknownSource(source)) return badSource();
        // Untimed screen events are passed on too: the profile leaves them out and says how many.
        var calls = screens(source)
                ? queryScreenMetricsUseCase.asAllCalls(analysis.getScreenMetrics())
                : analysis.getApiCalls();
        try {
            return Response.ok(getTimeProfileUseCase.execute(calls, bucketMinutes, from, to)).build();
        } catch (IllegalArgumentException e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", e.getMessage())).build();
        }
    }

    @GET
    @Path("/{id}/bucket-endpoints")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getBucketEndpoints(@PathParam("id") String id,
                                       @QueryParam("timestamp") String timestamp,
                                       @QueryParam("endpoint") String endpoint,
                                       @QueryParam("limit") @DefaultValue("7") int limit) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        if (timestamp == null || timestamp.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "timestamp query parameter is required"))
                    .build();
        }
        limit = Math.clamp(limit, 1, 100);
        try {
            var bucketEndpoints = getPerformanceInsightsUseCase.computeBucketEndpoints(
                    analysis.getApiCalls(), endpoint,
                    analysis.getTimeRangeStart(), analysis.getTimeRangeEnd(),
                    timestamp, limit);
            return Response.ok(bucketEndpoints).build();
        } catch (DateTimeParseException e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid timestamp format. Expected ISO-8601 date-time."))
                    .build();
        }
    }

    @GET
    @Path("/{id}/lines")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getLines(@PathParam("id") String id,
                             @BeanParam LogLineFilterParams filter,
                             @QueryParam("page") @DefaultValue("0") int page,
                             @QueryParam("size") @DefaultValue("100") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryLogLinesUseCase.queryLines(analysis.getAllLines(), filter.toQuery(), page, size);
        var truncated = result.map(h -> PayloadTruncationMapper.toResponse(h.line(), payloadTruncateThreshold, h.context(), h.position()));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/lines/resolve-page")
    @Produces(MediaType.APPLICATION_JSON)
    public Response resolvePageForLine(@PathParam("id") String id,
                                       @QueryParam("line") int line,
                                       @QueryParam("lineFile") String lineFile,
                                       @QueryParam("position") @DefaultValue("-1") int position,
                                       @BeanParam LogLineFilterParams filter,
                                       @QueryParam("size") @DefaultValue("1000") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        if (line <= 0 && position < 0) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Parameter 'line' must be positive."))
                    .build();
        }
        if (position >= analysis.getAllLines().size()) {
            return Response.ok(Map.of("page", -1, "found", false)).build();
        }

        var location = queryLogLinesUseCase.locate(analysis.getAllLines(), filter.toQuery(), line,
                lineFile == null || lineFile.isBlank() ? null : lineFile, position, size);
        if (location == null) return Response.ok(Map.of("page", -1, "found", false)).build();
        return Response.ok(Map.of("page", location.page(), "found", true,
                "position", location.position(), "line", location.lineNumber())).build();
    }

    /** Occurrences of {@code find} among the filtered lines, for next/previous navigation. */
    @GET
    @Path("/{id}/lines/matches")
    @Produces(MediaType.APPLICATION_JSON)
    public Response findLineMatches(@PathParam("id") String id,
                                    @QueryParam("find") String find,
                                    @BeanParam LogLineFilterParams filter) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var matches = queryLogLinesUseCase.findMatches(analysis.getAllLines(), filter.toQuery(), find);
        return Response.ok(Map.of(
                "total", matches.total(),
                "truncated", matches.truncated(),
                "lines", matches.lines(),
                "indexes", matches.indexes(),
                "positions", matches.positions())).build();
    }

    /** First filtered line logged at or after {@code time}. */
    @GET
    @Path("/{id}/lines/at-time")
    @Produces(MediaType.APPLICATION_JSON)
    public Response resolveLineAtTime(@PathParam("id") String id,
                                      @QueryParam("time") String time,
                                      @BeanParam LogLineFilterParams filter) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        LocalDateTime parsed = LogLineFilterParams.parseDateTime(time);
        if (parsed == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Parameter 'time' must be an ISO date-time."))
                    .build();
        }
        int position = queryLogLinesUseCase.positionAtTime(analysis.getAllLines(), filter.toQuery(), parsed);
        if (position < 0) return Response.ok(Map.of("line", -1, "found", false)).build();
        return Response.ok(Map.of("line", analysis.getAllLines().get(position).lineNumber(),
                "position", position, "found", true)).build();
    }

    /** The API call a line belongs to, so the raw log can show that request alone. */
    @GET
    @Path("/{id}/lines/request")
    @Produces(MediaType.APPLICATION_JSON)
    public Response findLineRequest(@PathParam("id") String id, @QueryParam("line") int line,
                                    @QueryParam("sourceFile") String sourceFile) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var span = queryLogLinesUseCase.findRequestSpan(analysis.getAllLines(), analysis.getApiCalls(), line,
                sourceFile == null || sourceFile.isBlank() ? null : sourceFile);
        if (span == null) return Response.ok(Map.of("found", false)).build();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("found", true);
        body.put("endpoint", span.endpoint());
        body.put("thread", span.thread());
        body.put("correlationId", span.correlationId());
        body.put("sourceFile", span.sourceFile());
        body.put("fromLine", span.fromLine());
        body.put("toLine", span.toLine());
        body.put("durationMs", span.durationMs());
        return Response.ok(body).build();
    }

    /** The filtered lines as a text file, written as they are read so a large log is never held twice. */
    @GET
    @Path("/{id}/lines/export")
    @Produces(MediaType.TEXT_PLAIN)
    public Response exportLines(@PathParam("id") String id, @BeanParam LogLineFilterParams filter) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var query = filter.toQuery();
        // resolved before streaming starts, so an invalid regex is still answered with a 400
        queryLogLinesUseCase.queryLines(analysis.getAllLines(), query, 0, 1);
        StreamingOutput stream = out -> {
            try (var writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8))) {
                queryLogLinesUseCase.forEachLine(analysis.getAllLines(), query, l -> {
                    try {
                        writer.write(LogLineTextFormatter.format(l));
                        writer.write('\n');
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                });
            } catch (UncheckedIOException e) {
                throw e.getCause();
            }
        };
        return Response.ok(stream, MediaType.TEXT_PLAIN + ";charset=UTF-8")
                .header("Content-Disposition", "attachment; filename=\"log-lines.txt\"")
                .build();
    }

    /** Errors and warnings along the filtered lines, for the strip beside the raw log. */
    @GET
    @Path("/{id}/lines/density")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getLineDensity(@PathParam("id") String id,
                                   @BeanParam LogLineFilterParams filter,
                                   @QueryParam("slices") @DefaultValue("200") int slices) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var density = queryLogLinesUseCase.density(analysis.getAllLines(), filter.toQuery(), slices);
        return Response.ok(Map.of(
                "total", density.total(),
                "errors", density.errors(),
                "warns", density.warns(),
                "firstLines", density.firstLines(),
                "firstPositions", density.firstPositions())).build();
    }

    @GET
    @Path("/{id}/lines/range")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getLineRange(@PathParam("id") String id,
                                  @QueryParam("from") @DefaultValue("0") int from,
                                  @QueryParam("to") @DefaultValue("0") int to,
                                  @QueryParam("level") String level,
                                  @QueryParam("page") @DefaultValue("0") int page,
                                  @QueryParam("size") @DefaultValue("500") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        if (from <= 0 || to <= 0 || from > to) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid range. 'from' and 'to' must be positive and from <= to."))
                    .build();
        }

        var result = queryLogLinesUseCase.queryLineRange(analysis.getAllLines(), from, to, level, page, size);
        var truncated = result.map(l -> PayloadTruncationMapper.toResponse(l, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/lines/content")
    @Produces(MediaType.TEXT_PLAIN)
    public Response downloadLineContent(@PathParam("id") String id,
                                         @QueryParam("line") int line,
                                         @QueryParam("position") @DefaultValue("-1") int position) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        // the position names one line; a line number alone is ambiguous when several files were analyzed
        var allLines = analysis.getAllLines();
        var match = position >= 0
                ? (position < allLines.size() ? java.util.Optional.of(allLines.get(position)) : java.util.Optional.<LogLine>empty())
                : allLines.stream().filter(l -> l.lineNumber() == line).findFirst();
        if (match.isEmpty()) return Response.status(Response.Status.NOT_FOUND).build();

        String message = match.get().message();
        if (message == null) message = "";

        String finalMessage = message;
        StreamingOutput stream = out -> {
            try (var writer = new OutputStreamWriter(out, StandardCharsets.UTF_8)) {
                writer.write(finalMessage);
            }
        };
        return Response.ok(stream, MediaType.TEXT_PLAIN)
                .header("Content-Disposition", "attachment; filename=\"log-line-" + match.get().lineNumber() + ".txt\"")
                .build();
    }

    @GET
    @Path("/{id}/threads")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getThreads(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(getThreadSummaryUseCase.execute(analysis.getAllLines())).build();
    }

    @GET
    @Path("/{id}/endpoints")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getEndpoints(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        return Response.ok(analysis.getEndpoints()).build();
    }

    @GET
    @Path("/{id}/screen-metrics")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getScreenMetrics(@PathParam("id") String id,
                                     @QueryParam("action") String action,
                                     @QueryParam("screen") String screen,
                                     @QueryParam("user") String user,
                                     @QueryParam("status") String status,
                                     @QueryParam("timeFrom") String timeFrom,
                                     @QueryParam("timeTo") String timeTo,
                                     @QueryParam("sort") @DefaultValue("time") String sort,
                                     @QueryParam("sortDir") @DefaultValue("asc") String sortDir,
                                     @QueryParam("page") @DefaultValue("0") int page,
                                     @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryScreenMetricsUseCase.query(analysis.getScreenMetrics(),
                new QueryScreenMetricsUseCase.Query(action, screen, user, status,
                        parseDateTime(timeFrom), parseDateTime(timeTo), analysis.getTimeRangeStart(),
                        sort, sortDir, page, size));
        return Response.ok(result.toMap()).build();
    }

    @GET
    @Path("/{id}/screen-metrics/filters")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getScreenMetricFilters(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(queryScreenMetricsUseCase.getFilters(analysis.getScreenMetrics())).build();
    }

    @GET
    @Path("/{id}/screen-metrics/stats")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getScreenMetricStats(@PathParam("id") String id,
                                         @QueryParam("action") String action,
                                         @QueryParam("user") String user) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(queryScreenMetricsUseCase.stats(analysis.getScreenMetrics(), action, user)).build();
    }

    @GET
    @Path("/{id}/jobs")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getJobs(@PathParam("id") String id,
                            @QueryParam("jobName") String jobName,
                            @QueryParam("thread") String thread,
                            @QueryParam("status") String status,
                            @QueryParam("sort") @DefaultValue("time") String sort,
                            @QueryParam("sortDir") @DefaultValue("asc") String sortDir,
                            @QueryParam("page") @DefaultValue("0") int page,
                            @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryJobExecutionsUseCase.query(analysis.getJobExecutions(), jobName, thread, status, sort, sortDir, page, size);
        return Response.ok(result.toMap()).build();
    }

    @GET
    @Path("/{id}/jobs/filters")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getJobFilters(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(queryJobExecutionsUseCase.getFilters(analysis.getJobExecutions())).build();
    }

    @GET
    @Path("/{id}/jobs/health")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getJobHealth(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(getJobHealthUseCase.execute(analysis.getJobExecutions(), analysis.getOrphanJobs())).build();
    }

    @GET
    @Path("/{id}/http-errors")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getHttpErrors(@PathParam("id") String id,
                                  @QueryParam("url") String url,
                                  @QueryParam("cause") String cause,
                                  @QueryParam("thread") String thread,
                                  @QueryParam("page") @DefaultValue("0") int page,
                                  @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(queryHttpErrorsUseCase.query(analysis.getHttpErrors(), url, cause, thread, page, size).toMap()).build();
    }

    @GET
    @Path("/{id}/http-errors/summary")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getHttpErrorSummary(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("total", analysis.getHttpErrors().size());
        body.put("truncated", analysis.isHttpErrorsTruncated());
        body.put("urls", queryHttpErrorsUseCase.summary(analysis.getHttpErrors()));
        body.put("filters", queryHttpErrorsUseCase.getFilters(analysis.getHttpErrors()));
        return Response.ok(body).build();
    }

    @GET
    @Path("/{id}/transaction-contention")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getTransactionContention(@PathParam("id") String id,
                                             @QueryParam("type") String type,
                                             @QueryParam("component") String component,
                                             @QueryParam("table") String table,
                                             @QueryParam("thread") String thread,
                                             @QueryParam("timeFrom") String timeFrom,
                                             @QueryParam("timeTo") String timeTo,
                                             @QueryParam("page") @DefaultValue("0") int page,
                                             @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryTransactionContentionUseCase.query(analysis.getContentionEvents(),
                new QueryTransactionContentionUseCase.Query(type, component, table, thread,
                        parseDateTime(timeFrom), parseDateTime(timeTo), page, size));
        return Response.ok(result.toMap()).build();
    }

    @GET
    @Path("/{id}/transaction-contention/summary")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getTransactionContentionSummary(@PathParam("id") String id,
                                                    @QueryParam("bucketMinutes") @DefaultValue("10") int bucketMinutes) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("truncated", analysis.isContentionEventsTruncated());
        body.put("summary", queryTransactionContentionUseCase.summary(analysis.getContentionEvents(), bucketMinutes));
        body.put("filters", queryTransactionContentionUseCase.getFilters(analysis.getContentionEvents()));
        return Response.ok(body).build();
    }

    @GET
    @Path("/{id}/failures")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getFailures(@PathParam("id") String id,
                                @QueryParam("page") @DefaultValue("0") int page,
                                @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();
        var result = PaginatedResult.of(analysis.getRepeatedFailures(), page, size);
        var truncated = result.map(f -> PayloadTruncationMapper.toResponse(f, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/orphan-requests")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getOrphanRequests(@PathParam("id") String id,
                                      @QueryParam("endpoint") String endpoint,
                                      @QueryParam("thread") String thread,
                                      @QueryParam("page") @DefaultValue("0") int page,
                                      @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryOrphanRequestsUseCase.execute(analysis.getOrphanRequests(), endpoint, thread, page, size);
        var truncated = result.map(o -> PayloadTruncationMapper.toResponse(o, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/orphan-jobs")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getOrphanJobs(@PathParam("id") String id,
                                  @QueryParam("jobName") String jobName,
                                  @QueryParam("thread") String thread,
                                  @QueryParam("page") @DefaultValue("0") int page,
                                  @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryOrphanJobsUseCase.execute(analysis.getOrphanJobs(), jobName, thread, page, size);
        return Response.ok(result.toMap()).build();
    }

    @GET
    @Path("/{id}/api-calls/payload")
    @Produces(MediaType.TEXT_PLAIN)
    public Response downloadApiCallPayload(@PathParam("id") String id,
                                           @QueryParam("line") int line,
                                           @QueryParam("type") @DefaultValue("request") String type) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var match = analysis.getApiCalls().stream()
                .filter(c -> c.requestLineNumber() == line)
                .findFirst();
        if (match.isEmpty()) return Response.status(Response.Status.NOT_FOUND).build();

        ApiCallPair call = match.get();
        String payload = "response".equalsIgnoreCase(type) ? call.responsePayload() : call.requestPayload();
        if (payload == null) payload = "";

        String finalPayload = payload;
        StreamingOutput stream = out -> {
            try (var writer = new OutputStreamWriter(out, StandardCharsets.UTF_8)) {
                writer.write(finalPayload);
            }
        };
        return Response.ok(stream, MediaType.TEXT_PLAIN)
                .header("Content-Disposition", "attachment; filename=\"payload-" + type + "-line" + line + ".txt\"")
                .build();
    }

    @GET
    @Path("/{id}/orphan-requests/payload")
    @Produces(MediaType.TEXT_PLAIN)
    public Response downloadOrphanPayload(@PathParam("id") String id,
                                           @QueryParam("line") int line) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var match = analysis.getOrphanRequests().stream()
                .filter(o -> o.lineNumber() == line)
                .findFirst();
        if (match.isEmpty()) return Response.status(Response.Status.NOT_FOUND).build();

        String payload = match.get().payload();
        if (payload == null) payload = "";

        String finalPayload = payload;
        StreamingOutput stream = out -> {
            try (var writer = new OutputStreamWriter(out, StandardCharsets.UTF_8)) {
                writer.write(finalPayload);
            }
        };
        return Response.ok(stream, MediaType.TEXT_PLAIN)
                .header("Content-Disposition", "attachment; filename=\"payload-orphan-line" + line + ".txt\"")
                .build();
    }

    @GET
    @Path("/{id}/critical-issues")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getCriticalIssues(@PathParam("id") String id,
                                      @QueryParam("category") String category) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var summaries = queryCriticalIssuesUseCase.queryByCategory(analysis.getCriticalIssues(), category);
        var truncated = summaries.stream()
                .map(s -> PayloadTruncationMapper.toResponse(s, payloadTruncateThreshold))
                .toList();
        return Response.ok(truncated).build();
    }

    @GET
    @Path("/{id}/critical-issues/bursts")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getCriticalBursts(@PathParam("id") String id,
                                      @QueryParam("threshold") Integer threshold,
                                      @QueryParam("window") Integer windowMinutes) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(queryCriticalIssuesUseCase.getBurstSummaries(analysis, threshold, windowMinutes)).build();
    }

    @GET
    @Path("/{id}/critical-issues/bursts/{category}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getCriticalBurstsByCategory(@PathParam("id") String id,
                                                @PathParam("category") String category,
                                                @QueryParam("page") @DefaultValue("0") int page,
                                                @QueryParam("size") @DefaultValue("10") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryCriticalIssuesUseCase.getBurstsByCategory(analysis, category, page, size);
        return Response.ok(result.toMap()).build();
    }

    @GET
    @Path("/{id}/critical-issues/bursts/{category}/{burstIndex}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getCriticalBurstIssues(@PathParam("id") String id,
                                           @PathParam("category") String category,
                                           @PathParam("burstIndex") int burstIndex,
                                           @QueryParam("page") @DefaultValue("0") int page,
                                           @QueryParam("size") @DefaultValue("25") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryCriticalIssuesUseCase.getBurstIssues(analysis, category, burstIndex, page, size);
        if (result.isEmpty()) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("error", "Burst not found"))
                    .build();
        }
        return Response.ok(result.get().toMap()).build();
    }

    @GET
    @Path("/{id}/npe-analysis")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getNpeAnalysis(@PathParam("id") String id,
                                   @QueryParam("page") @DefaultValue("0") int page,
                                   @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryNpeAnalysisUseCase.querySummaries(analysis.getNpeAnalysis(), page, size);
        var truncated = result.map(s -> PayloadTruncationMapper.toResponse(s, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/npe-analysis/{origin}/occurrences")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getNpeOccurrences(@PathParam("id") String id,
                                      @PathParam("origin") String origin,
                                      @QueryParam("page") @DefaultValue("0") int page,
                                      @QueryParam("size") @DefaultValue("25") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryNpeAnalysisUseCase.queryOccurrences(analysis.getNpeAnalysis(), origin, page, size);
        var truncated = result.map(o -> PayloadTruncationMapper.toResponse(o, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/exception-analysis")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getExceptionAnalysis(@PathParam("id") String id,
                                          @QueryParam("page") @DefaultValue("0") int page,
                                          @QueryParam("size") @DefaultValue("50") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryExceptionAnalysisUseCase.querySummaries(analysis.getExceptionAnalysis(), page, size);
        var truncated = result.map(s -> PayloadTruncationMapper.toResponse(s, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/exception-analysis/{origin}/occurrences")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getExceptionOccurrences(@PathParam("id") String id,
                                             @PathParam("origin") String origin,
                                             @QueryParam("page") @DefaultValue("0") int page,
                                             @QueryParam("size") @DefaultValue("25") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryExceptionAnalysisUseCase.queryOccurrences(analysis.getExceptionAnalysis(), origin, page, size);
        var truncated = result.map(o -> PayloadTruncationMapper.toResponse(o, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/custom-fields/{fieldName}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getCustomFieldMatches(@PathParam("id") String id,
                                          @PathParam("fieldName") String fieldName,
                                          @QueryParam("search") String search,
                                          @QueryParam("thread") String thread,
                                          @QueryParam("sort") String sort,
                                          @QueryParam("sortDir") @DefaultValue("asc") String sortDir,
                                          @QueryParam("page") @DefaultValue("0") int page,
                                          @QueryParam("size") @DefaultValue("100") int size) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var result = queryCustomFieldsUseCase.execute(analysis.getCustomFieldResults(),
                fieldName, search, thread, sort, sortDir, page, size);

        if (!result.found()) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("error", "Custom field not found."))
                    .build();
        }

        if (result.countOnly()) {
            return Response.ok(Map.of(
                    "fieldName", result.fieldName(),
                    "matchCount", result.matchCount(),
                    "countOnly", true,
                    "data", List.of(),
                    "total", 0,
                    "page", 0,
                    "size", size
            )).build();
        }

        var truncated = result.paginated().map(m -> PayloadTruncationMapper.toResponse(m, payloadTruncateThreshold));
        return Response.ok(truncated.toMap()).build();
    }

    @GET
    @Path("/{id}/anomaly-detection")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getAnomalyDetection(@PathParam("id") String id,
                                         @QueryParam("signalType") @DefaultValue("ERROR_COUNT") String signalType,
                                         @QueryParam("bucketSize") @DefaultValue("300") int bucketSize,
                                         @QueryParam("threshold") @DefaultValue("3.0") double threshold,
                                         @QueryParam("baselineWindow") @DefaultValue("8") int baselineWindow,
                                         @QueryParam("metric") @DefaultValue("count") String metric,
                                         @QueryParam("method") @DefaultValue("ratio") String method) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        // Validate signalType
        SignalType parsedSignalType;
        try {
            parsedSignalType = SignalType.valueOf(signalType);
        } catch (IllegalArgumentException e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid signal type: " + signalType))
                    .build();
        }

        // Validate metric and method
        if (!DetectAnomaliesUseCase.VALID_METRICS.contains(metric)) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid metric: " + metric + ". Valid: count, p95, max, avg"))
                    .build();
        }
        if (!detectAnomaliesUseCase.getValidMethods().contains(method)) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid method: " + method + ". Valid: ratio, zscore"))
                    .build();
        }

        // Clamp parameters
        bucketSize = Math.clamp(bucketSize, 60, 3600);
        threshold = Math.clamp(threshold, 1.5, 20.0);
        baselineWindow = Math.clamp(baselineWindow, 2, 50);

        AnomalyDetectionResponse response = detectAnomaliesUseCase.detect(
                analysis, parsedSignalType, bucketSize, threshold, baselineWindow, metric, method);
        return Response.ok(response).build();
    }

    @GET
    @Path("/{id}/anomaly-detection/signal-types")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getAvailableSignalTypes(@PathParam("id") String id) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        return Response.ok(detectAnomaliesUseCase.getAvailableSignalTypes(analysis)).build();
    }

    @GET
    @Path("/{id}/system-health")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getSystemHealth(@PathParam("id") String id,
                                     @QueryParam("bucketSize") @DefaultValue("300") int bucketSize,
                                     @QueryParam("metric") @DefaultValue("count") String metric) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        if (!DetectAnomaliesUseCase.VALID_METRICS.contains(metric)) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid metric: " + metric)).build();
        }
        bucketSize = Math.clamp(bucketSize, 60, 3600);

        return Response.ok(getSystemHealthUseCase.execute(analysis, bucketSize, metric)).build();
    }

    @GET
    @Path("/{id}/duplicate-requests")
    @Produces(MediaType.APPLICATION_JSON)
    public Response getDuplicateRequests(@PathParam("id") String id,
                                          @QueryParam("matchBy") @DefaultValue("endpoint+payload") String matchBy,
                                          @QueryParam("timeWindowSeconds") @DefaultValue("0") int timeWindowSeconds,
                                          @QueryParam("minOccurrences") @DefaultValue("2") int minOccurrences) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        if (!DetectDuplicateRequestsUseCase.VALID_MATCH_BY.contains(matchBy)) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid matchBy: " + matchBy + ". Valid: endpoint+payload, endpoint-only"))
                    .build();
        }
        timeWindowSeconds = Math.clamp(timeWindowSeconds, 0, 86400);
        minOccurrences = Math.clamp(minOccurrences, 2, 100);

        DuplicateDetectionResponse response = detectDuplicateRequestsUseCase.detect(
                analysis.getApiCalls(), matchBy, timeWindowSeconds, minOccurrences);
        return Response.ok(response).build();
    }

    @GET
    @Path("/list")
    @Produces(MediaType.APPLICATION_JSON)
    public Response listAnalyses() {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        var summaries = analyzeLogFileUseCase.listAll().stream()
                .map(a -> AnalysisSummaryMapper.toSummaryMap(a, canSeeUploader()))
                .toList();
        return Response.ok(summaries).build();
    }

    // ── Stats Comparison ─────────────────────────────────────────────────────

    @RequiresPermission(value = Permission.LOGS_VIEW, allOf = Permission.LOGS_COMPARE)
    @POST
    @Path("/compare-stats")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces("text/html")
    public Response compareStats(Map<String, Object> body) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        try {
            String labelA = (String) body.getOrDefault("labelA", "A");
            String labelB = (String) body.getOrDefault("labelB", "B");
            List<EndpointStats> statsA = OBJECT_MAPPER.convertValue(body.get("endpointsA"), new TypeReference<>() {});
            List<EndpointStats> statsB = OBJECT_MAPPER.convertValue(body.get("endpointsB"), new TypeReference<>() {});
            String html = generateReportUseCase.generateComparison(labelA, labelB, statsA, statsB);
            return Response.ok(html, "text/html")
                    .header("Content-Disposition", ContentDispositionHelper.buildAttachmentHeader("stats-comparison.html"))
                    .build();
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid comparison data: " + e.getMessage())).build();
        }
    }

    // ── Report Download ──────────────────────────────────────────────────────

    @GET
    @Path("/{id}/report/{type}")
    @Produces("text/html")
    public Response downloadReport(@PathParam("id") String id,
                                   @PathParam("type") String type) {
        if (!runtimeSettings.isLogAnalyzerEnabled()) return featureDisabled();
        LogAnalysis analysis = analyzeLogFileUseCase.get(id);
        if (analysis == null) return analysisNotFound();

        var html = generateReportUseCase.generateReport(analysis, type);
        if (html.isEmpty()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "Invalid report type. Use 'compact' or 'complete'.")).build();
        }

        String filename = generateReportUseCase.buildReportFilename(analysis, type);
        return Response.ok(html.get(), "text/html")
                .header("Content-Disposition", ContentDispositionHelper.buildAttachmentHeader(filename))
                .build();
    }

    // ---- Helpers ----

    /** Whether the request asks for the web-client screen events instead of the API calls. */
    private static boolean screens(String source) {
        return "screens".equalsIgnoreCase(source);
    }

    /** Anything but an absent source, "api" or "screens": a typo must not quietly answer with API data. */
    private static boolean unknownSource(String source) {
        return source != null && !source.isBlank() && !screens(source) && !"api".equalsIgnoreCase(source);
    }

    private static Response badSource() {
        return Response.status(Response.Status.BAD_REQUEST)
                .entity(Map.of("error", "source must be 'api' or 'screens'.")).build();
    }

    private Response featureDisabled() {
        return Response.status(Response.Status.FORBIDDEN)
                .entity(Map.of("error", "Log analyzer is disabled.")).build();
    }

    private Response analysisNotFound() {
        return Response.status(Response.Status.NOT_FOUND)
                .entity(Map.of("error", "Analysis not found.")).build();
    }

}
