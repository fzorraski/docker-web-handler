import type { SearchMode } from './LogSearchField'

/** The filters that can be saved under a name or carried by a link. Time ranges belong to one log, so they are left out. */
export interface FilterValues {
  search: string
  searchMode: SearchMode
  regex: boolean
  caseSensitive: boolean
  exclude: string
  levels: string[]
  thread: string
  sourceFile: string
}

export interface SavedFilter extends FilterValues {
  name: string
}

const FILTERS_KEY = 'logAnalyzer.rawLog.savedFilters'
const MARKS_KEY = 'logAnalyzer.rawLog.bookmarks'
const MAX_SAVED_FILTERS = 30
const MAX_MARKED_ANALYSES = 30
const MAX_MARKS = 500
const MAX_TEXT = 500

const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '')

/** Makes filter values out of anything read from storage or a URL, which may hold whatever. */
export function sanitizeFilterValues(raw: unknown): FilterValues {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    search: text(r.search),
    searchMode: r.searchMode === 'find' ? 'find' : 'filter',
    regex: r.regex === true,
    caseSensitive: r.caseSensitive === true,
    exclude: text(r.exclude),
    levels: Array.isArray(r.levels) ? r.levels.filter((l): l is string => typeof l === 'string' && /^[A-Z]{1,10}$/.test(l)).slice(0, 10) : [],
    thread: text(r.thread),
    sourceFile: text(r.sourceFile),
  }
}

export function hasFilterValues(v: FilterValues): boolean {
  return !!(v.search || v.exclude || v.levels.length || v.thread || v.sourceFile)
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch { /* storage unavailable — it just lasts for this visit */ }
}

export function loadSavedFilters(): SavedFilter[] {
  const raw = read<unknown>(FILTERS_KEY, [])
  if (!Array.isArray(raw)) return []
  return raw
    .filter(f => f && typeof f === 'object' && typeof (f as SavedFilter).name === 'string' && (f as SavedFilter).name.trim())
    .map(f => ({ name: (f as SavedFilter).name.trim().slice(0, 60), ...sanitizeFilterValues(f) }))
    .slice(0, MAX_SAVED_FILTERS)
}

/** Adds a filter, or replaces the one with the same name; returns the new list. */
export function saveFilter(name: string, values: FilterValues): SavedFilter[] {
  const clean = name.trim().slice(0, 60)
  if (!clean) return loadSavedFilters()
  const next = [{ name: clean, ...values }, ...loadSavedFilters().filter(f => f.name !== clean)].slice(0, MAX_SAVED_FILTERS)
  write(FILTERS_KEY, next)
  return next
}

export function deleteSavedFilter(name: string): SavedFilter[] {
  const next = loadSavedFilters().filter(f => f.name !== name)
  write(FILTERS_KEY, next)
  return next
}

type MarkStore = { id: string; lines: number[] }[]

function readMarks(): MarkStore {
  const raw = read<unknown>(MARKS_KEY, [])
  if (!Array.isArray(raw)) return []
  return raw.filter(e => e && typeof e.id === 'string' && Array.isArray(e.lines))
}

/** Bookmarked lines of an analysis, by position, kept across reloads. */
export function loadBookmarks(analysisId: string): Set<number> {
  const entry = readMarks().find(e => e.id === analysisId)
  return new Set((entry?.lines ?? []).filter(n => Number.isInteger(n) && n >= 0))
}

/** Keeps the most recently bookmarked analyses only, so the storage does not grow forever. */
export function saveBookmarks(analysisId: string, lines: ReadonlySet<number>): void {
  const others = readMarks().filter(e => e.id !== analysisId)
  const mine = lines.size > 0 ? [{ id: analysisId, lines: Array.from(lines).slice(0, MAX_MARKS) }] : []
  write(MARKS_KEY, [...mine, ...others].slice(0, MAX_MARKED_ANALYSES))
}

export interface LineLink {
  analysisId: string
  line: number | null
  /** File the line number belongs to; numbers restart in every file of a composed analysis. */
  file: string | null
  filters: FilterValues | null
}

/** Address of a line of an analysis, with the filters that were on. */
export function buildLineLink(base: string, analysisId: string, line: number, filters: FilterValues, file?: string | null): string {
  const q = new URLSearchParams({ analysis: analysisId, line: String(line) })
  if (file) q.set('file', file)
  if (hasFilterValues(filters)) q.set('f', JSON.stringify(filters))
  return `${base}?${q}`
}

export function parseLineLink(search: string): LineLink | null {
  const q = new URLSearchParams(search)
  const analysisId = q.get('analysis')
  if (!analysisId) return null
  const line = Number(q.get('line'))
  let filters: FilterValues | null = null
  const f = q.get('f')
  if (f) {
    try {
      filters = sanitizeFilterValues(JSON.parse(f))
    } catch { /* a broken filter part still opens the line */ }
  }
  return { analysisId, line: Number.isInteger(line) && line > 0 ? line : null, file: q.get('file')?.slice(0, MAX_TEXT) || null, filters }
}
