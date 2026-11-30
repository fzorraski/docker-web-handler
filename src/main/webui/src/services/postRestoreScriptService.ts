import fetchWithAuth, { apiErrorMessage } from './fetchWithAuth'
import type { PostRestoreScriptInfo } from './dumpService'

const API = '/api/database/post-restore-scripts'

export type ScriptType = 'mandatory' | 'optional'

/** Largest script the backend accepts, in UTF-8 bytes. */
export const MAX_SCRIPT_BYTES = 1024 * 1024

export interface ScriptRepositories {
  enabled: boolean
  repositories: string[]
}

export interface ScriptListing {
  mandatory: PostRestoreScriptInfo[]
  optional: PostRestoreScriptInfo[]
  mandatoryConfigured: boolean
  optionalConfigured: boolean
  /** other repositories reading the same directories: a change here changes them too */
  sharedWith: string[]
  /** false when the directories are shared with a repository outside the caller's tenants, or when linked */
  writable: boolean
  /** the repository whose scripts this one uses; they are edited there */
  usesScriptsOf: string | null
  /** repositories this one could be linked to */
  linkCandidates: string[]
}

export interface ScriptContent {
  filename: string
  mandatory: boolean
  content: string
  fileSize: number
  /** sent back on save so an edit of an outdated copy is refused */
  lastModified: number
}

/** Backend refusal with its code, so callers can tell a stale edit (STALE_EDIT) from the rest. */
export class ScriptApiError extends Error {
  code: string
  constructor(message: string, code: string) {
    super(message)
    this.code = code
  }
}

const FILENAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,254}$/

/**
 * Mirrors the backend rule for managed scripts. The extension must be lower
 * case: restores discover "*.sql" case-sensitively, so "x.SQL" would never run.
 */
export function isScriptFilename(filename: string): boolean {
  return FILENAME_PATTERN.test(filename) && !filename.includes('..') && filename.endsWith('.sql')
}

/**
 * Decodes an uploaded script as strict UTF-8. Returns null for any other
 * encoding: a lenient decode would replace the unknown bytes and the mangled
 * text would be saved and run on every restore.
 */
export function decodeScript(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

async function unwrap<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new ScriptApiError(apiErrorMessage(data, res.statusText), data.code ?? '')
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

function fileUrl(repository: string, type: ScriptType, filename?: string, suffix = ''): string {
  const file = filename === undefined ? '' : '/' + encodeURIComponent(filename)
  return `${API}/${type}${file}${suffix}?repository=${encodeURIComponent(repository)}`
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

/** Never throws: any failure (no permission, RBAC off, feature off) reads as "not available". */
export async function getScriptRepositories(): Promise<ScriptRepositories> {
  try {
    const res = await fetchWithAuth(`${API}/repositories`, undefined, { forbiddenEvent: false })
    if (!res.ok) return { enabled: false, repositories: [] }
    return await res.json()
  } catch {
    return { enabled: false, repositories: [] }
  }
}

export async function listScripts(repository: string): Promise<ScriptListing> {
  return unwrap(await fetchWithAuth(`${API}?repository=${encodeURIComponent(repository)}`))
}

export async function readScript(repository: string, type: ScriptType, filename: string): Promise<ScriptContent> {
  return unwrap(await fetchWithAuth(fileUrl(repository, type, filename)))
}

export async function createScript(repository: string, type: ScriptType, filename: string, content: string): Promise<ScriptContent> {
  return unwrap(await fetchWithAuth(fileUrl(repository, type), json('POST', { filename, content })))
}

export async function updateScript(repository: string, type: ScriptType, filename: string, content: string, lastModified: number): Promise<ScriptContent> {
  return unwrap(await fetchWithAuth(fileUrl(repository, type, filename), json('PUT', { content, lastModified })))
}

export async function deleteScript(repository: string, type: ScriptType, filename: string): Promise<void> {
  return unwrap(await fetchWithAuth(fileUrl(repository, type, filename), { method: 'DELETE' }))
}

export async function moveScript(repository: string, type: ScriptType, filename: string, target: { type: ScriptType; filename: string }): Promise<void> {
  return unwrap(await fetchWithAuth(fileUrl(repository, type, filename, '/move'), json('POST', target)))
}

/** Makes the repository use the scripts of `source` instead of its own. */
export async function linkScripts(repository: string, source: string): Promise<void> {
  return unwrap(await fetchWithAuth(`${API}/link?repository=${encodeURIComponent(repository)}`, json('PUT', { source })))
}

/** Makes the repository use its own scripts again. */
export async function unlinkScripts(repository: string): Promise<void> {
  return unwrap(await fetchWithAuth(`${API}/link?repository=${encodeURIComponent(repository)}`, { method: 'DELETE' }))
}
