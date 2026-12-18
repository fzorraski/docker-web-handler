import type { LogLine } from '../../../services/logAnalyzerService'
import type { LogColumns } from './viewPrefs'

/** Gaps from this size on are worth a second look, and from the next one they are a pause. */
export const DELTA_WARN_MS = 5_000
export const DELTA_ALERT_MS = 60_000

function lineTime(line: LogLine): number {
  if (!line.timestamp) return NaN
  return new Date(line.timestamp.replace(' ', 'T').replace(',', '.')).getTime()
}

/**
 * Milliseconds between each timestamped row and the timestamped row before it, by position.
 * Rows without a timestamp (stack traces) get nothing and do not break the chain.
 */
export function computeDeltas(rows: LogLine[]): Map<number, number> {
  const deltas = new Map<number, number>()
  let previous = NaN
  for (const row of rows) {
    const time = lineTime(row)
    if (Number.isNaN(time)) continue
    if (!Number.isNaN(previous)) deltas.set(row.position, time - previous)
    previous = time
  }
  return deltas
}

/** "+123ms", "+2.3s", "+1m05s", "+2h03m"; a line logged before the previous one shows a minus. */
export function formatDelta(ms: number): string {
  const sign = ms < 0 ? '-' : '+'
  const abs = Math.abs(ms)
  if (abs < 1000) return `${sign}${Math.round(abs)}ms`
  if (abs < 60_000) return `${sign}${(abs / 1000).toFixed(abs < 10_000 ? 1 : 0)}s`
  const totalSeconds = Math.floor(abs / 1000)
  if (totalSeconds < 3600) return `${sign}${Math.floor(totalSeconds / 60)}m${String(totalSeconds % 60).padStart(2, '0')}s`
  return `${sign}${Math.floor(totalSeconds / 3600)}h${String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0')}m`
}

/** A line as text with the columns the viewer is showing, for the clipboard. */
export function formatLineForCopy(line: LogLine, columns: LogColumns): string {
  const parts: string[] = []
  if (columns.time && line.timestamp) parts.push(line.timestamp.replace('T', ' '))
  if (columns.level && line.level) parts.push(line.level)
  if (columns.thread && line.thread) parts.push(`[${line.thread}]`)
  if (columns.logger && line.logger) parts.push(line.logger)
  if (columns.file && line.sourceFile) parts.push(`(${line.sourceFile})`)
  parts.push(line.message ?? '')
  return parts.join(' ')
}
