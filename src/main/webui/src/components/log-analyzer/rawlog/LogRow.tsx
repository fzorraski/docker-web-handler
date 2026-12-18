import type { CSSProperties, MouseEvent } from 'react'
import { Box } from '@mui/material'
import type { LogLine } from '../../../services/logAnalyzerService'
import { HighlightedText, type Highlighter } from './highlight'
import type { LogColumns } from './viewPrefs'
import type { FoldInfo } from './folding'
import { DELTA_ALERT_MS, DELTA_WARN_MS, formatDelta } from './lineFormat'

export const ROW_HEIGHT = 20

export interface LineHighlightState {
  /** Positions (not line numbers) of the lines pointed at. */
  highlightLine: number | null
  flashLine: number | null
  selectedLine: number | null
  markedLines: Set<number>
  highlightRange?: { from: number; to: number } | null
}

/** What every row needs besides its own line; one object so rows re-render together. */
export interface LogRowView extends LineHighlightState {
  columns: LogColumns
  isDark: boolean
  mutedColor: string
  levelColor: (level: string | null) => string
  highlighters: Highlighter[]
  /** Milliseconds since the previous timestamped row, by line number. */
  deltas: Map<number, number>
  warnColor: string
  alertColor: string
  folds: Map<number, FoldInfo>
  foldLabel: (fold: FoldInfo) => string
  onToggleFold: (position: number) => void
  onToggleMark: (position: number) => void
  /** newTab: the line opens beside the ones already in the detail panel instead of replacing the current one. */
  onSelect: (line: LogLine, newTab: boolean) => void
  onContextMenu: (event: MouseEvent, line: LogLine) => void
}

/**
 * Background of a row. The highlighted range comes from other tabs as line numbers; everything
 * else names one line by its position, which stays unique when several files were analyzed.
 */
export function lineBackground(lineNumber: number, s: LineHighlightState, isDark: boolean, position = lineNumber): string | undefined {
  if (s.highlightRange && lineNumber >= s.highlightRange.from && lineNumber <= s.highlightRange.to) {
    return isDark ? 'rgba(156, 39, 176, 0.25)' : 'rgba(156, 39, 176, 0.15)'
  }
  if (position === s.highlightLine) return isDark ? 'rgba(255, 109, 0, 0.35)' : 'rgba(255, 109, 0, 0.25)'
  if (position === s.flashLine) return isDark ? 'rgba(0, 188, 212, 0.30)' : 'rgba(0, 150, 136, 0.25)'
  if (position === s.selectedLine) return isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.07)'
  if (s.markedLines.has(position)) return isDark ? 'rgba(0, 188, 212, 0.10)' : 'rgba(0, 150, 136, 0.08)'
  return undefined
}

/** Time of day with milliseconds, from "2026-03-30T10:00:00.49" or "2026-03-30 10:00:00,123". */
export function formatLineTime(ts: string | null): string {
  if (!ts) return ''
  const tIdx = ts.indexOf('T')
  const spIdx = ts.indexOf(' ')
  const sep = tIdx >= 0 ? tIdx + 1 : spIdx >= 0 ? spIdx + 1 : 0
  let time = ts.substring(sep)
  // Java trims trailing zeros of the fraction (.49 means .490)
  const dotIdx = time.indexOf('.')
  const fracIdx = dotIdx >= 0 ? dotIdx : time.indexOf(',')
  if (fracIdx >= 0) {
    time = time.substring(0, fracIdx + 1) + time.substring(fracIdx + 1).padEnd(3, '0')
  }
  return time
}

/** Last segment of a dotted logger name: "com.example.OrderService" → "OrderService". */
export function shortLogger(logger: string | null): string {
  if (!logger) return ''
  const idx = logger.lastIndexOf('.')
  return idx >= 0 && idx < logger.length - 1 ? logger.substring(idx + 1) : logger
}

function shortLevel(level: string | null): string {
  if (!level) return ''
  return level === 'WARNING' ? 'WARN' : level
}

const CELL = { flexShrink: 0, pr: 1, lineHeight: `${ROW_HEIGHT}px`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

export function LogRow({ line, view, wrap, style }: {
  line: LogLine; view: LogRowView; wrap: boolean; style?: CSSProperties
}) {
  const { columns, isDark, mutedColor } = view
  const isMarked = view.markedLines.has(line.position)
  const markColor = isDark ? '#00BCD4' : '#009688'
  const color = view.levelColor(line.level)
  const fold = view.folds.get(line.position)
  const delta = columns.delta ? view.deltas.get(line.position) : undefined

  return (
    <Box
      style={style}
      data-line={line.lineNumber}
      // detail 2 is the second click of a double-click, which selects a word instead
      onClick={(e) => { if (e.detail <= 1 && !window.getSelection()?.toString()) view.onSelect(line, e.ctrlKey || e.metaKey) }}
      onContextMenu={(e) => view.onContextMenu(e, line)}
      sx={{
        display: 'flex', px: 2, py: wrap ? '1px' : 0,
        bgcolor: lineBackground(line.lineNumber, view, isDark, line.position),
        opacity: line.contextLine ? 0.55 : 1,
        borderLeft: '3px solid',
        borderColor: isMarked ? markColor : 'transparent',
        '&:hover': { bgcolor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)' },
      }}
    >
      <Box
        onClick={(e) => { e.stopPropagation(); view.onToggleMark(line.position) }}
        sx={{
          minWidth: 55, textAlign: 'right', pr: 1.5, userSelect: 'none', flexShrink: 0, cursor: 'pointer',
          color: isMarked ? markColor : mutedColor, opacity: isMarked ? 1 : 0.5,
          lineHeight: `${ROW_HEIGHT}px`,
          '&:hover': { opacity: 1, color: markColor },
        }}
      >
        {line.lineNumber}
      </Box>
      {columns.time && (
        <Box sx={{ ...CELL, width: 104, color: mutedColor, opacity: 0.8 }}>{formatLineTime(line.timestamp)}</Box>
      )}
      {columns.delta && (
        <Box sx={{
          ...CELL, width: 68, textAlign: 'right',
          color: delta == null ? mutedColor : Math.abs(delta) >= DELTA_ALERT_MS ? view.alertColor : Math.abs(delta) >= DELTA_WARN_MS ? view.warnColor : mutedColor,
          fontWeight: delta != null && Math.abs(delta) >= DELTA_WARN_MS ? 600 : 400,
          opacity: delta != null && Math.abs(delta) >= DELTA_WARN_MS ? 1 : 0.7,
        }}>
          {delta == null ? '' : formatDelta(delta)}
        </Box>
      )}
      {columns.level && (
        <Box sx={{ ...CELL, width: 58, color, fontWeight: 600 }}>{shortLevel(line.level)}</Box>
      )}
      {columns.thread && (
        <Box sx={{ ...CELL, width: 170, color: mutedColor }} title={line.thread ?? undefined}>{line.thread ?? ''}</Box>
      )}
      {columns.logger && (
        <Box sx={{ ...CELL, width: 170, color: mutedColor }} title={line.logger ?? undefined}>{shortLogger(line.logger)}</Box>
      )}
      {columns.file && (
        <Box sx={{ ...CELL, width: 150, color: mutedColor }} title={line.sourceFile}>{line.sourceFile}</Box>
      )}
      {fold && (
        <Box component="button" type="button" title={view.foldLabel(fold)} aria-expanded={fold.expanded}
          onClick={(e) => { e.stopPropagation(); view.onToggleFold(line.position) }}
          sx={{
            flexShrink: 0, alignSelf: 'flex-start', mr: 1, mt: '2px', px: 0.5, height: 16, lineHeight: '14px',
            border: '1px solid', borderColor: mutedColor + '66', borderRadius: 0.5, bgcolor: 'transparent',
            color: mutedColor, fontFamily: 'inherit', fontSize: '0.68rem', cursor: 'pointer', whiteSpace: 'nowrap',
            '&:hover': { color, borderColor: color },
          }}>
          {fold.expanded ? '▾' : '▸'} {fold.count}
        </Box>
      )}
      <Box sx={{
        color, flex: 1, minWidth: 0, lineHeight: `${ROW_HEIGHT}px`,
        ...(wrap
          ? { whiteSpace: 'pre-wrap', wordBreak: 'break-all' }
          : { whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis' }),
      }}>
        <HighlightedText text={line.message ?? ''} highlighters={view.highlighters} />
      </Box>
    </Box>
  )
}
