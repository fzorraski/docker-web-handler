import fetchWithAuth, { apiErrorMessage } from './fetchWithAuth'

const API = '/api/logs/analyzer'

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(apiErrorMessage(body, res.statusText))
  }
  return res.json()
}

// ---- Types ----

export interface CustomField {
  name: string
  regex: string
  countOnly: boolean
}

export interface CustomFieldMatch {
  lineNumber: number
  timestamp: string | null
  thread: string | null
  sourceFile: string
  fullMessage: string
  groups: Record<string, string>
  fullMessageTruncated: boolean
  fullMessageSize: number
}

export interface CustomFieldSummary {
  fieldName: string
  matchCount: number
  countOnly: boolean
}

export interface LogPreset {
  name: string
  logLineRegex: string
  timestampFormat: string
  apiCallRegex: string
  jobStartRegex: string | null
  jobEndRegex: string | null
  failureRegex: string | null
  sensitiveFieldNames: string[]
  customFields: CustomField[]
  criticalIssueExclusions: string[]
  upstreamDurationField: string | null
}

export interface AnalyzerStatus {
  enabled: boolean
  presets: LogPreset[]
  defaultPreset: string
  containerTail: number
  maxFiles: number
  currentFiles: number
}

export interface AnalysisSummary {
  id: string
  label: string | null
  sourceFiles: { filename: string; size: number }[]
  totalLineCount: number
  uploadedAt: string
  /** omitted entirely for callers without AUDIT_VIEW, not just null */
  uploadedBy?: string | null
  timeRangeStart: string
  timeRangeEnd: string
  threadCount: number
  endpointCount: number
  apiCallCount: number
  orphanRequestCount: number
  orphanJobCount: number
  errorCount: number
  levelCounts: Record<string, number>
  jobExecutionCount: number
  screenMetricCount: number
  screenMetricErrorCount: number
  /** the log had more events than the limit (admin setting logAnalyzerScreenMetricsMaxEvents) */
  screenMetricsTruncated: boolean
  repeatedFailureCount: number
  /** requests answered with HTTP 500 (UT005023) */
  httpErrorCount: number
  httpErrorsTruncated: boolean
  /** transaction contention incidents (optimistic lock, marked rollback, idle in transaction...) */
  contentionEventCount: number
  contentionEventsTruncated: boolean
  criticalIssueCount: number
  criticalIssueSummaries: { category: string; severity: string; count: number }[]
  npeAnalysisCount: number
  npeLocationCount: number
  exceptionAnalysisCount: number
  exceptionTypeCount: number
  customFields: CustomFieldSummary[]
  hasConnectionDelay: boolean
}

export interface ApiCallPair {
  endpoint: string
  correlationId: string | null
  thread: string
  requestTimestamp: string
  responseTimestamp: string
  durationMs: number
  upstreamDurationMs: number
  connectionDelayMs: number
  slowConnection: boolean
  requestPayload: string
  responsePayload: string
  requestLineNumber: number
  responseLineNumber: number
  sourceFile: string
  slow: boolean
  requestPayloadTruncated: boolean
  responsePayloadTruncated: boolean
  requestPayloadSize: number
  responsePayloadSize: number
}

export interface EndpointStats {
  endpoint: string
  callCount: number
  avgDurationMs: number
  minDurationMs: number
  maxDurationMs: number
  p95DurationMs: number
  slowCount: number
  avgConnectionDelayMs: number
  p95ConnectionDelayMs: number
  slowConnectionCount: number
  /** median; -1 or absent when the stats were built without it (older exports) */
  p50DurationMs?: number
}

/** Requests of an endpoint that never logged a response, and how many of them ended in HTTP 500. */
export interface EndpointFailures {
  noResponse: number
  http500: number
}

export interface LogLine {
  lineNumber: number
  /**
   * Index of the line among all the lines of the analysis. Unique, which the line number is not
   * when several files were analyzed: use it as the key, and the line number only to show.
   */
  position: number
  timestamp: string | null
  level: string | null
  logger: string | null
  thread: string | null
  message: string | null
  sourceFile: string
  messageTruncated: boolean
  messageSize: number
  /** Shown only as a neighbour of a line that matched the filters. */
  contextLine?: boolean
}

export interface OrphanRequest {
  endpoint: string
  thread: string
  timestamp: string | null
  payload: string | null
  lineNumber: number
  sourceFile: string
  payloadTruncated: boolean
  payloadSize: number
}

export interface OrphanJob {
  jobName: string
  triggerName: string | null
  thread: string
  timestamp: string | null
  lineNumber: number
  sourceFile: string
}

export interface JobExecution {
  jobName: string
  triggerName: string | null
  thread: string
  startTimestamp: string
  endTimestamp: string
  durationMs: number
  result: string
  startLineNumber: number
  endLineNumber: number
  sourceFile: string
}

export interface JobHealth {
  jobName: string
  executions: number
  failures: number
  failureRatePct: number
  avgDurationMs: number
  maxDurationMs: number
  totalDurationMs: number
  /** -1 with fewer than two starts */
  medianIntervalMs: number
  /** average duration as a share of the interval; -1 when the interval is unknown */
  occupancyPct: number
  alwaysFailing: boolean
  unfinished: number
}

export interface HttpRequestError {
  url: string
  thread: string
  timestamp: string | null
  exceptionType: string | null
  rootCauseType: string | null
  rootCause: string | null
  lineNumber: number
  sourceFile: string
  /** line of the orphan request this error ended, when one was found */
  requestLineNumber: number | null
  requestEndpoint: string | null
}

export interface HttpErrorUrlSummary {
  url: string
  count: number
  firstSeen: string | null
  lastSeen: string | null
  withRequest: number
  causes: { type: string; count: number }[]
}

export interface HttpErrorSummary {
  total: number
  truncated: boolean
  urls: HttpErrorUrlSummary[]
  filters: { urls: string[]; causes: string[] }
}

export type ContentionType = 'OPTIMISTIC_LOCK' | 'MARKED_ROLLBACK' | 'IDLE_IN_TRANSACTION' | 'DEADLOCK' | 'LOCK_TIMEOUT'

export interface ContentionEvent {
  type: ContentionType
  components: string[]
  thread: string | null
  timestamp: string | null
  lineNumber: number
  sourceFile: string
  message: string
  /** table of the statement that failed, when the log shows its SQL */
  table: string | null
}

export interface ContentionBucket {
  bucketStart: string
  total: number
  counts: Partial<Record<ContentionType, number>>
}

export interface ContentionSummary {
  truncated: boolean
  summary: {
    total: number
    bucketMinutes: number
    byType: { type: ContentionType; count: number; firstSeen: string | null; lastSeen: string | null }[]
    byComponent: { component: string; type: ContentionType; count: number }[]
    byTable: { table: string; count: number }[]
    timeline: ContentionBucket[]
    peak: ContentionBucket | null
  }
  filters: { types: ContentionType[]; components: string[]; tables: string[] }
}

export interface ScreenMetricPage {
  offset: number
  limit: number
  /** -1 when the fetch did not report it */
  rows: number
  ms: number
}

export interface ScreenMetricGrid {
  grid: string | null
  search: string | null
  filters: number
  total: number
  countMs: number
  errors: number
  pages: ScreenMetricPage[]
}

/** One web-client event (screen opened, search run), logged as a single line. */
export interface ScreenMetric {
  action: string
  screen: string
  user: string | null
  client: string | null
  durationMs: number
  status: string | null
  openSource: string | null
  firstOpen: boolean | null
  /** -1 when the event has no "open" section */
  openMs: number
  grids: ScreenMetricGrid[]
  thread: string | null
  timestamp: string | null
  lineNumber: number
  sourceFile: string
}

/** Averages are -1 when there was no sample. */
export interface ScreenStat {
  screen: string
  count: number
  errorCount: number
  avgMs: number
  p95Ms: number
  maxMs: number
  avgOpenMs: number
  avgDataMs: number
  firstOpenCount: number
  avgFirstOpenMs: number
  avgReopenMs: number
}

export interface GridStat {
  grid: string
  screen: string
  searchTypes: string[]
  count: number
  errorCount: number
  avgCountMs: number
  avgFetchMs: number
  avgTotalMs: number
  p95TotalMs: number
  maxTotalMs: number
  maxTotalRows: number
}

export interface RepeatedFailure {
  entityId: string
  reason: string | null
  occurrences: number
  firstSeen: string
  lastSeen: string
  details: { timestamp: string; lineNumber: number; message: string; sourceFile: string; messageTruncated: boolean; messageSize: number }[]
}

export interface NpeOccurrence {
  originClass: string
  method: string
  sourceFile: string
  sourceLine: number
  message: string | null
  timestamp: string | null
  logLineNumber: number
  logSourceFile: string
  stackTrace: string[]
  messageTruncated: boolean
  messageSize: number
}

export interface NpeLocationSummary {
  origin: string
  originClass: string
  method: string
  sourceFile: string
  sourceLine: number
  count: number
  firstSeen: string | null
  lastSeen: string | null
  occurrences: NpeOccurrence[]
}

export interface ExceptionOccurrence {
  exceptionType: string
  originClass: string
  method: string
  sourceFile: string
  sourceLine: number
  message: string | null
  timestamp: string | null
  logLineNumber: number
  logSourceFile: string
  stackTrace: string[]
  messageTruncated: boolean
  messageSize: number
}

export interface ExceptionLocationSummary {
  exceptionType: string
  origin: string
  originClass: string
  method: string
  sourceFile: string
  sourceLine: number
  count: number
  firstSeen: string | null
  lastSeen: string | null
  occurrences: ExceptionOccurrence[]
}

export interface CriticalIssue {
  category: string
  severity: string
  pattern: string
  lineNumber: number
  timestamp: string | null
  message: string
  sourceFile: string
  messageTruncated: boolean
  messageSize: number
}

export interface CriticalBurst {
  category: string
  severity: string
  burstStart: string | null
  burstEnd: string | null
  issueCount: number
  issues: CriticalIssue[]
}

export interface CriticalIssueSummary {
  category: string
  severity: string
  count: number
  firstSeen: string | null
  lastSeen: string | null
  issues: CriticalIssue[]
  bursts: CriticalBurst[]
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  size: number
}

export interface ThreadInfo {
  thread: string
  lineCount: number
}

export interface EndpointBucket {
  endpoint: string
  count: number
  avgDurationMs: number
  p95DurationMs: number
}

export interface TimeBucket {
  timestamp: string
  requestCount: number
  avgDurationMs: number
  p95DurationMs: number
  maxDurationMs: number
  concurrentPeak: number
  avgConnectionDelayMs: number
  endpoints: EndpointBucket[]
}

export interface EndpointImpact {
  endpoint: string
  callCount: number
  avgDurationMs: number
  totalDurationMs: number
  p95DurationMs: number
  slowCount: number
}

export interface PerformanceInsightsResponse {
  timeBuckets: TimeBucket[]
  topEndpointsByImpact: EndpointImpact[]
  bucketWidth: string
  totalBuckets: number
}

export interface BucketStats {
  bucketLabel: string
  bucketEpoch: number
  count: number
  sum: number
  min: number
  max: number
  p95: number
  status: string
  baseline: number
  ratio: number
}

export interface AnomalyResult {
  signalType: string
  bucketLabel: string
  observedValue: number
  baselineValue: number
  ratio: number
  count: number
  maxInBucket: number
}

export interface CorrelatedAnomaly {
  windowStart: string
  windowEnd: string
  signalTypes: string[]
  score: number
  severity: string
  causalChain: string[]
  anomalies: AnomalyResult[]
}

export interface AnomalyDetectionResponse {
  signalType: string
  metric: string
  method: string
  bucketSize: number
  threshold: number
  totalBuckets: number
  anomalyBuckets: number
  peakValue: number
  peakBucketLabel: string
  p95Value: number
  buckets: BucketStats[]
  anomalies: AnomalyResult[]
  correlations: CorrelatedAnomaly[]
}

// ---- Duplicate Request Detection ----

export interface DuplicateCall {
  correlationId: string | null
  thread: string
  requestTimestamp: string
  durationMs: number
  requestLineNumber: number
  responseLineNumber: number
  sourceFile: string
  slow: boolean
}

export interface DuplicateGroup {
  endpoint: string
  payloadPreview: string
  occurrenceCount: number
  firstOccurrence: string
  lastOccurrence: string
  timeSpanMs: number
  avgTimeBetweenMs: number
  calls: DuplicateCall[]
}

export interface DuplicateDetectionResponse {
  matchBy: string
  timeWindowSeconds: number
  minOccurrences: number
  totalGroups: number
  totalDuplicateCalls: number
  mostDuplicatedEndpoint: string
  mostDuplicatedCount: number
  avgTimeBetweenDuplicatesMs: number
  groups: DuplicateGroup[]
}

// ---- API calls ----

export async function getStatus(): Promise<AnalyzerStatus> {
  const res = await fetchWithAuth(`${API}/status`)
  return handleResponse(res)
}

export async function isLogAnalyzerEnabled(): Promise<boolean> {
  try {
    const status = await getStatus()
    return status.enabled
  } catch {
    return false
  }
}

export interface AnalysisOptions {
  apiCalls: boolean
  jobs: boolean
  failures: boolean
  criticalIssues: boolean
  npeAnalysis: boolean
  exceptionAnalysis: boolean
  customFields: boolean
}

export interface UploadOptions {
  preset?: string
  logLineRegex?: string
  apiCallRegex?: string
  timestampFormat?: string
  jobStartRegex?: string
  jobEndRegex?: string
  failureRegex?: string
  sensitiveFieldNames?: string
  criticalIssueExclusions?: string
  upstreamDurationField?: string
  slowThresholdMs?: number
  customFields?: string
  analysisOptions?: AnalysisOptions
}

export async function uploadFiles(
  files: File[],
  options: UploadOptions = {},
): Promise<AnalysisSummary> {
  const form = new FormData()
  files.forEach((f) => form.append('files', f))
  if (options.preset) form.append('preset', options.preset)
  if (options.logLineRegex) form.append('logLineRegex', options.logLineRegex)
  if (options.apiCallRegex) form.append('apiCallRegex', options.apiCallRegex)
  if (options.timestampFormat) form.append('timestampFormat', options.timestampFormat)
  if (options.jobStartRegex) form.append('jobStartRegex', options.jobStartRegex)
  if (options.jobEndRegex) form.append('jobEndRegex', options.jobEndRegex)
  if (options.failureRegex) form.append('failureRegex', options.failureRegex)
  if (options.sensitiveFieldNames) form.append('sensitiveFieldNames', options.sensitiveFieldNames)
  if (options.slowThresholdMs != null) form.append('slowThresholdMs', String(options.slowThresholdMs))
  if (options.customFields) form.append('customFields', options.customFields)
  if (options.analysisOptions) form.append('options', JSON.stringify(options.analysisOptions))

  const res = await fetchWithAuth(`${API}/upload`, { method: 'POST', body: form })
  return handleResponse(res)
}

export async function analyzeContainerLogs(
  containerId: string,
  params: { containerName?: string; preset?: string; slowThresholdMs?: number; lines?: number; direction?: 'head' | 'tail' } = {},
): Promise<AnalysisSummary> {
  const q = new URLSearchParams()
  if (params.containerName) q.set('containerName', params.containerName)
  if (params.preset) q.set('preset', params.preset)
  if (params.slowThresholdMs != null) q.set('slowThresholdMs', String(params.slowThresholdMs))
  if (params.lines != null) q.set('lines', String(params.lines))
  if (params.direction) q.set('direction', params.direction)
  const res = await fetchWithAuth(`${API}/from-container/${encodeURIComponent(containerId)}?${q}`, { method: 'POST' })
  return handleResponse(res)
}

export async function composeAnalyses(
  ids: string[],
  preset?: string,
  slowThresholdMs?: number,
): Promise<AnalysisSummary> {
  const res = await fetchWithAuth(`${API}/compose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, preset, slowThresholdMs }),
  })
  return handleResponse(res)
}

export async function getAnalysis(id: string): Promise<AnalysisSummary> {
  const res = await fetchWithAuth(`${API}/${id}`)
  return handleResponse(res)
}

export async function deleteAnalysis(id: string): Promise<void> {
  const res = await fetchWithAuth(`${API}/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Delete failed')
}

export async function getApiCalls(
  id: string,
  params: { endpoint?: string; thread?: string; minDuration?: number; maxDuration?: number; slowOnly?: boolean; slowConnectionOnly?: boolean; minConnectionDelay?: number; maxConnectionDelay?: number; search?: string; exclude?: string; timeFrom?: string; timeTo?: string; sort?: string; sortDir?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<ApiCallPair>> {
  const q = new URLSearchParams()
  if (params.endpoint) q.set('endpoint', params.endpoint)
  if (params.thread) q.set('thread', params.thread)
  if (params.minDuration != null) q.set('minDuration', String(params.minDuration))
  if (params.maxDuration != null) q.set('maxDuration', String(params.maxDuration))
  if (params.slowOnly) q.set('slowOnly', 'true')
  if (params.slowConnectionOnly) q.set('slowConnectionOnly', 'true')
  if (params.minConnectionDelay != null) q.set('minConnectionDelay', String(params.minConnectionDelay))
  if (params.maxConnectionDelay != null) q.set('maxConnectionDelay', String(params.maxConnectionDelay))
  if (params.search) q.set('search', params.search)
  if (params.exclude) q.set('exclude', params.exclude)
  if (params.timeFrom) q.set('timeFrom', params.timeFrom)
  if (params.timeTo) q.set('timeTo', params.timeTo)
  if (params.sort) q.set('sort', params.sort)
  if (params.sortDir) q.set('sortDir', params.sortDir)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/api-calls?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getApiStats(id: string): Promise<EndpointStats[]> {
  const res = await fetchWithAuth(`${API}/${id}/api-stats`)
  return handleResponse(res)
}

export async function getApiStatsFailures(id: string): Promise<Record<string, EndpointFailures>> {
  const res = await fetchWithAuth(`${API}/${id}/api-stats/failures`)
  return handleResponse(res)
}

/** Filters shared by every raw log request. `level` takes one group or several separated by commas. */
export interface LogLineFilter {
  thread?: string
  level?: string
  search?: string
  exclude?: string
  regex?: boolean
  caseSensitive?: boolean
  timeFrom?: string
  timeTo?: string
  context?: number
  /** Only lines read from this file (analyses composed from several files). */
  sourceFile?: string
  /** Line number range, both ends included. */
  lineFrom?: number
  lineTo?: number
}

function lineFilterParams(filter: LogLineFilter, q = new URLSearchParams()): URLSearchParams {
  if (filter.thread) q.set('thread', filter.thread)
  if (filter.level) q.set('level', filter.level)
  if (filter.search) q.set('search', filter.search)
  if (filter.exclude) q.set('exclude', filter.exclude)
  if (filter.regex) q.set('regex', 'true')
  if (filter.caseSensitive) q.set('caseSensitive', 'true')
  if (filter.timeFrom) q.set('timeFrom', filter.timeFrom)
  if (filter.timeTo) q.set('timeTo', filter.timeTo)
  if (filter.context) q.set('context', String(filter.context))
  if (filter.sourceFile) q.set('sourceFile', filter.sourceFile)
  if (filter.lineFrom) q.set('lineFrom', String(filter.lineFrom))
  if (filter.lineTo) q.set('lineTo', String(filter.lineTo))
  return q
}

export async function getLines(
  id: string,
  params: LogLineFilter & { page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<LogLine>> {
  const q = lineFilterParams(params)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/lines?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function resolveLinePage(
  id: string,
  params: LogLineFilter & {
    /** Line number to look for; `lineFile` tells files apart when numbers repeat. */
    line?: number
    lineFile?: string
    /** Or the exact line, by its position in the analysis. */
    position?: number
    size?: number
    signal?: AbortSignal
  },
): Promise<{ page: number; found: boolean; position?: number; line?: number }> {
  const q = lineFilterParams(params)
  if (params.position != null) q.set('position', String(params.position))
  else q.set('line', String(params.line ?? 0))
  if (params.lineFile) q.set('lineFile', params.lineFile)
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/lines/resolve-page?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export interface LogLineMatches {
  /** Every occurrence, even past the server's list limit. */
  total: number
  truncated: boolean
  /** Line numbers of the occurrences, in order. */
  lines: number[]
  /** Position of each of those lines in the filtered list (page = index / page size). */
  indexes: number[]
  /** Position of each of those lines in the analysis: what identifies the line. */
  positions: number[]
}

/** Occurrences of `find` among the filtered lines; `filter.search` is ignored. */
export async function findLineMatches(
  id: string,
  params: LogLineFilter & { find: string; signal?: AbortSignal },
): Promise<LogLineMatches> {
  const q = lineFilterParams({ ...params, search: undefined }, new URLSearchParams({ find: params.find }))
  const res = await fetchWithAuth(`${API}/${id}/lines/matches?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export interface LogLineRequestSpan {
  found: boolean
  endpoint?: string
  thread?: string
  correlationId?: string | null
  sourceFile?: string | null
  fromLine?: number
  toLine?: number
  durationMs?: number
}

/** The API call whose request and response enclose a line on its thread. */
export async function findLineRequest(id: string, line: number, sourceFile?: string | null): Promise<LogLineRequestSpan> {
  const q = new URLSearchParams({ line: String(line) })
  if (sourceFile) q.set('sourceFile', sourceFile)
  const res = await fetchWithAuth(`${API}/${id}/lines/request?${q}`)
  return handleResponse(res)
}

/** Every filtered line as a text file, not only the ones loaded in the viewer. */
export async function exportLines(id: string, filter: LogLineFilter = {}): Promise<Blob> {
  const res = await fetchWithAuth(`${API}/${id}/lines/export?${lineFilterParams(filter)}`)
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(apiErrorMessage(body, res.statusText))
  }
  return res.blob()
}

export interface LogLineDensity {
  /** Filtered lines the slices cover. */
  total: number
  errors: number[]
  warns: number[]
  /** Line number of the first line of each slice. */
  firstLines: number[]
  /** Position in the analysis of the first line of each slice. */
  firstPositions: number[]
}

/** Errors and warnings along the filtered lines, cut into equal slices. */
export async function getLineDensity(
  id: string,
  params: LogLineFilter & { slices?: number; signal?: AbortSignal } = {},
): Promise<LogLineDensity> {
  const q = lineFilterParams(params)
  if (params.slices != null) q.set('slices', String(params.slices))
  const res = await fetchWithAuth(`${API}/${id}/lines/density?${q}`, { signal: params.signal })
  return handleResponse(res)
}

/** First filtered line logged at or after `time` (ISO local date-time). */
export async function resolveLineAtTime(
  id: string,
  params: LogLineFilter & { time: string; signal?: AbortSignal },
): Promise<{ line: number; found: boolean; position?: number }> {
  const q = lineFilterParams(params, new URLSearchParams({ time: params.time }))
  const res = await fetchWithAuth(`${API}/${id}/lines/at-time?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getLineRange(
  id: string, from: number, to: number,
  params: { level?: string; page?: number; size?: number } = {},
): Promise<PaginatedResponse<LogLine>> {
  const q = new URLSearchParams({ from: String(from), to: String(to) })
  if (params.level) q.set('level', params.level)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/lines/range?${q}`)
  return handleResponse(res)
}

export async function getThreads(id: string): Promise<ThreadInfo[]> {
  const res = await fetchWithAuth(`${API}/${id}/threads`)
  return handleResponse(res)
}

export async function getEndpoints(id: string): Promise<string[]> {
  const res = await fetchWithAuth(`${API}/${id}/endpoints`)
  return handleResponse(res)
}

export async function getScreenMetricFilters(id: string): Promise<{ actions: string[]; screens: string[]; users: string[] }> {
  const res = await fetchWithAuth(`${API}/${id}/screen-metrics/filters`)
  return handleResponse(res)
}

export async function getScreenMetricStats(
  id: string,
  params: { action?: string; user?: string; signal?: AbortSignal } = {},
): Promise<{ screens: ScreenStat[]; grids: GridStat[] }> {
  const q = new URLSearchParams()
  if (params.action) q.set('action', params.action)
  if (params.user) q.set('user', params.user)
  const res = await fetchWithAuth(`${API}/${id}/screen-metrics/stats?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getScreenMetrics(
  id: string,
  params: { action?: string; screen?: string; user?: string; status?: string; timeFrom?: string; timeTo?: string; sort?: string; sortDir?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<ScreenMetric>> {
  const q = new URLSearchParams()
  if (params.action) q.set('action', params.action)
  if (params.screen) q.set('screen', params.screen)
  if (params.user) q.set('user', params.user)
  if (params.status) q.set('status', params.status)
  if (params.timeFrom) q.set('timeFrom', params.timeFrom)
  if (params.timeTo) q.set('timeTo', params.timeTo)
  if (params.sort) q.set('sort', params.sort)
  if (params.sortDir) q.set('sortDir', params.sortDir)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/screen-metrics?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getJobFilters(id: string): Promise<{ jobNames: string[]; threads: string[] }> {
  const res = await fetchWithAuth(`${API}/${id}/jobs/filters`)
  return handleResponse(res)
}

export async function getJobs(
  id: string,
  params: { jobName?: string; thread?: string; status?: string; sort?: string; sortDir?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<JobExecution>> {
  const q = new URLSearchParams()
  if (params.jobName) q.set('jobName', params.jobName)
  if (params.thread) q.set('thread', params.thread)
  if (params.status) q.set('status', params.status)
  if (params.sort) q.set('sort', params.sort)
  if (params.sortDir) q.set('sortDir', params.sortDir)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/jobs?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getJobHealth(id: string): Promise<JobHealth[]> {
  const res = await fetchWithAuth(`${API}/${id}/jobs/health`)
  return handleResponse(res)
}

export async function getHttpErrorSummary(id: string): Promise<HttpErrorSummary> {
  const res = await fetchWithAuth(`${API}/${id}/http-errors/summary`)
  return handleResponse(res)
}

export async function getHttpErrors(
  id: string,
  params: { url?: string; cause?: string; thread?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<HttpRequestError>> {
  const q = new URLSearchParams()
  if (params.url) q.set('url', params.url)
  if (params.cause) q.set('cause', params.cause)
  if (params.thread) q.set('thread', params.thread)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/http-errors?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getContentionSummary(id: string, bucketMinutes?: number): Promise<ContentionSummary> {
  const q = new URLSearchParams()
  if (bucketMinutes != null) q.set('bucketMinutes', String(bucketMinutes))
  const res = await fetchWithAuth(`${API}/${id}/transaction-contention/summary?${q}`)
  return handleResponse(res)
}

export async function getContentionEvents(
  id: string,
  params: { type?: string; component?: string; table?: string; thread?: string; timeFrom?: string; timeTo?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<ContentionEvent>> {
  const q = new URLSearchParams()
  if (params.type) q.set('type', params.type)
  if (params.component) q.set('component', params.component)
  if (params.table) q.set('table', params.table)
  if (params.thread) q.set('thread', params.thread)
  if (params.timeFrom) q.set('timeFrom', params.timeFrom)
  if (params.timeTo) q.set('timeTo', params.timeTo)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/transaction-contention?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getFailures(
  id: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<RepeatedFailure>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/failures?${q}`)
  return handleResponse(res)
}

export async function getOrphanRequests(
  id: string,
  params: { endpoint?: string; thread?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<OrphanRequest>> {
  const q = new URLSearchParams()
  if (params.endpoint) q.set('endpoint', params.endpoint)
  if (params.thread) q.set('thread', params.thread)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/orphan-requests?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function getOrphanJobs(
  id: string,
  params: { jobName?: string; thread?: string; page?: number; size?: number; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<OrphanJob>> {
  const q = new URLSearchParams()
  if (params.jobName) q.set('jobName', params.jobName)
  if (params.thread) q.set('thread', params.thread)
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/orphan-jobs?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export async function listAnalyses(): Promise<AnalysisSummary[]> {
  const res = await fetchWithAuth(`${API}/list`)
  return handleResponse(res)
}

/** What Performance Insights plots: paired API calls, or web-client screen events (endpoint = screen). */
export type InsightsSource = 'api' | 'screens'

export async function getPerformanceInsights(id: string, endpoint?: string, source: InsightsSource = 'api'): Promise<PerformanceInsightsResponse> {
  const q = new URLSearchParams()
  if (endpoint) q.set('endpoint', endpoint)
  if (source !== 'api') q.set('source', source)
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/performance-insights${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getCriticalIssues(id: string): Promise<CriticalIssueSummary[]> {
  const res = await fetchWithAuth(`${API}/${id}/critical-issues`)
  return handleResponse(res)
}

export interface BurstCategorySummary {
  category: string
  severity: string
  burstCount: number
  totalBurstIssues: number
  firstStart: string
  lastEnd: string
}

export interface BurstMeta {
  burstStart: string
  burstEnd: string
  issueCount: number
}

export async function getCriticalBursts(id: string, threshold?: number, windowMinutes?: number): Promise<BurstCategorySummary[]> {
  const q = new URLSearchParams()
  if (threshold != null) q.set('threshold', String(threshold))
  if (windowMinutes != null) q.set('window', String(windowMinutes))
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/critical-issues/bursts${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getCriticalBurstsByCategory(
  id: string, category: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<BurstMeta>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/critical-issues/bursts/${encodeURIComponent(category)}${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getCriticalBurstIssues(
  id: string, category: string, burstIndex: number,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<CriticalIssue>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/critical-issues/bursts/${encodeURIComponent(category)}/${burstIndex}${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getNpeAnalysis(
  id: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<NpeLocationSummary>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/npe-analysis?${q}`)
  return handleResponse(res)
}

export async function getNpeOccurrences(
  id: string, origin: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<NpeOccurrence>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/npe-analysis/${encodeURIComponent(origin)}/occurrences?${q}`)
  return handleResponse(res)
}

export async function getExceptionAnalysis(
  id: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<ExceptionLocationSummary>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/exception-analysis?${q}`)
  return handleResponse(res)
}

export async function getExceptionOccurrences(
  id: string, origin: string,
  params: { page?: number; size?: number } = {},
): Promise<PaginatedResponse<ExceptionOccurrence>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  const res = await fetchWithAuth(`${API}/${id}/exception-analysis/${encodeURIComponent(origin)}/occurrences?${q}`)
  return handleResponse(res)
}

export async function getCustomFieldResults(
  id: string,
  fieldName: string,
  params: { page?: number; size?: number; search?: string; thread?: string; sort?: string; sortDir?: string; signal?: AbortSignal } = {},
): Promise<PaginatedResponse<CustomFieldMatch>> {
  const q = new URLSearchParams()
  if (params.page != null) q.set('page', String(params.page))
  if (params.size != null) q.set('size', String(params.size))
  if (params.search) q.set('search', params.search)
  if (params.thread) q.set('thread', params.thread)
  if (params.sort) q.set('sort', params.sort)
  if (params.sortDir) q.set('sortDir', params.sortDir)
  const res = await fetchWithAuth(`${API}/${id}/custom-fields/${encodeURIComponent(fieldName)}?${q}`, { signal: params.signal })
  return handleResponse(res)
}

export function getReportUrl(id: string, type: 'compact' | 'complete'): string {
  return `${API}/${id}/report/${type}`
}

/** `source` "screens" exports the screen metrics in the same shape: each endpoint is then a screen. */
export function getStatsExportUrl(id: string, source: InsightsSource = 'api'): string {
  // encoded: the id can come from the address bar, and must stay one path segment
  return `${API}/${encodeURIComponent(id)}/api-stats/export${source === 'screens' ? '?source=screens' : ''}`
}

export interface StatsExport {
  version: number
  label: string
  exportedAt: string
  timeRangeStart: string | null
  timeRangeEnd: string | null
  endpoints: EndpointStats[]
}

/** API traffic of one analysis folded onto the clock. Mirrors the backend's TimeProfile record. */
export interface TimeProfile {
  version: number
  bucketMinutes: number
  from: string | null
  to: string | null
  /** dates that contributed calls; more than one means the buckets add several days together */
  days: { date: string; calls: number }[]
  /** non-empty buckets only, ascending */
  buckets: TimeProfileBucket[]
  callsWithoutTimestamp: number
  /** rarely called endpoints grouped into the "(other endpoints)" slice; 0 when none were */
  foldedEndpoints?: number
  /** set in the browser only: the buckets are an average over this many days (see averagePerDay) */
  averagedDays?: number
}

export interface TimeProfileBucket {
  minuteOfDay: number
  calls: number
  totalDurationMs: number
  p50DurationMs: number
  p95DurationMs: number
  maxDurationMs: number
  slowCalls: number
  endpoints: { endpoint: string; calls: number; totalDurationMs: number; slowCalls: number }[]
}

/** ISO local date-times; `from` is inclusive and `to` exclusive. */
export interface TimeWindow {
  from?: string
  to?: string
}

/** `source` "screens" profiles the screen metrics instead of the API calls: each endpoint is then a screen. */
export async function getTimeProfile(
  id: string, bucketMinutes: number, window?: TimeWindow, source: InsightsSource = 'api',
): Promise<TimeProfile> {
  const q = new URLSearchParams({ bucketMinutes: String(bucketMinutes) })
  if (source === 'screens') q.set('source', source)
  if (window?.from) q.set('from', window.from)
  if (window?.to) q.set('to', window.to)
  const res = await fetchWithAuth(`${API}/${encodeURIComponent(id)}/time-profile?${q}`)
  return handleResponse(res)
}

export async function compareStats(
  labelA: string, labelB: string, endpointsA: EndpointStats[], endpointsB: EndpointStats[],
): Promise<Blob> {
  const res = await fetchWithAuth(`${API}/compare-stats`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ labelA, labelB, endpointsA, endpointsB }),
  })
  if (!res.ok) throw new Error('Comparison failed')
  return res.blob()
}

export async function getAnomalyDetection(
  id: string,
  params: { signalType?: string; bucketSize?: number; threshold?: number; baselineWindow?: number; metric?: string; method?: string } = {},
): Promise<AnomalyDetectionResponse> {
  const q = new URLSearchParams()
  if (params.signalType) q.set('signalType', params.signalType)
  if (params.bucketSize != null) q.set('bucketSize', String(params.bucketSize))
  if (params.threshold != null) q.set('threshold', String(params.threshold))
  if (params.baselineWindow != null) q.set('baselineWindow', String(params.baselineWindow))
  if (params.metric) q.set('metric', params.metric)
  if (params.method) q.set('method', params.method)
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/anomaly-detection${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getAnomalySignalTypes(id: string): Promise<string[]> {
  const res = await fetchWithAuth(`${API}/${id}/anomaly-detection/signal-types`)
  return handleResponse(res)
}

export interface SystemHealthResponse {
  bucketSize: number
  metric: string
  signalTypes: string[]
  durationSignals: string[]
  buckets: { time: string; epoch: number; values: Record<string, number> }[]
}

export async function getSystemHealth(
  id: string,
  params: { bucketSize?: number; metric?: string } = {},
): Promise<SystemHealthResponse> {
  const q = new URLSearchParams()
  if (params.bucketSize != null) q.set('bucketSize', String(params.bucketSize))
  if (params.metric) q.set('metric', params.metric)
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/system-health${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function getDuplicateRequests(
  id: string,
  params: { matchBy?: string; timeWindowSeconds?: number; minOccurrences?: number } = {},
): Promise<DuplicateDetectionResponse> {
  const q = new URLSearchParams()
  if (params.matchBy) q.set('matchBy', params.matchBy)
  if (params.timeWindowSeconds != null) q.set('timeWindowSeconds', String(params.timeWindowSeconds))
  if (params.minOccurrences != null) q.set('minOccurrences', String(params.minOccurrences))
  const qs = q.toString()
  const res = await fetchWithAuth(`${API}/${id}/duplicate-requests${qs ? '?' + qs : ''}`)
  return handleResponse(res)
}

export async function downloadApiCallPayload(
  id: string, line: number, type: 'request' | 'response',
): Promise<Blob> {
  const res = await fetchWithAuth(`${API}/${id}/api-calls/payload?line=${line}&type=${type}`)
  if (!res.ok) throw new Error('Download failed')
  return res.blob()
}

export async function downloadOrphanPayload(id: string, line: number): Promise<Blob> {
  const res = await fetchWithAuth(`${API}/${id}/orphan-requests/payload?line=${line}`)
  if (!res.ok) throw new Error('Download failed')
  return res.blob()
}

export async function downloadLineContent(id: string, line: number, position?: number): Promise<Blob> {
  // the position names one line; the number alone is ambiguous when several files were analyzed
  const q = new URLSearchParams({ line: String(line) })
  if (position != null && position >= 0) q.set('position', String(position))
  const res = await fetchWithAuth(`${API}/${id}/lines/content?${q}`)
  if (!res.ok) throw new Error('Download failed')
  return res.blob()
}
