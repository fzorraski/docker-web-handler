import fetchWithAuth, { apiErrorMessage, handleJsonResponse } from './fetchWithAuth'
import { xhrUpload } from './xhrUpload'

export interface ContainerEvent {
  type: 'INFO' | 'PROGRESS' | 'SUCCESS' | 'ERROR'
  step: string
  message: string
  progress?: number
  detail?: string
}

function streamSse(
  url: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  const es = new EventSource(url)

  es.onmessage = (e) => {
    try {
      const event: ContainerEvent = JSON.parse(e.data)
      onEvent(event)

      if (event.type === 'SUCCESS') {
        es.close()
        onDone(event)
      } else if (event.type === 'ERROR') {
        es.close()
        onError(event.message)
      }
    } catch {
      // ignore parse errors
    }
  }

  es.onerror = () => {
    es.close()
    onError('Connection lost')
  }

  return () => es.close()
}

export async function prepareRunContainer(body: {
  repository: string
  tag: string
  containerName: string
  envVars: string[]
  expiresAt?: string | null
  memoryMb?: number | null
  databaseName?: string | null
  /** Repository whose server holds the database, when it is not `repository`'s own. */
  databaseRepository?: string | null
  deleteDatabaseOnExpiration?: boolean
  dumpId?: string | null
  snapshotId?: string | null
  createDatabase?: boolean
  selectedOptionalScripts?: string[]
  operationsPassword?: string | null
  migrationMode?: string | null
  migrationSql?: string | null
  migrationSourceVersion?: string | null
  migrationTargetVersion?: string | null
  webhookNotify?: boolean
  tenantId?: string
  noTenant?: boolean
  sharedWithTenants?: string[]
}): Promise<string> {
  const res = await fetchWithAuth('/api/containers/sse/run/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamRunContainer(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/run/${ticket}`, onEvent, onDone, onError)
}

export async function cancelRunContainer(ticket: string): Promise<boolean> {
  const res = await fetchWithAuth(`/api/containers/sse/run/cancel/${ticket}`, { method: 'POST' })
  if (!res.ok) return false
  const data = await res.json()
  return data.cancelled
}

export async function prepareRunMigration(body: {
  repository: string
  targetDatabase: string
  password: string
  migrationMode: string
  migrationSql?: string | null
  migrationSourceVersion?: string | null
  migrationTargetVersion?: string | null
}): Promise<string> {
  const res = await fetchWithAuth('/api/containers/sse/migration/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamRunMigration(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/migration/${ticket}`, onEvent, onDone, onError)
}

export async function cancelRunMigration(ticket: string): Promise<boolean> {
  const res = await fetchWithAuth(`/api/containers/sse/migration/cancel/${ticket}`, { method: 'POST' })
  if (!res.ok) return false
  const data = await res.json()
  return data.cancelled
}

export async function prepareUpgradeContainer(body: {
  containerId: string
  newTag?: string | null
  password: string
  migrationMode?: string | null
  migrationSql?: string | null
  migrationSourceVersion?: string | null
  migrationTargetVersion?: string | null
}): Promise<string> {
  const res = await fetchWithAuth('/api/containers/sse/upgrade/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamUpgradeContainer(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/upgrade/${ticket}`, onEvent, onDone, onError)
}

export async function cancelUpgradeContainer(ticket: string): Promise<boolean> {
  const res = await fetchWithAuth(`/api/containers/sse/upgrade/cancel/${ticket}`, { method: 'POST' })
  if (!res.ok) return false
  const data = await res.json()
  return data.cancelled
}

export async function preparePruneImages(body: {
  password: string
  minDays: number
}): Promise<string> {
  const res = await fetchWithAuth('/api/images/sse/prune/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamPruneImages(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/images/sse/prune/${ticket}`, onEvent, onDone, onError)
}

export function streamRemoveImage(
  imageId: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/images/sse/remove/${encodeURIComponent(imageId)}`, onEvent, onDone, onError)
}

export function streamContainerLogs(
  containerId: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/logs/${encodeURIComponent(containerId)}`, onEvent, onDone, onError)
}

export interface ContainerStats {
  cpuPercent: number
  memoryUsage: number
  memoryLimit: number
  memoryPercent: number
  networkRxBytes: number
  networkTxBytes: number
  networkRxRate: number
  networkTxRate: number
  blockReadBytes: number
  blockWriteBytes: number
  pids: number
  timestamp: string
}

export function streamContainerStats(
  containerId: string,
  onStats: (stats: ContainerStats) => void,
  onError: (message: string) => void,
): () => void {
  const es = new EventSource(`/api/containers/sse/stats/${encodeURIComponent(containerId)}`)
  es.onmessage = (e) => {
    try { onStats(JSON.parse(e.data)) } catch { /* ignore parse errors */ }
  }
  es.onerror = () => { es.close(); onError('Connection lost') }
  return () => es.close()
}

interface ContainerUpdateListener {
  onRefresh: () => void
  onLocking?: (ids: string[]) => void
  onUnlocking?: (ids: string[]) => void
}

// One connection per tab however many components listen (the containers page and the
// navbar's favorites panel can be open together): browsers allow only a handful of
// connections per origin over HTTP/1.1, and a long-lived stream holds one of them.
const containerUpdateListeners = new Set<ContainerUpdateListener>()
let containerUpdatesSource: EventSource | null = null
// The server sends the current locks once, when a connection registers. A listener
// that joins later never sees that, so the locks are kept here and replayed to it.
const containerLockedIds = new Set<string>()
let containerUpdatesRetry: ReturnType<typeof setTimeout> | undefined
let containerUpdatesRetryMs = 2000

function parseIds(e: Event): string[] | null {
  try {
    const ids: unknown = JSON.parse((e as MessageEvent).data)
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : null
  } catch {
    return null
  }
}

/** Calls every listener; one that throws must not keep the event from the others. */
function eachContainerUpdateListener(call: (listener: ContainerUpdateListener) => void) {
  for (const listener of [...containerUpdateListeners]) {
    try { call(listener) } catch { /* that listener's problem */ }
  }
}

function openContainerUpdates(afterFailure: boolean) {
  const es = new EventSource('/api/containers/sse/updates')
  containerUpdatesSource = es
  es.addEventListener('open', () => {
    containerUpdatesRetryMs = 2000
    // every (re)connection starts with the server's own list of current locks, so
    // the ones remembered from before a drop are let go first
    releaseContainerLocks()
    // whatever happened while there was no connection was missed
    if (afterFailure) eachContainerUpdateListener((l) => l.onRefresh())
  })
  es.addEventListener('refresh', () => eachContainerUpdateListener((l) => l.onRefresh()))
  es.addEventListener('locking', (e) => {
    const ids = parseIds(e)
    if (!ids) return
    ids.forEach((id) => containerLockedIds.add(id))
    eachContainerUpdateListener((l) => l.onLocking?.(ids))
  })
  es.addEventListener('unlocking', (e) => {
    const ids = parseIds(e)
    if (!ids) return
    ids.forEach((id) => containerLockedIds.delete(id))
    eachContainerUpdateListener((l) => l.onUnlocking?.(ids))
  })
  es.onerror = () => {
    // A dropped stream reconnects by itself. One the server refused (a 502 while the
    // backend restarts, for example) is closed for good and has to be opened again.
    if (es.readyState !== EventSource.CLOSED || containerUpdatesSource !== es) return
    containerUpdatesSource = null
    releaseContainerLocks()
    if (containerUpdateListeners.size === 0) return
    containerUpdatesRetry = setTimeout(() => {
      containerUpdatesRetry = undefined
      if (containerUpdateListeners.size > 0 && !containerUpdatesSource) openContainerUpdates(true)
    }, containerUpdatesRetryMs)
    containerUpdatesRetryMs = Math.min(containerUpdatesRetryMs * 2, 30000)
  }
}

/** Without a connection no unlock can arrive, so nothing may stay locked on screen. */
function releaseContainerLocks() {
  if (containerLockedIds.size === 0) return
  const ids = [...containerLockedIds]
  containerLockedIds.clear()
  eachContainerUpdateListener((l) => l.onUnlocking?.(ids))
}

export function subscribeContainerUpdates(
  onRefresh: () => void,
  onLocking?: (ids: string[]) => void,
  onUnlocking?: (ids: string[]) => void,
): () => void {
  const listener: ContainerUpdateListener = { onRefresh, onLocking, onUnlocking }
  containerUpdateListeners.add(listener)
  if (containerLockedIds.size > 0) onLocking?.([...containerLockedIds])
  if (!containerUpdatesSource && containerUpdatesRetry === undefined) openContainerUpdates(false)
  return () => {
    containerUpdateListeners.delete(listener)
    if (containerUpdateListeners.size > 0) return
    clearTimeout(containerUpdatesRetry)
    containerUpdatesRetry = undefined
    containerUpdatesRetryMs = 2000
    containerUpdatesSource?.close()
    containerUpdatesSource = null
    containerLockedIds.clear()
  }
}

export function streamRemoveContainer(
  containerId: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/remove/${encodeURIComponent(containerId)}`, onEvent, onDone, onError)
}

export async function prepareRemoveContainer(body: {
  containerId: string
  deleteDatabase: boolean
  repository?: string | null
  databaseName?: string | null
  operationsPassword?: string | null
}): Promise<string> {
  const res = await fetchWithAuth('/api/containers/sse/remove/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamRemoveContainerWithTicket(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/containers/sse/remove/ticket/${encodeURIComponent(ticket)}`, onEvent, onDone, onError)
}

export async function prepareRestoreDump(body: {
  dumpId?: string
  snapshotId?: string
  repository: string
  targetDatabase: string
  createDatabase: boolean
  password: string
  selectedOptionalScripts?: string[]
  migrationMode?: string | null
  migrationSql?: string | null
  migrationSourceVersion?: string | null
  migrationTargetVersion?: string | null
  webhookNotify?: boolean
}): Promise<string> {
  const res = await fetchWithAuth('/api/database/dumps/sse/restore/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamRestoreDump(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/database/dumps/sse/restore/${ticket}`, onEvent, onDone, onError)
}

export async function prepareSnapshot(body: {
  repository: string
  sourceDatabaseName: string
  format: string
  label?: string
  description?: string
  expiresAt?: string
  password: string
  containerName?: string
  temporary?: boolean
  tenantId?: string
  noTenant?: boolean
  sharedWithTenants?: string[]
}): Promise<string> {
  const res = await fetchWithAuth('/api/database/snapshots/sse/create/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamSnapshot(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/database/snapshots/sse/create/${ticket}`, onEvent, onDone, onError)
}

// ---- Log Analysis ----

export async function prepareLogAnalysis(
  files: File[],
  options: Record<string, string | undefined>,
  onUploadProgress?: (percent: number) => void,
): Promise<string> {
  const form = new FormData()
  files.forEach((f) => form.append('files', f))
  for (const [key, value] of Object.entries(options)) {
    if (value != null) form.append(key, value)
  }

  if (onUploadProgress) {
    // XMLHttpRequest for upload progress tracking (shared helper handles 401 and errors)
    const response = await xhrUpload('/api/logs/analyzer/sse/upload/prepare', form, { onProgress: onUploadProgress })
    if (response.status === 401) throw new Error('Session expired')
    if (response.status >= 200 && response.status < 300) {
      try {
        return JSON.parse(response.text).ticket
      } catch { throw new Error('Invalid response') }
    }
    try {
      throw new Error(apiErrorMessage(JSON.parse(response.text), `HTTP ${response.status}`))
    } catch (e) {
      if (e instanceof SyntaxError) throw new Error(`HTTP ${response.status}`)
      throw e
    }
  }

  const res = await fetchWithAuth('/api/logs/analyzer/sse/upload/prepare', { method: 'POST', body: form })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamLogAnalysis(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/logs/analyzer/sse/upload/${ticket}`, onEvent, onDone, onError)
}

export async function cancelLogAnalysis(ticket: string): Promise<boolean> {
  const res = await fetchWithAuth(`/api/logs/analyzer/sse/upload/cancel/${ticket}`, { method: 'POST' })
  if (!res.ok) return false
  const data = await res.json()
  return data.cancelled
}

// ── Compose Analysis (SSE) ──────────────────────────────────────────────

export async function prepareComposeAnalysis(body: {
  ids: string[]
  preset?: string
  slowThresholdMs?: number
}): Promise<string> {
  const res = await fetchWithAuth('/api/logs/analyzer/sse/compose/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await handleJsonResponse<{ ticket: string }>(res)
  return data.ticket
}

export function streamComposeAnalysis(
  ticket: string,
  onEvent: (event: ContainerEvent) => void,
  onDone: (event: ContainerEvent) => void,
  onError: (message: string) => void,
): () => void {
  return streamSse(`/api/logs/analyzer/sse/compose/${ticket}`, onEvent, onDone, onError)
}

export async function cancelComposeAnalysis(ticket: string): Promise<boolean> {
  const res = await fetchWithAuth(`/api/logs/analyzer/sse/compose/cancel/${ticket}`, { method: 'POST' })
  if (!res.ok) return false
  const data = await res.json()
  return data.cancelled
}

export interface LogAnalysisEvent {
  user: string
  filenames: string
  analysisId?: string
}

export function subscribeLogAnalysisUpdates(
  onStarted: (event: LogAnalysisEvent) => void,
  onCompleted: (event: LogAnalysisEvent) => void,
  onDeleted: (event: LogAnalysisEvent) => void,
  onViewers: (counts: Record<string, number>) => void,
): () => void {
  const es = new EventSource('/api/logs/analyzer/sse/updates')
  es.addEventListener('analysis-started', (e) => {
    try { onStarted(JSON.parse((e as MessageEvent).data)) } catch { /* ignore */ }
  })
  es.addEventListener('analysis-completed', (e) => {
    try { onCompleted(JSON.parse((e as MessageEvent).data)) } catch { /* ignore */ }
  })
  es.addEventListener('analysis-deleted', (e) => {
    try { onDeleted(JSON.parse((e as MessageEvent).data)) } catch { /* ignore */ }
  })
  es.addEventListener('viewers', (e) => {
    try { onViewers(JSON.parse((e as MessageEvent).data)) } catch { /* ignore */ }
  })
  es.onerror = () => { /* EventSource auto-reconnects */ }
  return () => es.close()
}

export async function setLogAnalysisViewing(clientToken: string, analysisId: string | null): Promise<void> {
  await fetchWithAuth('/api/logs/analyzer/sse/viewing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientToken, analysisId }),
  }).catch(() => {})
}
