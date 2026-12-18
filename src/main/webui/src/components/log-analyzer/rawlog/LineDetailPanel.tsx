import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Box, Button, Chip, IconButton, Tooltip, Typography } from '@mui/material'
import { Bookmark, BookmarkBorder, Close, ContentCopy, DataObject, Download, FilterAlt, VerticalSplit, Difference } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import type { LogLine } from '../../../services/logAnalyzerService'
import * as logService from '../../../services/logAnalyzerService'
import { copyToClipboard } from '../../../utils/clipboard'
import { formatBytes, formatLogTimestamp } from '../../../utils/format'
import type { LogTheme } from '../../../utils/logColors'
import { diffJson, displayPath, extractEmbeddedJson, renderJsonLines, type JsonLine } from './jsonCompare'
import { diffText, type TextSegment } from './textDiff'

/** Lines shown side by side when the panel is split. */
export const MAX_SPLIT_PANES = 3

/** Smallest height the panel can be dragged to; the list above keeps at least as much. */
export const MIN_DETAIL_HEIGHT = 100

/**
 * Pretty-prints the JSON a log message carries after some text ("Request = {...}").
 * Returns null when the message has no object or array that parses.
 */
export function formatEmbeddedJson(message: string): string | null {
  const json = extractEmbeddedJson(message)
  if (!json) return null
  const formatted = renderJsonLines(json.value, new Set()).map(l => l.text).join('\n')
  return [json.before, formatted, json.after].filter(Boolean).join('\n')
}

/** The tabs shown side by side: up to MAX_SPLIT_PANES neighbours, the active one always among them. */
export function splitWindow<T>(tabs: T[], activeIndex: number): T[] {
  if (tabs.length <= MAX_SPLIT_PANES) return tabs
  const start = Math.min(Math.max(0, activeIndex - 1), tabs.length - MAX_SPLIT_PANES)
  return tabs.slice(start, start + MAX_SPLIT_PANES)
}

/** How a pane stands against the reference pane while comparing. */
export interface PaneComparison {
  /** reference: the others are compared with this one. */
  status: 'reference' | 'same' | 'different'
  /** json: both sides carry JSON and it is compared value by value; text: the messages are compared as text. */
  mode: 'json' | 'text'
  /** Line number of the reference, for the status text. */
  referenceLine: number
  referencePosition: number
  /** How many values (json) or stretches of text differ. */
  differences: number
  /** Readable paths that differ, for a "different" JSON pane. */
  paths: string[]
  /** The two values are not the same kind of thing at all (an object against a list): nothing to line up. */
  unrelated: boolean
  before: string
  after: string
  /** The pane's JSON, one entry per line, with the differing ones flagged; null in text mode. */
  lines: JsonLine[] | null
  /** The pane's message cut where it stops or starts matching; null in json mode. */
  segments: TextSegment[] | null
}

/**
 * Compares every pane with the reference pane: as JSON when both carry JSON, as text otherwise.
 * The reference gets flagged wherever a pane differs from it, so the differences show on both
 * sides — except for a pane that is unrelated to it as a whole, which would only paint the entire
 * reference as different.
 */
export function comparePanes(panes: LogLine[], referencePosition: number,
                             messageOf: (line: LogLine) => string = l => l.message ?? ''): Map<number, PaneComparison> {
  const result = new Map<number, PaneComparison>()
  // panes are told apart by position; the line number is only what the status text shows
  const referenceLine = panes.find(p => p.position === referencePosition)?.lineNumber ?? 0
  const messages = new Map(panes.map(p => [p.position, messageOf(p)]))
  const parsed = new Map(panes.map(p => [p.position, extractEmbeddedJson(messages.get(p.position) ?? '')]))
  const referenceMessage = messages.get(referencePosition) ?? ''
  const reference = parsed.get(referencePosition) ?? null
  const referenceChanged = new Set<string>()
  let referenceSegments: TextSegment[] | null = null
  let comparedAsJson = false
  for (const pane of panes) {
    if (pane.position === referencePosition) continue
    const json = parsed.get(pane.position) ?? null
    if (!json || !reference) {
      const diff = diffText(referenceMessage, messages.get(pane.position) ?? '')
      referenceSegments ??= diff.a
      result.set(pane.position, {
        status: diff.differences === 0 ? 'same' : 'different', mode: 'text', referenceLine, referencePosition, differences: diff.differences,
        paths: [], unrelated: false, before: '', after: '', lines: null, segments: diff.b,
      })
      continue
    }
    comparedAsJson = true
    const paths = diffJson(reference.value, json.value)
    const unrelated = paths.length === 1 && paths[0] === ''
    if (!unrelated) paths.forEach(path => referenceChanged.add(path))
    result.set(pane.position, {
      status: paths.length === 0 ? 'same' : 'different', mode: 'json', referenceLine, referencePosition, differences: paths.length,
      paths: paths.map(displayPath), unrelated,
      before: json.before, after: json.after, lines: renderJsonLines(json.value, new Set(paths)), segments: null,
    })
  }
  // the reference shows its JSON whenever some pane was compared that way, its text otherwise
  const asJson = reference != null && (comparedAsJson || referenceSegments == null)
  result.set(referencePosition, {
    status: 'reference', mode: asJson ? 'json' : 'text', referenceLine, referencePosition, differences: 0, paths: [], unrelated: false,
    before: asJson ? reference!.before : '', after: asJson ? reference!.after : '',
    lines: asJson ? renderJsonLines(reference!.value, referenceChanged) : null,
    segments: asJson ? null : referenceSegments ?? [{ text: referenceMessage, changed: false }],
  })
  return result
}

/** One line of the panel: its fields, the actions and the whole message. */
function LineDetailPane({ analysisId, line, fullMessage, onLoadFull, marked, lt, levelColor, comparison, onUseAsReference, focused, onFocus, onGoToLine, onClose, onToggleMark, onFilterThread }: {
  analysisId: string
  line: LogLine
  /** The whole message of a line the server cut, once it was fetched. */
  fullMessage: string | null
  onLoadFull: () => Promise<void>
  marked: boolean
  lt: LogTheme
  levelColor: (level: string | null) => string
  /** Set while the panes are being compared. */
  comparison: PaneComparison | null
  onUseAsReference: () => void
  /** null when the pane is alone; otherwise whether it is the one the tab strip points at. */
  focused: boolean | null
  onFocus: () => void
  onGoToLine: (position: number) => void
  onClose: () => void
  onToggleMark: (position: number) => void
  onFilterThread: (thread: string) => void
}) {
  const { t } = useTranslation()
  const [loadingFull, setLoadingFull] = useState(false)
  const [pretty, setPretty] = useState(true)
  const [copied, setCopied] = useState(false)

  const message = fullMessage ?? line.message ?? ''
  const prettyMessage = useMemo(() => formatEmbeddedJson(message), [message])
  const shown = pretty && prettyMessage ? prettyMessage : message
  const truncated = line.messageTruncated && fullMessage == null
  const comparing = comparison != null
  const paint = (changed: boolean) => (changed
    ? { backgroundColor: lt.levelColors.ERROR + '40', boxShadow: `inset 3px 0 0 ${lt.levelColors.ERROR}`, color: lt.searchText }
    : { backgroundColor: lt.levelColors.INFO + '26', boxShadow: `inset 3px 0 0 ${lt.levelColors.INFO}`, color: lt.searchText })

  const loadFull = async () => {
    setLoadingFull(true)
    try {
      await onLoadFull()
    } finally {
      setLoadingFull(false)
    }
  }

  const download = async () => {
    try {
      const blob = await logService.downloadLineContent(analysisId, line.lineNumber, line.position)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `log-line-${line.lineNumber}.txt`
      a.click()
      URL.revokeObjectURL(url)
    } catch { /* download unavailable */ }
  }

  const copy = async () => {
    try {
      await copyToClipboard(shown)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard unavailable */ }
  }

  const meta = { color: lt.chipInactive, fontFamily: 'monospace', fontSize: '0.72rem' } as const

  return (
    <Box data-detail-line={line.lineNumber} onMouseDown={onFocus} sx={{
      flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column',
      borderTop: '2px solid', borderTopColor: focused ? lt.searchBorderFocus : 'transparent',
      '& + &': { borderLeft: `1px solid ${lt.toolbarBorder}` },
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5, flexWrap: 'wrap', borderBottom: `1px solid ${lt.toolbarBorder}` }}>
        <Tooltip title={t('logAnalyzer.rawLog.detail.goToLine')} arrow>
          <Typography component="button" type="button" onClick={() => onGoToLine(line.position)} sx={{
            ...meta, color: lt.searchText, fontWeight: 600,
            border: 0, p: 0, bgcolor: 'transparent', cursor: 'pointer',
            '&:hover': { color: lt.searchBorderFocus, textDecoration: 'underline' },
          }}>
            {t('logAnalyzer.rawLog.detail.line')} {line.lineNumber.toLocaleString()}
          </Typography>
        </Tooltip>
        {line.level && (
          <Chip label={line.level} size="small" variant="outlined"
            sx={{ height: 20, fontSize: '0.68rem', fontFamily: 'monospace', color: levelColor(line.level), borderColor: levelColor(line.level) + '88' }} />
        )}
        {line.timestamp && <Typography sx={meta}>{formatLogTimestamp(line.timestamp)}</Typography>}
        {line.thread && (
          <Tooltip title={t('logAnalyzer.rawLog.menu.filterThread')} arrow>
            <Chip label={line.thread} size="small" variant="outlined" icon={<FilterAlt sx={{ fontSize: 13 }} />}
              onClick={() => onFilterThread(line.thread!)}
              sx={{ height: 20, maxWidth: 320, fontSize: '0.68rem', fontFamily: 'monospace', color: lt.searchText, borderColor: lt.chipBorderInactive }} />
          </Tooltip>
        )}
        {line.logger && <Typography sx={{ ...meta, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 420 }} title={line.logger}>{line.logger}</Typography>}
        {line.contextLine && <Typography sx={{ ...meta, fontStyle: 'italic' }}>{t('logAnalyzer.rawLog.detail.contextLine')}</Typography>}

        <Box sx={{ flex: 1 }} />

        {prettyMessage && (
          <Tooltip title={t('logAnalyzer.rawLog.detail.formatJson')} arrow>
            <IconButton size="small" onClick={() => setPretty(p => !p)} sx={{ color: pretty ? lt.searchBorderFocus : lt.iconColor }}>
              <DataObject sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title={marked ? t('logAnalyzer.rawLog.menu.removeBookmark') : t('logAnalyzer.rawLog.menu.addBookmark')} arrow>
          <IconButton size="small" onClick={() => onToggleMark(line.position)} sx={{ color: marked ? '#00BCD4' : lt.iconColor }}>
            {marked ? <Bookmark sx={{ fontSize: 17 }} /> : <BookmarkBorder sx={{ fontSize: 17 }} />}
          </IconButton>
        </Tooltip>
        <Tooltip title={copied ? t('containers.logs.copied') : t('logAnalyzer.rawLog.menu.copyMessage')} arrow>
          <IconButton size="small" onClick={copy} sx={{ color: lt.iconColor }}>
            <ContentCopy sx={{ fontSize: 15 }} />
          </IconButton>
        </Tooltip>
        {line.messageTruncated && (
          <Tooltip title={t('logAnalyzer.rawLog.detail.download')} arrow>
            <IconButton size="small" onClick={download} sx={{ color: lt.iconColor }}>
              <Download sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title={t('logAnalyzer.rawLog.detail.close')} arrow>
          <IconButton size="small" onClick={onClose} sx={{ color: lt.iconColor }}>
            <Close sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
      </Box>

      {truncated && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.25 }}>
          <Typography sx={meta}>
            {t('logAnalyzer.rawLog.detail.truncated', { shown: formatBytes(line.message?.length ?? 0), total: formatBytes(line.messageSize) })}
          </Typography>
          <Button size="small" onClick={loadFull} disabled={loadingFull} sx={{ fontSize: '0.7rem', py: 0, minHeight: 22 }}>
            {t('logAnalyzer.rawLog.detail.loadFull')}
          </Button>
        </Box>
      )}

      {comparison && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1, px: 1.5, flexShrink: 0, minHeight: 24,
          borderBottom: `1px solid ${lt.toolbarBorder}`,
        }}>
          <Box role="status" title={comparison.status === 'different' && !comparison.unrelated ? comparison.paths.join('\n') : undefined} sx={{
            flex: 1, minWidth: 0, fontFamily: 'monospace', fontSize: '0.72rem',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: comparison.status === 'same' ? lt.levelColors.INFO
              : comparison.status === 'different' ? lt.levelColors.ERROR : lt.chipInactive,
          }}>
            {comparison.status === 'reference' && t('logAnalyzer.rawLog.detail.compare.reference')}
            {comparison.status === 'same' && `✓ ${t(comparison.mode === 'json' ? 'logAnalyzer.rawLog.detail.compare.same' : 'logAnalyzer.rawLog.detail.compare.textSame', { line: comparison.referenceLine.toLocaleString() })}`}
            {comparison.status === 'different' && comparison.mode === 'text' && `≠ ${t('logAnalyzer.rawLog.detail.compare.textDifferent', { count: comparison.differences, line: comparison.referenceLine.toLocaleString() })}`}
            {comparison.status === 'different' && comparison.mode === 'json' && comparison.unrelated && `≠ ${t('logAnalyzer.rawLog.detail.compare.unrelated', { line: comparison.referenceLine.toLocaleString() })}`}
            {comparison.status === 'different' && comparison.mode === 'json' && !comparison.unrelated && `≠ ${t('logAnalyzer.rawLog.detail.compare.different', { count: comparison.paths.length, line: comparison.referenceLine.toLocaleString() })}: ${comparison.paths.slice(0, 6).join(', ')}${comparison.paths.length > 6 ? '…' : ''}`}
          </Box>
          {comparison.referencePosition !== line.position && (
            <Button size="small" onClick={onUseAsReference} sx={{ flexShrink: 0, fontSize: '0.68rem', py: 0, minHeight: 20, whiteSpace: 'nowrap' }}>
              {t('logAnalyzer.rawLog.detail.compare.setReference')}
            </Button>
          )}
        </Box>
      )}

      <Box component="pre" sx={{
        flex: 1, m: 0, px: 1.5, py: 1, overflow: 'auto',
        fontFamily: 'inherit', fontSize: '0.8rem', lineHeight: 1.5,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        color: levelColor(line.level), bgcolor: lt.logViewerBg,
      }}>
        {comparison?.lines ? (
          <>
            {comparison.before && <div>{comparison.before}</div>}
            {comparison.lines.map((jsonLine, i) => (
              <div key={i} data-changed={jsonLine.changed || undefined} data-equal={!jsonLine.changed || undefined} style={paint(jsonLine.changed)}>
                {jsonLine.text}
              </div>
            ))}
            {comparison.after && <div>{comparison.after}</div>}
          </>
        ) : comparison?.segments ? (
          comparison.segments.map((segment, i) => (
            <span key={i} data-changed={segment.changed || undefined} data-equal={!segment.changed || undefined}
              style={{ ...paint(segment.changed), boxShadow: undefined }}>
              {segment.text}
            </span>
          ))
        ) : shown}
      </Box>
    </Box>
  )
}

/**
 * Details of the lines the user opened, under the log. One line at a time, or — split — up to
 * MAX_SPLIT_PANES of the open tabs side by side for comparing.
 */
export function LineDetailPanel({ analysisId, line, tabs, split, onSplitChange, onSelectTab, onCloseTab, markedLines, lt, levelColor, height, onResize, onResizeEnd, onResetHeight, onGoToLine, onToggleMark, onFilterThread }: {
  analysisId: string
  /** The tab the strip points at. */
  line: LogLine
  /** Every line open in the panel, `line` among them; the strip shows only when there are several. */
  tabs: LogLine[]
  split: boolean
  onSplitChange: (split: boolean) => void
  /** Tabs, bookmarks and jumps name a line by its position in the analysis. */
  onSelectTab: (position: number) => void
  onCloseTab: (position: number) => void
  markedLines: ReadonlySet<number>
  lt: LogTheme
  levelColor: (level: string | null) => string
  height: number
  /** Called while the top edge is dragged, with the height asked for (the owner clamps it). */
  onResize: (height: number) => void
  onResizeEnd: () => void
  onResetHeight: () => void
  /** Scrolls the log to a line open in the panel. */
  onGoToLine: (position: number) => void
  onToggleMark: (position: number) => void
  onFilterThread: (thread: string) => void
}) {
  const { t } = useTranslation()

  // whole messages of lines the server cut, shared by the panes and by the comparison
  const [fullMessages, setFullMessages] = useState<Record<number, string>>({})
  useEffect(() => { setFullMessages({}) }, [analysisId])
  const loadFull = useCallback(async (target: LogLine) => {
    try {
      const blob = await logService.downloadLineContent(analysisId, target.lineNumber, target.position)
      const text = await blob.text()
      setFullMessages(prev => ({ ...prev, [target.position]: text }))
    } catch { /* keeps the truncated text */ }
  }, [analysisId])

  const drag = useRef<{ startY: number; startHeight: number } | null>(null)
  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { startY: e.clientY, startHeight: height }
  }
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) onResize(drag.current.startHeight + (drag.current.startY - e.clientY))
  }
  const endDrag = () => {
    if (!drag.current) return
    drag.current = null
    onResizeEnd()
  }

  // comparing only makes sense side by side, so it turns the split on by itself
  const [compare, setCompare] = useState(false)
  const comparing = compare && tabs.length > 1
  const splitting = (split || comparing) && tabs.length > 1
  const panes = splitting ? splitWindow(tabs, tabs.findIndex(l => l.position === line.position)) : [line]
  const paneKey = panes.map(l => l.position).join(',')
  // the leftmost pane is the reference until the user names another; it does not follow the focus,
  // or the line opened last (often the odd one out) would turn every other pane red
  const [chosenReference, setChosenReference] = useState<number | null>(null)
  const referencePosition = panes.some(l => l.position === chosenReference) ? chosenReference! : panes[0].position
  const comparisons = useMemo(
    () => (comparing ? comparePanes(panes, referencePosition, l => fullMessages[l.position] ?? l.message ?? '') : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comparing, paneKey, referencePosition, fullMessages],
  )
  // a cut message would compare as different (or not parse as JSON at all): fetch the whole of it first
  useEffect(() => {
    if (!comparing) return
    panes.filter(l => l.messageTruncated && fullMessages[l.position] == null).forEach(l => { loadFull(l) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparing, paneKey, loadFull])
  const inPane = (position: number) => panes.some(l => l.position === position)

  return (
    <Box sx={{ height, display: 'flex', flexDirection: 'column', bgcolor: lt.toolbarBg }}>
      <Box
        role="separator" aria-orientation="horizontal" title={t('logAnalyzer.rawLog.detail.resize')}
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
        onDoubleClick={onResetHeight}
        sx={{
          height: 7, flexShrink: 0, cursor: 'row-resize', touchAction: 'none',
          borderTop: `1px solid ${lt.toolbarBorder}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          '&:hover, &:active': { bgcolor: lt.searchBorderFocus + '33' },
          '&::after': { content: '""', width: 36, height: 3, borderRadius: 2, bgcolor: lt.chipInactive, opacity: 0.6 },
        }}
      />

      {tabs.length > 1 && (
        <Box sx={{ display: 'flex', flexShrink: 0, alignItems: 'center', borderBottom: `1px solid ${lt.toolbarBorder}` }}>
          <Box role="tablist" sx={{ display: 'flex', flex: 1, minWidth: 0, overflowX: 'auto' }}>
            {tabs.map(tab => {
              const selected = tab.position === line.position
              const visible = splitting && inPane(tab.position)
              return (
                <Box key={tab.position} role="tab" aria-selected={selected} onClick={() => onSelectTab(tab.position)} sx={{
                  display: 'flex', alignItems: 'center', gap: 0.5, pl: 1.25, pr: 0.5, height: 26, flexShrink: 0, cursor: 'pointer',
                  fontFamily: 'monospace', fontSize: '0.72rem',
                  color: selected || visible ? lt.searchText : lt.chipInactive,
                  bgcolor: selected || visible ? lt.logViewerBg : 'transparent',
                  borderRight: `1px solid ${lt.toolbarBorder}`,
                  borderBottom: '2px solid', borderBottomColor: selected ? lt.searchBorderFocus : 'transparent',
                  '&:hover': { color: lt.searchText },
                }}>
                  <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: levelColor(tab.level), flexShrink: 0 }} />
                  {tab.lineNumber.toLocaleString()}
                  <IconButton size="small" aria-label={t('logAnalyzer.rawLog.detail.closeTab')}
                    onClick={(e) => { e.stopPropagation(); onCloseTab(tab.position) }}
                    sx={{ p: 0.125, color: 'inherit', opacity: 0.6, '&:hover': { opacity: 1 } }}>
                    <Close sx={{ fontSize: 13 }} />
                  </IconButton>
                </Box>
              )
            })}
          </Box>
          <Tooltip title={compare ? t('logAnalyzer.rawLog.detail.compare.off') : t('logAnalyzer.rawLog.detail.compare.on')} arrow>
            <IconButton size="small" aria-pressed={compare} onClick={() => setCompare(c => !c)}
              sx={{ ml: 0.5, color: compare ? lt.searchBorderFocus : lt.iconColor }}>
              <Difference sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title={split ? t('logAnalyzer.rawLog.detail.unsplit') : t('logAnalyzer.rawLog.detail.split')} arrow>
            <IconButton size="small" aria-pressed={split} disabled={comparing} onClick={() => onSplitChange(!split)}
              sx={{ mx: 0.5, color: split || comparing ? lt.searchBorderFocus : lt.iconColor }}>
              <VerticalSplit sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
        </Box>
      )}

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {panes.map(pane => (
          <LineDetailPane
            key={pane.position}
            analysisId={analysisId}
            line={pane}
            fullMessage={fullMessages[pane.position] ?? null}
            onLoadFull={() => loadFull(pane)}
            marked={markedLines.has(pane.position)}
            lt={lt}
            levelColor={levelColor}
            comparison={comparisons?.get(pane.position) ?? null}
            onUseAsReference={() => setChosenReference(pane.position)}
            focused={splitting ? pane.position === line.position : null}
            onFocus={() => { if (pane.position !== line.position) onSelectTab(pane.position) }}
            onGoToLine={onGoToLine}
            onClose={() => onCloseTab(pane.position)}
            onToggleMark={onToggleMark}
            onFilterThread={onFilterThread}
          />
        ))}
      </Box>
    </Box>
  )
}
