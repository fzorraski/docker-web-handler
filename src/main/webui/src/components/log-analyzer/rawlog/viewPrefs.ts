export interface LogColumns {
  time: boolean
  /** Time since the line before. */
  delta: boolean
  level: boolean
  thread: boolean
  logger: boolean
  /** File the line was read from. */
  file: boolean
}

export interface RawLogViewPrefs {
  wrap: boolean
  /** Stack traces and other lines without a timestamp collapse under the line that logged them. */
  fold: boolean
  /** Height in pixels of the line detail panel. */
  detailHeight: number
  /** Open detail tabs are shown side by side instead of one at a time. */
  detailSplit: boolean
  columns: LogColumns
}

export const LOG_COLUMN_KEYS = ['time', 'delta', 'level', 'thread', 'logger', 'file'] as const

const STORAGE_KEY = 'logAnalyzer.rawLog.view'

export const DEFAULT_VIEW_PREFS: RawLogViewPrefs = {
  wrap: false,
  fold: true,
  detailHeight: 260,
  detailSplit: false,
  columns: { time: true, delta: false, level: true, thread: false, logger: false, file: false },
}

export function loadViewPrefs(): RawLogViewPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_VIEW_PREFS
    const parsed = JSON.parse(raw) as Partial<RawLogViewPrefs>
    const columns = { ...DEFAULT_VIEW_PREFS.columns }
    for (const key of LOG_COLUMN_KEYS) {
      const value = parsed.columns?.[key]
      if (typeof value === 'boolean') columns[key] = value
    }
    return {
      wrap: typeof parsed.wrap === 'boolean' ? parsed.wrap : DEFAULT_VIEW_PREFS.wrap,
      fold: typeof parsed.fold === 'boolean' ? parsed.fold : DEFAULT_VIEW_PREFS.fold,
      detailHeight: typeof parsed.detailHeight === 'number' && parsed.detailHeight > 0 ? parsed.detailHeight : DEFAULT_VIEW_PREFS.detailHeight,
      detailSplit: typeof parsed.detailSplit === 'boolean' ? parsed.detailSplit : DEFAULT_VIEW_PREFS.detailSplit,
      columns,
    }
  } catch {
    return DEFAULT_VIEW_PREFS
  }
}

export function saveViewPrefs(prefs: RawLogViewPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch { /* storage unavailable — the choice just lasts for this visit */ }
}
