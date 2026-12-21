import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, type MouseEvent } from 'react'
import { copyToClipboard } from '../../utils/clipboard'
import {
  Autocomplete, Box, Typography, TextField, Chip, IconButton, Tooltip, Checkbox,
  CircularProgress, LinearProgress, InputAdornment, Dialog, Divider,
  Menu, MenuItem, ListItemIcon, ListItemText, Select,
  useTheme,
} from '@mui/material'
import {
  ContentCopy, WrapText, KeyboardArrowUp, KeyboardArrowDown, MyLocation, ClearAll, HighlightOff,
  Fullscreen, FullscreenExit, AccessTime, FilterListOff, FilterAltOff, ViewColumn, FilterAlt,
  Search, Subject, BookmarkBorder, Bookmark, UnfoldMore, UnfoldLess, Block, Tab, VerticalAlignTop, VerticalAlignBottom,
  Download, StarBorder, HelpOutline, Link as LinkIcon, AltRoute, InsertDriveFile, BorderColor,
} from '@mui/icons-material'
import dayjs, { type Dayjs } from 'dayjs'
import { useTranslation } from 'react-i18next'
import { aimAtRow } from './rawlog/aim'
import { List, useDynamicRowHeight, useListRef, type RowComponentProps } from 'react-window'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { getLogTheme } from '../../utils/logColors'
import type { LogLine, LogLineDensity, LogLineFilter, LogLineMatches, ThreadInfo } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'
import { buildHighlightRegex, type Highlighter } from './rawlog/highlight'
import { LogRow, ROW_HEIGHT, type LogRowView } from './rawlog/LogRow'
import { LineDetailPanel, MIN_DETAIL_HEIGHT } from './rawlog/LineDetailPanel'
import { LogSearchField, type SearchMode } from './rawlog/LogSearchField'
import { TimeRangePopover } from './rawlog/TimeRangePopover'
import { DensityStrip } from './rawlog/DensityStrip'
import { foldLines } from './rawlog/folding'
import { extendWouldDropVisible, useLineWindow, WINDOW_CHUNK } from './rawlog/useLineWindow'
import { computeDeltas, formatLineForCopy } from './rawlog/lineFormat'
import { SavedFiltersMenu } from './rawlog/SavedFiltersMenu'
import { RawLogHelpDialog } from './rawlog/RawLogHelpDialog'
import { buildLineLink, loadBookmarks, saveBookmarks, type FilterValues } from './rawlog/savedFilters'
import { formatDuration } from '../../utils/formatDuration'
import { DEFAULT_VIEW_PREFS, LOG_COLUMN_KEYS, loadViewPrefs, saveViewPrefs, type RawLogViewPrefs } from './rawlog/viewPrefs'

/** Level groups offered as filters; the server folds SEVERE/FATAL into ERROR and WARNING into WARN. */
const LEVEL_GROUPS = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'] as const
const CONTEXT_OPTIONS = [0, 2, 5, 10, 25, 50]
const MIN_VIEWER_HEIGHT = 400
/** Room left for the app bar and the tab strip when the viewer fills the window. */
const VIEWER_CHROME_HEIGHT = 96
const DENSITY_SLICES = 200
/** Rows from either end of what is loaded at which the next chunk is asked for. */
const LOAD_AHEAD_ROWS = 100
const ISO_SECONDS = 'YYYY-MM-DDTHH:mm:ss'

function levelGroup(level: string | null | undefined): string {
  if (!level) return ''
  const upper = level.toUpperCase()
  if (upper === 'SEVERE' || upper === 'FATAL') return 'ERROR'
  if (upper === 'WARNING') return 'WARN'
  return upper
}

function groupLevelCounts(counts: Record<string, number>): Record<string, number> {
  const grouped: Record<string, number> = {}
  for (const group of LEVEL_GROUPS) grouped[group] = 0
  for (const [level, count] of Object.entries(counts)) {
    const group = levelGroup(level)
    if (group) grouped[group] = (grouped[group] ?? 0) + count
  }
  return grouped
}

/** The usual levels in their order, then whatever else the log uses (FINE, NOTICE, CRITICAL…). */
function levelChips(counts: Record<string, number>, active: string[]): string[] {
  const usual = LEVEL_GROUPS as readonly string[]
  const others = Array.from(new Set([...Object.keys(counts), ...active])).filter(l => !usual.includes(l)).sort()
  return [...usual, ...others].filter(level => (counts[level] ?? 0) > 0 || active.includes(level))
}

/** Terms that can stay highlighted at once, each in its own colour. */
const MAX_HIGHLIGHT_TERMS = 4
const HIGHLIGHT_COLORS_DARK = ['rgba(255, 213, 79, 0.4)', 'rgba(77, 150, 255, 0.5)', 'rgba(236, 64, 122, 0.5)', 'rgba(171, 71, 188, 0.55)']
const HIGHLIGHT_COLORS_LIGHT = ['rgba(255, 213, 79, 0.7)', 'rgba(100, 181, 246, 0.6)', 'rgba(244, 143, 177, 0.7)', 'rgba(206, 147, 216, 0.7)']
const NO_DELTAS = new Map<number, number>()

interface HighlightTerm { text: string; slot: number }

interface RequestSpan { fromLine: number; toLine: number; endpoint: string; durationMs: number; sourceFile?: string }

/** A position opened from a link: the line to go to and the filters that were on. */
export interface RawLogLink { line: number | null; file?: string | null; filters: FilterValues | null }

/** True when the element sits in a part of the page that is not being shown (another tab). */
function isHidden(el: Element | null): boolean {
  for (let node = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return true
  }
  return el == null
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Text the user has selected, when it is short enough to search for. */
function usableSelection(): string {
  const sel = window.getSelection()?.toString().trim() ?? ''
  return sel.length >= 2 && sel.length <= 200 && !sel.includes('\n') ? sel : ''
}

interface VirtualRowProps {
  getLine: (index: number) => LogLine | undefined
  dataVersion: object // new ref each time lines change — forces react-window row re-render
  view: LogRowView
  wrap: boolean
}

function VirtualRow({ index, style, getLine, view, wrap }: RowComponentProps<VirtualRowProps>) {
  const line = getLine(index)
  if (!line) return null
  return <LogRow line={line} view={view} wrap={wrap} style={style} />
}

interface RowMenu { x: number; y: number; line: LogLine; selection: string }

export function RawLogTab({ analysisId, initialThread, initialLevel, levelCounts: globalLevelCounts, timeRangeStart, timeRangeEnd, jumpToLine, onJumpComplete, highlightRange, onRangeComplete, link, onLinkConsumed, active = true }: {
  analysisId: string; initialThread?: string; initialLevel?: string | null; levelCounts?: Record<string, number>
  timeRangeStart?: string | null; timeRangeEnd?: string | null
  jumpToLine?: number | null; onJumpComplete?: () => void
  highlightRange?: { from: number; to: number } | null; onRangeComplete?: () => void
  link?: RawLogLink | null; onLinkConsumed?: () => void
  active?: boolean
}) {
  const { t } = useTranslation()
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const lt = useMemo(() => getLogTheme(isDark), [isDark])

  // Lines load in chunks as the user scrolls. `page` is the chunk the loaded stretch starts from:
  // a filter change goes back to chunk 0, a jump goes to the chunk that holds its line.
  const [page, setPage] = useState(0)
  const [windowGen, setWindowGen] = useState(0)
  /** Reloads around a chunk even when it is the one the stretch already started from. */
  const goToChunk = useCallback((chunk: number) => { setPage(chunk); setWindowGen(g => g + 1) }, [])

  // ---- filters ----
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [activeSearch, setActiveSearch] = useState('') // actual value sent to API
  const [searchMode, setSearchMode] = useState<SearchMode>('filter')
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [exclude, setExclude] = useState('')
  const debouncedExclude = useDebouncedValue(exclude, 300)
  const [activeExclude, setActiveExclude] = useState('')
  const [filterLevels, setFilterLevels] = useState<string[]>(initialLevel ? [levelGroup(initialLevel)] : [])
  useEffect(() => { if (initialLevel) { setFilterLevels([levelGroup(initialLevel)]); setPage(0) } }, [initialLevel])
  const [filterThread, setFilterThread] = useState(initialThread ?? '')
  const [threads, setThreads] = useState<ThreadInfo[]>([])
  const [timeFrom, setTimeFrom] = useState<Dayjs | null>(null)
  const [timeTo, setTimeTo] = useState<Dayjs | null>(null)
  // typing a time is debounced; clearing it takes effect at once, so a jump that drops the filters
  // does not first reload with the old range
  const debouncedTimeFrom = useDebouncedValue(timeFrom?.format(ISO_SECONDS) ?? '', 400)
  const debouncedTimeTo = useDebouncedValue(timeTo?.format(ISO_SECONDS) ?? '', 400)
  const timeFromIso = timeFrom ? debouncedTimeFrom : ''
  const timeToIso = timeTo ? debouncedTimeTo : ''
  const [timeAnchor, setTimeAnchor] = useState<HTMLElement | null>(null)
  const [context, setContext] = useState(0)
  const [filterFile, setFilterFile] = useState('')
  /** One API call shown alone: its thread between the request and the response line. */
  const [requestSpan, setRequestSpan] = useState<RequestSpan | null>(null)
  const [savedAnchor, setSavedAnchor] = useState<HTMLElement | null>(null)
  const [exporting, setExporting] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const showNotice = useCallback((text: string) => {
    setNotice(text)
    if (noticeTimeoutRef.current) clearTimeout(noticeTimeoutRef.current)
    noticeTimeoutRef.current = setTimeout(() => setNotice(null), 4000)
  }, [])
  const [pendingLinkLine, setPendingLinkLine] = useState<{ line: number; file: string | null } | null>(null)
  /** Search text of a link that points at a line: finding it must not move away from that line. */
  const linkSearchRef = useRef<string | null>(null)
  /** Search text that arrived in a link as a regular expression, while it is still as it arrived. */
  const [linkedRegex, setLinkedRegex] = useState<string | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const goToLineRef = useRef<HTMLInputElement>(null)

  // ---- view ----
  const [prefs, setPrefs] = useState<RawLogViewPrefs>(loadViewPrefs)
  const updatePrefs = useCallback((change: (p: RawLogViewPrefs) => RawLogViewPrefs) => {
    setPrefs(prev => { const next = change(prev); saveViewPrefs(next); return next })
  }, [])
  const wordWrap = prefs.wrap
  const [columnsAnchor, setColumnsAnchor] = useState<HTMLElement | null>(null)
  const [copySnackbar, setCopySnackbar] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenHeight, setFullscreenHeight] = useState(MIN_VIEWER_HEIGHT)
  const [inlineHeight, setInlineHeight] = useState(500)

  // ---- lines the user pointed at ----
  // A line is identified by its position in the analysis, never by its number: numbers restart in
  // every file of a composed analysis. Numbers are only shown, typed and received from other tabs.
  /** The line another tab (or a link) pointed at: its number for the label, its position once known. */
  const [highlight, setHighlight] = useState<{ line: number; position: number } | null>(null)
  const highlightLine = highlight?.line ?? null
  // bookmarks are kept per analysis in the browser, so they survive a reload
  const [markedLines, setMarkedLines] = useState<Set<number>>(() => loadBookmarks(analysisId))
  const marksOwnerRef = useRef(analysisId)
  useEffect(() => { saveBookmarks(marksOwnerRef.current, markedLines) }, [markedLines])
  const [scrollTarget, setScrollTarget] = useState<number | null>(null)
  const [scrollGen, setScrollGen] = useState(0)
  const [flashLine, setFlashLine] = useState<number | null>(null)
  const [highlightTerms, setHighlightTerms] = useState<HighlightTerm[]>([])
  // lines open in the detail panel: a click replaces the current one, Ctrl/⌘+click adds another
  const [detailTabs, setDetailTabs] = useState<LogLine[]>([])
  const [detailActive, setDetailActive] = useState<number | null>(null)
  const detailLine = detailTabs.find(l => l.position === detailActive) ?? null
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null)
  const [expandedFolds, setExpandedFolds] = useState<Set<number>>(new Set())
  const [density, setDensity] = useState<LogLineDensity | null>(null)

  // ---- find ----
  const [matches, setMatches] = useState<LogLineMatches | null>(null)
  const [matchIdx, setMatchIdx] = useState(-1)
  const [matchesLoading, setMatchesLoading] = useState(false)
  const [findError, setFindError] = useState<string | null>(null)

  const firstVisibleIndexRef = useRef(0)
  const scrollAlignRef = useRef<'center' | 'start'>('center')
  const scrollEndOnReset = useRef(false)
  const loadingRef = useRef(false)
  const visibleRangeRef = useRef({ startIndex: 0, stopIndex: 0 })
  const prevRowsRef = useRef<LogLine[]>([])
  const seenShiftRef = useRef(0)
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const linesRef = useRef<LogLine[]>([])
  /** Lines on screen: what is loaded without the lines hidden inside collapsed folds. */
  const rowsRef = useRef<LogLine[]>([])
  const resolveAbortRef = useRef<AbortController | undefined>(undefined)
  const isFirstMount = useRef(true)
  const listRef = useListRef(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const paginationRef = useRef<HTMLDivElement>(null)

  // Sync debounced search/exclude to active values (normal typing flow)
  useEffect(() => { setActiveSearch(debouncedSearch) }, [debouncedSearch])
  useEffect(() => { setActiveExclude(debouncedExclude) }, [debouncedExclude])

  const clearAllFilters = useCallback(() => {
    setSearch(''); setActiveSearch(''); setExclude(''); setActiveExclude('')
    setFilterLevels([]); setFilterThread('')
    setTimeFrom(null); setTimeTo(null)
    setFilterFile(''); setRequestSpan(null)
  }, [])

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false
    } else {
      setPage(0)
      clearAllFilters()
      setFilterLevels(initialLevel ? [levelGroup(initialLevel)] : [])
      setFilterThread(initialThread ?? '')
      marksOwnerRef.current = analysisId
      setMarkedLines(loadBookmarks(analysisId))
      setHighlight(null)
      setFlashLine(null)
      setScrollTarget(null)
      setHighlightTerms([])
      setDetailTabs([])
      setDetailActive(null)
      setRowMenu(null)
      setExpandedFolds(new Set())
      setDensity(null)
    }
    logService.getThreads(analysisId).then(setThreads).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisId])

  useEffect(() => () => {
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    if (noticeTimeoutRef.current) clearTimeout(noticeTimeoutRef.current)
    resolveAbortRef.current?.abort()
  }, [])

  // The viewer takes the height of the window (minus toolbar and pagination) instead of a fixed box
  useEffect(() => {
    if (!active && !fullscreen) return
    const measure = () => {
      const tbH = toolbarRef.current?.offsetHeight ?? 0
      const pgH = paginationRef.current?.offsetHeight ?? 0
      if (fullscreen) {
        const h = window.innerHeight - tbH - pgH - 4 // 4px for LinearProgress
        if (h > 0) setFullscreenHeight(h)
      } else {
        setInlineHeight(Math.max(MIN_VIEWER_HEIGHT, window.innerHeight - tbH - pgH - VIEWER_CHROME_HEIGHT))
      }
    }
    // Measure after render; retry once if refs aren't mounted yet (fullscreen dialog)
    const raf = requestAnimationFrame(() => { measure(); setTimeout(measure, 50) })
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver !== 'undefined' && toolbarRef.current ? new ResizeObserver(measure) : null
    if (observer && toolbarRef.current) observer.observe(toolbarRef.current)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [fullscreen, active])

  const finding = searchMode === 'find'
  const filterSearch = finding ? '' : activeSearch
  const hasFilters = !!(filterSearch || activeExclude || filterLevels.length > 0 || filterThread || timeFromIso || timeToIso || filterFile || requestSpan)
  const filtersShown = hasFilters || !!(search || exclude || timeFrom || timeTo)

  /** Everything that narrows the list except the search text. */
  const baseFilter = useMemo<LogLineFilter>(() => ({
    thread: filterThread || undefined,
    level: filterLevels.join(',') || undefined,
    exclude: activeExclude || undefined,
    timeFrom: timeFromIso || undefined,
    timeTo: timeToIso || undefined,
    // line numbers restart in every file, so a request's range only means something inside its file
    sourceFile: filterFile || requestSpan?.sourceFile || undefined,
    lineFrom: requestSpan?.fromLine,
    lineTo: requestSpan?.toLine,
  }), [filterThread, filterLevels, activeExclude, timeFromIso, timeToIso, filterFile, requestSpan])

  const lineFilter = useMemo<LogLineFilter>(() => ({
    ...baseFilter,
    ...(filterSearch ? { search: filterSearch, regex, caseSensitive } : {}),
    context: hasFilters ? context : 0,
  }), [baseFilter, filterSearch, regex, caseSensitive, hasFilters, context])

  const win = useLineWindow(
    (chunk, signal) => logService.getLines(analysisId, { ...lineFilter, page: chunk, size: WINDOW_CHUNK, signal }),
    [analysisId, lineFilter], page, windowGen,
  )
  const { lines, total, loading, error: linesError, loadNext, loadPrev } = win
  const winRef = useRef(win)
  winRef.current = win
  loadingRef.current = loading
  /** The line is among the loaded ones and they are not about to be replaced. */
  const isLoaded = useCallback((position: number) =>
    !loadingRef.current && linesRef.current.some(l => l.position === position), [])

  linesRef.current = lines
  const folded = useMemo(() => foldLines(lines, prefs.fold, expandedFolds), [lines, prefs.fold, expandedFolds])
  const rows = folded.rows
  rowsRef.current = rows
  const getLine = useCallback((i: number) => rowsRef.current[i], [])
  // New ref each time rows change — forces react-window row re-render since getLine is stable
  const dataVersion = useMemo(() => ({}), [rows])

  // Wrapped lines have no fixed height: the list measures them, starting over when the rows change
  // Measured heights are kept by row index, and appending lines moves no index: starting over
  // then would shrink every row above the screen to one line and make the view run ahead.
  // They start over only when rows are replaced or renumbered.
  const heightGeneration = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const heightKey = useMemo(() => ++heightGeneration.current, [win.resetCount, win.shiftCount, prefs.fold, expandedFolds, prefs.columns])
  const wrappedRowHeight = useDynamicRowHeight({ defaultRowHeight: ROW_HEIGHT, key: heightKey })

  // A new stretch of lines (filter change, jump to a far chunk) starts at its top, or at its
  // bottom for "go to the last line" — unless a jump is about to scroll to its own line
  useEffect(() => {
    if (win.resetCount === 0) return
    const toEnd = scrollEndOnReset.current
    scrollEndOnReset.current = false
    if (scrollTarget != null) return
    requestAnimationFrame(() => {
      const count = rowsRef.current.length
      if (count > 0) listRef.current?.scrollToRow(toEnd ? { index: count - 1, align: 'end' } : { index: 0, align: 'start' })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win.resetCount])

  // Lines added above the loaded ones push every row down: move the scroll by the same amount
  // so what the user is reading stays where it is
  useLayoutEffect(() => {
    if (win.shiftCount !== seenShiftRef.current) {
      seenShiftRef.current = win.shiftCount
      const oldIdx = firstVisibleIndexRef.current
      const anchor = prevRowsRef.current[oldIdx]?.position
      const idx = anchor == null ? -1 : rows.findIndex(l => l.position === anchor)
      if (idx >= 0 && idx !== oldIdx) {
        const el = listRef.current?.element
        if (!wordWrap && el) el.scrollTop += (idx - oldIdx) * ROW_HEIGHT
        else listRef.current?.scrollToRow({ index: idx, align: 'start' })
        firstVisibleIndexRef.current = idx
      }
    }
    prevRowsRef.current = rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, win.shiftCount])

  /** Asks for the next or previous chunk when the rows on screen are close to an end of what is loaded. */
  const loadMoreIfNeeded = useCallback(() => {
    const { startIndex, stopIndex } = visibleRangeRef.current
    const visible = rowsRef.current
    const first = visible[Math.min(startIndex, visible.length - 1)]?.position ?? 0
    const last = visible[Math.min(stopIndex, visible.length - 1)]?.position ?? first
    // never at the price of the lines being read
    const mayLoad = (direction: 1 | -1) => !extendWouldDropVisible(direction, winRef.current, first, last)
    if (stopIndex >= visible.length - LOAD_AHEAD_ROWS && mayLoad(1)) loadNext()
    if (startIndex <= LOAD_AHEAD_ROWS && mayLoad(-1)) loadPrev()
  }, [loadNext, loadPrev])

  // also after each load: a chunk that is all folded adds no row, so no scroll would ask again
  useEffect(() => {
    if (!loading && !win.loadingMore && rows.length > 0) loadMoreIfNeeded()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, loading, win.loadingMore])

  const stopAimRef = useRef<(() => void) | null>(null)
  const aimFrameRef = useRef<number | null>(null)
  /** Stops the aiming under way, and the one about to start: two would pull the view apart. */
  const cancelAim = useCallback(() => {
    if (aimFrameRef.current != null) { cancelAnimationFrame(aimFrameRef.current); aimFrameRef.current = null }
    stopAimRef.current?.()
    stopAimRef.current = null
  }, [])
  useEffect(() => cancelAim, [cancelAim])

  // Scroll to target line after data loads (works for highlight, bookmark and find navigation)
  const activeScrollTarget = scrollTarget
  useEffect(() => {
    if (activeScrollTarget == null) return
    const idx = rows.findIndex(l => l.position === activeScrollTarget)
    if (idx === -1) {
      // loaded but hidden in a collapsed fold: open it, this effect runs again with the row present
      const owner = folded.owners.get(activeScrollTarget)
      if (owner != null) setExpandedFolds(prev => new Set(prev).add(owner))
      // not among the loaded lines and nothing is on its way: there is nowhere to scroll
      else if (!loading) setScrollTarget(null)
      return
    }
    setScrollTarget(null)
    const align = scrollAlignRef.current
    scrollAlignRef.current = 'center' // reset to default
    cancelAim()
    aimFrameRef.current = requestAnimationFrame(() => {
      aimFrameRef.current = null
      // one scroll does not always land on a wrapped log: see aimAtRow
      stopAimRef.current = aimAtRow({
        indexOf: () => rowsRef.current.findIndex(l => l.position === activeScrollTarget),
        visibleRange: () => visibleRangeRef.current,
        scrollTo: index => listRef.current?.scrollToRow({ index, align }),
      })
    })
    // not in the frame: a cancelled aim must still let the same line be asked for again
    onJumpComplete?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeScrollTarget, scrollGen, rows, wordWrap, loading])

  // Where the errors are along the whole filtered log, for the strip beside the viewer
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    logService.getLineDensity(analysisId, { ...lineFilter, slices: DENSITY_SLICES, signal: controller.signal })
      .then(setDensity)
      .catch((e) => { if ((e as Error)?.name !== 'AbortError') setDensity(null) })
    return () => controller.abort()
  }, [analysisId, lineFilter, active])

  const levelCounts = useMemo(() => {
    if (globalLevelCounts) return groupLevelCounts(globalLevelCounts)
    const counts: Record<string, number> = {}
    for (const line of lines) {
      if (line.level) counts[line.level] = (counts[line.level] ?? 0) + 1
    }
    return groupLevelCounts(counts)
  }, [globalLevelCounts, lines])

  const levelColor = useCallback((level: string | null): string => {
    const colors = lt.levelColors as Record<string, string>
    return colors[levelGroup(level)] ?? lt.levelColors.UNKNOWN
  }, [lt])

  const handleCopyAll = useCallback(async () => {
    // with the columns on screen, so the copy reads like what was being looked at
    const text = linesRef.current.map(l => formatLineForCopy(l, prefs.columns)).join('\n')
    try {
      await copyToClipboard(text)
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
      setCopySnackbar(true)
      copyTimeoutRef.current = setTimeout(() => setCopySnackbar(false), 1500)
    } catch { /* clipboard unavailable */ }
  }, [prefs.columns])

  const toggleMark = useCallback((position: number) => {
    setMarkedLines(prev => {
      const next = new Set(prev)
      if (next.has(position)) next.delete(position)
      else next.add(position)
      return next
    })
  }, [])

  const sortedMarks = useMemo(() => Array.from(markedLines).sort((a, b) => a - b), [markedLines])
  const [currentMarkIdx, setCurrentMarkIdx] = useState(-1)

  // Clamp currentMarkIdx when marks are removed
  useEffect(() => {
    if (currentMarkIdx >= sortedMarks.length) setCurrentMarkIdx(sortedMarks.length - 1)
  }, [sortedMarks.length, currentMarkIdx])

  const aimAt = useCallback((position: number) => {
    setScrollTarget(position)
    setScrollGen(g => g + 1)
    setFlashLine(position)
  }, [])

  /** Shows a line among all the others: drops every filter and scrolls to it. */
  const showUnfiltered = useCallback((position: number) => {
    clearAllFilters()
    // without filters the list is the analysis itself, so the position says which chunk
    goToChunk(Math.floor(position / WINDOW_CHUNK))
    aimAt(position)
  }, [clearAllFilters, goToChunk, aimAt])

  /** Scrolls to a line known by its position, loading its chunk when it is not among the loaded ones. */
  const scrollToPosition = useCallback(async (position: number) => {
    resolveAbortRef.current?.abort()
    if (!isLoaded(position)) {
      if (!hasFilters) {
        goToChunk(Math.floor(position / WINDOW_CHUNK))
      } else {
        const controller = new AbortController()
        resolveAbortRef.current = controller
        try {
          const result = await logService.resolveLinePage(analysisId, {
            ...lineFilter, position, size: WINDOW_CHUNK, signal: controller.signal,
          })
          if (result.found) {
            goToChunk(result.page)
          } else {
            showUnfiltered(position) // the filters hide the line: show it among all the others
            return
          }
        } catch (e) {
          if ((e as Error)?.name !== 'AbortError') showNotice((e as Error)?.message ?? '')
          return
        }
      }
    }
    aimAt(position)
  }, [hasFilters, lineFilter, analysisId, isLoaded, goToChunk, showUnfiltered, showNotice, aimAt])

  /**
   * Scrolls to a line known only by its number — typed, or sent by another tab or a link. Which
   * line that is, and where it sits, is the server's to say: filters move it, the time order of
   * a multi-file analysis moves it, and the number repeats across files (then `file` picks one).
   *
   * @param unfiltered drop the filters first, as jumps from other tabs do
   * @returns the position of the line, or null when there is no such line
   */
  const scrollToLine = useCallback(async (
    targetLine: number, options: { file?: string | null; unfiltered?: boolean; mark?: boolean } = {},
  ): Promise<number | null> => {
    resolveAbortRef.current?.abort()
    const file = options.file || undefined
    const filter = options.unfiltered ? {} : lineFilter
    if (options.unfiltered) clearAllFilters()

    let position: number | null = null
    // loaded and unmistakable: no need to ask
    const loaded = loadingRef.current || options.unfiltered ? [] : linesRef.current.filter(l => l.lineNumber === targetLine && (!file || l.sourceFile === file))
    if (loaded.length === 1) {
      position = loaded[0].position
    } else {
      const controller = new AbortController()
      resolveAbortRef.current = controller
      const locate = (f: LogLineFilter) => logService.resolveLinePage(analysisId, {
        ...f, line: targetLine, lineFile: file, size: WINDOW_CHUNK, signal: controller.signal,
      })
      try {
        let result = await locate(filter)
        if (!result.found && !options.unfiltered && hasFilters) {
          result = await locate({})
          // the filters hide the line: show it among all the others
          if (result.found) clearAllFilters()
        }
        if (!result.found || result.position == null) {
          showNotice(t('logAnalyzer.rawLog.lineNotFound', { line: targetLine.toLocaleString() }))
          return null
        }
        position = result.position
        goToChunk(result.page)
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') showNotice((e as Error)?.message ?? '')
        return null
      }
    }

    if (options.mark) setHighlight({ line: targetLine, position })
    aimAt(position)
    return position
  }, [hasFilters, lineFilter, analysisId, clearAllFilters, goToChunk, showNotice, t, aimAt])

  // A line another tab asked for: shown among all the lines, and kept highlighted
  useEffect(() => {
    if (jumpToLine == null) return
    scrollToLine(jumpToLine, { unfiltered: true, mark: true }).then((position) => { if (position == null) onJumpComplete?.() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToLine])

  // A range another tab asked for: its first line, among all the lines
  useEffect(() => {
    if (highlightRange == null) return
    scrollToLine(highlightRange.from, { unfiltered: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightRange])

  const jumpToNextMark = useCallback(() => {
    if (sortedMarks.length === 0) return
    const nextIdx = currentMarkIdx + 1 >= sortedMarks.length ? 0 : currentMarkIdx + 1
    setCurrentMarkIdx(nextIdx)
    scrollToPosition(sortedMarks[nextIdx])
  }, [sortedMarks, currentMarkIdx, scrollToPosition])

  const jumpToPrevMark = useCallback(() => {
    if (sortedMarks.length === 0) return
    const prevIdx = currentMarkIdx - 1 < 0 ? sortedMarks.length - 1 : currentMarkIdx - 1
    setCurrentMarkIdx(prevIdx)
    scrollToPosition(sortedMarks[prevIdx])
  }, [sortedMarks, currentMarkIdx, scrollToPosition])

  const jumpToHighlight = useCallback(() => {
    if (highlight == null) return
    scrollToPosition(highlight.position)
  }, [highlight, scrollToPosition])

  // ---- find: every line stays, the occurrences are walked one by one ----

  const goToMatch = useCallback((found: LogLineMatches, idx: number) => {
    setMatchIdx(idx)
    // indexes are positions in the filtered list, so the chunk needs no extra request
    if (!isLoaded(found.positions[idx])) goToChunk(Math.floor(found.indexes[idx] / WINDOW_CHUNK))
    aimAt(found.positions[idx])
  }, [isLoaded, goToChunk, aimAt])

  useEffect(() => {
    if (!finding || !activeSearch) {
      setMatches(null); setMatchIdx(-1); setFindError(null); setMatchesLoading(false)
      return
    }
    const controller = new AbortController()
    setMatchesLoading(true)
    logService.findLineMatches(analysisId, { ...lineFilter, regex, caseSensitive, find: activeSearch, signal: controller.signal })
      .then((found) => {
        setMatches(found)
        setFindError(null)
        setMatchesLoading(false)
        if (found.positions.length === 0) { setMatchIdx(-1); return }
        // a link that points at a line brings its search along: stay on the line, the matches
        // are there for whoever asks for the next one
        if (linkSearchRef.current != null && linkSearchRef.current === activeSearch) { setMatchIdx(-1); return }
        // start from what is on screen instead of jumping back to the top of the file
        const top = rowsRef.current[firstVisibleIndexRef.current]?.position ?? 0
        const idx = found.positions.findIndex(position => position >= top)
        goToMatch(found, idx >= 0 ? idx : 0)
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return
        setMatches(null); setMatchIdx(-1); setMatchesLoading(false)
        setFindError((e as Error)?.message ?? null)
      })
    return () => controller.abort()
  }, [analysisId, finding, activeSearch, regex, caseSensitive, lineFilter, goToMatch])

  const stepMatch = useCallback((delta: number) => {
    if (!matches || matches.positions.length === 0) return
    const count = matches.positions.length
    goToMatch(matches, (matchIdx + delta + count) % count)
  }, [matches, matchIdx, goToMatch])

  const goToTime = useCallback(async (time: Dayjs): Promise<boolean> => {
    try {
      const result = await logService.resolveLineAtTime(analysisId, { ...lineFilter, time: time.format(ISO_SECONDS) })
      if (!result.found || result.position == null) return false
      scrollToPosition(result.position)
      return true
    } catch {
      return false
    }
  }, [analysisId, lineFilter, scrollToPosition])

  const handleRowsRendered = useCallback((visibleRows: { startIndex: number; stopIndex: number }) => {
    firstVisibleIndexRef.current = visibleRows.startIndex
    visibleRangeRef.current = visibleRows
    if (!loadingRef.current) loadMoreIfNeeded()
  }, [loadMoreIfNeeded])

  const lastChunk = Math.max(0, Math.floor((total - 1) / WINDOW_CHUNK))
  const goToTop = useCallback(() => {
    if (win.firstChunk === 0) listRef.current?.scrollToRow({ index: 0, align: 'start' })
    else goToChunk(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win.firstChunk, goToChunk])
  const goToBottom = useCallback(() => {
    if (win.lastChunk === lastChunk) {
      if (rowsRef.current.length > 0) listRef.current?.scrollToRow({ index: rowsRef.current.length - 1, align: 'end' })
    } else {
      scrollEndOnReset.current = true
      goToChunk(lastChunk)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win.lastChunk, lastChunk, goToChunk])

  /** Keeps the first visible line in place across a layout change (fullscreen, wrap). */
  const keepPosition = useCallback(() => {
    const visibleLine = rowsRef.current[firstVisibleIndexRef.current]?.position
    if (visibleLine != null) {
      scrollAlignRef.current = 'start'
      setScrollTarget(visibleLine)
      setScrollGen(g => g + 1)
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    setFullscreen(f => !f)
    keepPosition()
  }, [keepPosition])

  /** Adds a term to the highlighted ones, or removes it when it already is; the oldest gives way to a fifth. */
  const toggleHighlight = useCallback((text: string) => {
    if (!text) return
    setHighlightTerms(prev => {
      if (prev.some(term => term.text === text)) return prev.filter(term => term.text !== text)
      const kept = prev.length >= MAX_HIGHLIGHT_TERMS ? prev.slice(1) : prev
      const used = new Set(kept.map(term => term.slot))
      let slot = 0
      while (used.has(slot)) slot++
      return [...kept, { text, slot }]
    })
  }, [])

  const handleLogDoubleClick = useCallback(() => {
    toggleHighlight(usableSelection())
  }, [toggleHighlight])

  useEffect(() => { if (!active) { setRowMenu(null); setTimeAnchor(null); setColumnsAnchor(null); setSavedAnchor(null) } }, [active])

  const toggleFold = useCallback((position: number) => {
    setExpandedFolds(prev => {
      const next = new Set(prev)
      if (next.has(position)) next.delete(position)
      else next.add(position)
      return next
    })
  }, [])

  const foldLabel = useCallback(
    (fold: { count: number; expanded: boolean }) => t(fold.expanded ? 'logAnalyzer.rawLog.fold.collapse' : 'logAnalyzer.rawLog.fold.expand', { count: fold.count }),
    [t],
  )

  const closeDetailTab = useCallback((position: number) => {
    const idx = detailTabs.findIndex(l => l.position === position)
    if (idx === -1) return
    const next = detailTabs.filter(l => l.position !== position)
    setDetailTabs(next)
    // closing the tab on screen moves to its neighbour
    if (position === detailActive) setDetailActive(next.length ? next[Math.min(idx, next.length - 1)].position : null)
  }, [detailTabs, detailActive])

  const openDetail = useCallback((line: LogLine, newTab: boolean) => {
    if (detailTabs.some(l => l.position === line.position)) {
      setDetailActive(line.position)
      return
    }
    setDetailTabs(newTab || detailActive == null
      ? [...detailTabs, line]
      : detailTabs.map(l => (l.position === detailActive ? line : l)))
    setDetailActive(line.position)
  }, [detailTabs, detailActive])

  const selectLine = useCallback((line: LogLine, newTab: boolean) => {
    // a plain click on the line being shown closes it
    if (!newTab && line.position === detailActive) closeDetailTab(line.position)
    else openDetail(line, newTab)
  }, [detailActive, closeDetailTab, openDetail])

  const openRowMenu = useCallback((event: MouseEvent, line: LogLine) => {
    event.preventDefault()
    setRowMenu({ x: event.clientX, y: event.clientY, line, selection: usableSelection() })
  }, [])

  const filterByThread = useCallback((thread: string) => {
    setFilterThread(thread)
    setPage(0)
  }, [])

  const searchFor = useCallback((text: string, mode: SearchMode) => {
    setSearchMode(mode)
    setRegex(false)
    setSearch(text)
    setActiveSearch(text) // bypass debounce
    if (mode === 'filter') setPage(0)
  }, [])

  const excludeText = useCallback((text: string) => {
    const next = exclude.trim() ? `${exclude.trim().replace(/,$/, '')},${text}` : text
    setExclude(next)
    setActiveExclude(next)
    setPage(0)
  }, [exclude])

  const highlightColors = isDark ? HIGHLIGHT_COLORS_DARK : HIGHLIGHT_COLORS_LIGHT

  const currentFilterValues = useCallback((): FilterValues => ({
    search, searchMode, regex, caseSensitive, exclude, levels: filterLevels, thread: filterThread, sourceFile: filterFile,
  }), [search, searchMode, regex, caseSensitive, exclude, filterLevels, filterThread, filterFile])

  /** Replaces the filters with a saved or linked set; what it does not carry (time, request) is cleared. */
  const applyFilterValues = useCallback((v: FilterValues) => {
    clearAllFilters()
    setSearchMode(v.searchMode); setRegex(v.regex); setCaseSensitive(v.caseSensitive)
    setSearch(v.search); setActiveSearch(v.search) // bypass debounce
    setExclude(v.exclude); setActiveExclude(v.exclude)
    setFilterLevels(Array.from(new Set(v.levels.map(levelGroup).filter(Boolean))))
    setFilterThread(v.thread)
    setFilterFile(v.sourceFile)
    setPage(0)
  }, [clearAllFilters])

  // A link carries filters and a line: the filters go on first, the jump waits for their lines
  useEffect(() => {
    if (!link) return
    if (link.filters) {
      applyFilterValues(link.filters)
      setLinkedRegex(link.filters.regex && link.filters.search ? link.filters.search : null)
    }
    if (link.line) {
      setPendingLinkLine({ line: link.line, file: link.file ?? null })
      linkSearchRef.current = link.filters?.searchMode === 'find' ? link.filters.search : null
    }
    onLinkConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link])

  useEffect(() => {
    if (pendingLinkLine == null || loading) return
    setPendingLinkLine(null)
    scrollToLine(pendingLinkLine.line, { file: pendingLinkLine.file, mark: true })
  }, [pendingLinkLine, loading, scrollToLine])

  const showRequest = useCallback(async (line: LogLine) => {
    try {
      const span = await logService.findLineRequest(analysisId, line.lineNumber, line.sourceFile)
      if (!span.found || !span.fromLine || !span.toLine) {
        showNotice(t('logAnalyzer.rawLog.noRequest'))
        return
      }
      clearAllFilters()
      setFilterThread(span.thread ?? '')
      setRequestSpan({ fromLine: span.fromLine, toLine: span.toLine, endpoint: span.endpoint ?? '', durationMs: span.durationMs ?? 0, sourceFile: span.sourceFile ?? undefined })
      setPage(0)
    } catch (e) {
      showNotice((e as Error)?.message ?? t('logAnalyzer.rawLog.noRequest'))
    }
  }, [analysisId, clearAllFilters, showNotice, t])

  const copyLineLink = useCallback(async (line: LogLine) => {
    const url = buildLineLink(`${window.location.origin}${window.location.pathname}`, analysisId, line.lineNumber, currentFilterValues(), line.sourceFile)
    try {
      await copyToClipboard(url)
      showNotice(t('logAnalyzer.rawLog.linkCopied'))
    } catch { /* clipboard unavailable */ }
  }, [analysisId, currentFilterValues, showNotice, t])

  const exportFiltered = useCallback(async () => {
    setExporting(true)
    try {
      downloadBlob(await logService.exportLines(analysisId, lineFilter), 'log-lines.txt')
    } catch (e) {
      showNotice((e as Error)?.message ?? 'Download failed')
    } finally {
      setExporting(false)
    }
  }, [analysisId, lineFilter, showNotice])

  // Ctrl+F find, F3 / Shift+F3 next and previous match, Ctrl+G go to line, Esc closes — only for
  // the viewer on screen (the thread view holds another one)
  useEffect(() => {
    if (!active) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (isHidden(toolbarRef.current)) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setSearchMode('find')
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      } else if (e.key === 'F3') {
        e.preventDefault()
        stepMatch(e.shiftKey ? -1 : 1)
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault()
        goToLineRef.current?.focus()
      } else if (e.key === 'Escape') {
        // a menu or dialog that is open takes the key for itself
        if ((e.target as Element | null)?.closest?.('[role="presentation"], [role="dialog"], [role="menu"]')) return
        if (highlightTerms.length > 0) setHighlightTerms([])
        else if (detailActive != null) closeDetailTab(detailActive)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, stepMatch, highlightTerms.length, detailActive, closeDetailTab])

  const deltas = useMemo(() => (prefs.columns.delta ? computeDeltas(rows) : NO_DELTAS), [rows, prefs.columns.delta])

  const searchHighlightColor = isDark ? 'rgba(255, 109, 0, 0.5)' : 'rgba(255, 145, 0, 0.45)'

  const highlighters = useMemo<Highlighter[]>(() => {
    const list: Highlighter[] = []
    // The server stops a slow expression after 3 seconds; the browser cannot, and would freeze
    // painting it. So one that someone else wrote is filtered by but not painted.
    const untrusted = regex && linkedRegex != null && linkedRegex === activeSearch
    const searchRe = untrusted ? null : buildHighlightRegex(activeSearch, { regex, caseSensitive })
    if (searchRe) list.push({ re: searchRe, color: searchHighlightColor })
    for (const term of highlightTerms) {
      const re = buildHighlightRegex(term.text)
      if (re) list.push({ re, color: highlightColors[term.slot % highlightColors.length] })
    }
    return list
  }, [activeSearch, regex, caseSensitive, linkedRegex, highlightTerms, searchHighlightColor, highlightColors])

  const rowView = useMemo<LogRowView>(() => ({
    columns: prefs.columns, isDark, mutedColor: lt.chipInactive, levelColor, highlighters,
    folds: folded.folds, foldLabel, onToggleFold: toggleFold,
    deltas, warnColor: lt.levelColors.WARN, alertColor: lt.levelColors.ERROR,
    highlightLine: highlight?.position ?? null, flashLine, selectedLine: detailLine?.position ?? null, markedLines, highlightRange,
    onToggleMark: toggleMark, onSelect: selectLine, onContextMenu: openRowMenu,
  }), [prefs.columns, isDark, lt.chipInactive, levelColor, highlighters, folded.folds, foldLabel, toggleFold, deltas, lt.levelColors.WARN, lt.levelColors.ERROR, highlight, flashLine, detailLine, markedLines, highlightRange, toggleMark, selectLine, openRowMenu])

  const rowProps = useMemo<VirtualRowProps>(() => ({ getLine, dataVersion, view: rowView, wrap: wordWrap }), [getLine, dataVersion, rowView, wordWrap])

  const toggleOnColor = isDark ? '#4d96ff' : '#1565c0'
  const viewerHeight = fullscreen ? fullscreenHeight : inlineHeight
  // the panel is dragged freely but always leaves room for some lines above it
  const detailHeight = Math.min(Math.max(MIN_DETAIL_HEIGHT, prefs.detailHeight), Math.max(MIN_DETAIL_HEIGHT, viewerHeight - 120))
  const listHeight = Math.max(120, viewerHeight - (detailLine ? detailHeight : 0))
  const errorText = findError ?? linesError

  const smallInputSx = {
    bgcolor: lt.searchBg, color: lt.searchText,
    '& input::placeholder': { color: lt.searchPlaceholder, opacity: 1 },
    '& .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorder },
    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorderHover },
    '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorderFocus },
  } as const

  const toolbarContent = (
    <Box ref={toolbarRef} sx={{
      bgcolor: lt.toolbarBg,
      px: 1.5, py: 0.75,
      display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center',
      borderBottom: `1px solid ${lt.toolbarBorder}`,
      borderRadius: fullscreen ? 0 : '4px 4px 0 0',
    }}>
      <LogSearchField
        value={search}
        onChange={(value) => { setSearch(value); if (!finding) setPage(0) }}
        mode={searchMode}
        onModeChange={(mode) => { setSearchMode(mode); if (activeSearch) setPage(0) }}
        regex={regex} onRegexChange={(on) => { setRegex(on); if (!finding) setPage(0) }}
        caseSensitive={caseSensitive} onCaseSensitiveChange={(on) => { setCaseSensitive(on); if (!finding) setPage(0) }}
        match={{ current: matchIdx, total: matches?.total ?? 0, loading: matchesLoading }}
        onNext={() => stepMatch(1)} onPrev={() => stepMatch(-1)}
        error={!!errorText}
        inputRef={searchInputRef}
        lt={lt}
      />

      <TextField
        size="small"
        placeholder={t('logAnalyzer.rawLog.exclude')}
        value={exclude}
        onChange={(e) => { setExclude(e.target.value); setPage(0) }}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <FilterListOff sx={{ color: lt.searchPlaceholder, fontSize: 18 }} />
              </InputAdornment>
            ),
            sx: { ...smallInputSx, fontSize: '0.8rem', height: 32 },
          },
        }}
        sx={{ minWidth: 160, maxWidth: 220 }}
      />

      <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
        {levelChips(levelCounts, filterLevels).map((level) => {
          const color = (lt.levelColors as Record<string, string>)[level] ?? lt.levelColors.ERROR
          const isFiltered = filterLevels.includes(level)
          const lit = filterLevels.length === 0 || isFiltered
          return (
            <Chip
              key={level}
              label={`${level} ${(levelCounts[level] ?? 0).toLocaleString()}`}
              size="small"
              onClick={() => {
                setFilterLevels(prev => prev.includes(level) ? prev.filter(l => l !== level) : [...prev, level])
                setPage(0)
              }}
              sx={{
                bgcolor: isFiltered ? color + '22' : 'transparent',
                color: lit ? color : lt.chipInactive,
                borderColor: isFiltered ? color + '88' : lt.chipBorderInactive,
                fontSize: '0.7rem',
                fontFamily: 'monospace',
                height: 24,
                cursor: 'pointer',
                '&:hover': { bgcolor: color + '18' },
              }}
              variant="outlined"
            />
          )
        })}
      </Box>

      <Autocomplete
        size="small"
        sx={{ minWidth: 200, maxWidth: 280 }}
        options={threads}
        getOptionLabel={(th) => `${th.thread} (${th.lineCount.toLocaleString()})`}
        value={threads.find((th) => th.thread === filterThread) ?? null}
        onChange={(_, v) => { setFilterThread(v?.thread ?? ''); setPage(0) }}
        isOptionEqualToValue={(o, v) => o.thread === v.thread}
        renderInput={(params) => <TextField {...params} label={t('logAnalyzer.rawLog.thread')}
          sx={{ '& .MuiInputBase-root': { height: 32, fontSize: '0.8rem' } }} />}
      />

      <Tooltip title={t('logAnalyzer.rawLog.time.button')} arrow>
        <IconButton size="small" onClick={(e) => setTimeAnchor(e.currentTarget)}
          sx={{ color: timeFrom || timeTo ? toggleOnColor : lt.iconColor }}>
          <AccessTime sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={t('logAnalyzer.rawLog.context.tooltip')} arrow placement="top">
        <Select
          size="small"
          value={context}
          disabled={!hasFilters}
          onChange={(e) => { setContext(Number(e.target.value)); setPage(0) }}
          renderValue={(v) => `±${v}`}
          IconComponent={UnfoldMore}
          sx={{
            ...smallInputSx, height: 28, fontSize: '0.72rem', fontFamily: 'monospace',
            color: context > 0 && hasFilters ? toggleOnColor : lt.searchText,
            '& .MuiSelect-select': { py: 0, pl: 1, pr: '22px !important' },
            '& .MuiSelect-icon': { fontSize: 15, right: 3, color: lt.searchPlaceholder },
          }}
        >
          {CONTEXT_OPTIONS.map(n => (
            <MenuItem key={n} value={n} dense>
              {n === 0 ? t('logAnalyzer.rawLog.context.none') : t('logAnalyzer.rawLog.context.lines', { count: n })}
            </MenuItem>
          ))}
        </Select>
      </Tooltip>

      {filtersShown && (
        <Tooltip title={t('logAnalyzer.rawLog.clearFilters')} arrow>
          <IconButton size="small" onClick={() => { clearAllFilters(); setPage(0) }} sx={{ color: lt.iconColor }}>
            <FilterAltOff sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      )}

      {/* Bookmark navigation */}
      {sortedMarks.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, borderLeft: `1px solid ${lt.toolbarBorder}`, pl: 1 }}>
          <Tooltip title={t('logAnalyzer.rawLog.prevMark')} arrow>
            <IconButton size="small" onClick={jumpToPrevMark} sx={{ color: '#00BCD4' }}>
              <KeyboardArrowUp sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
          <Typography variant="caption" sx={{ color: '#00BCD4', fontFamily: 'monospace', fontSize: '0.7rem', minWidth: 30, textAlign: 'center' }}>
            {currentMarkIdx >= 0 ? `${currentMarkIdx + 1}/${sortedMarks.length}` : sortedMarks.length}
          </Typography>
          <Tooltip title={t('logAnalyzer.rawLog.nextMark')} arrow>
            <IconButton size="small" onClick={jumpToNextMark} sx={{ color: '#00BCD4' }}>
              <KeyboardArrowDown sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title={t('logAnalyzer.rawLog.clearMarks')} arrow>
            <IconButton size="small" onClick={() => { setMarkedLines(new Set()); setCurrentMarkIdx(-1); setFlashLine(null) }} sx={{ color: lt.iconColor, ml: 0.25 }}>
              <ClearAll sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        </Box>
      )}

      {/* Jump to highlighted line */}
      {highlightLine != null && (
        <Tooltip title={`${t('logAnalyzer.rawLog.goToHighlight')} L${highlightLine}`} arrow>
          <IconButton size="small" onClick={jumpToHighlight} sx={{ color: '#FF6D00' }}>
            <MyLocation sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      )}

      {/* Clear all highlights */}
      {(highlightLine != null || (highlightRange && highlightRange.from > 0)) && (
        <>
        <Tooltip title={t('logAnalyzer.rawLog.copyHighlighted')} arrow>
          <IconButton size="small" onClick={() => {
            const from = highlightRange?.from ?? highlightLine ?? 0
            const to = highlightRange?.to ?? highlightLine ?? 0
            if (from <= 0) return
            const text = linesRef.current.filter(l => l.lineNumber >= from && l.lineNumber <= to)
              .map(l => `${l.lineNumber}\t${l.message ?? ''}`).join('\n')
            copyToClipboard(text).catch(() => {})
          }} sx={{ color: '#9C27B0' }}>
            <ContentCopy sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title={t('logAnalyzer.rawLog.clearHighlights')} arrow>
          <IconButton size="small" onClick={() => { setHighlight(null); setFlashLine(null); onJumpComplete?.(); onRangeComplete?.() }} sx={{ color: lt.iconColor }}>
            <HighlightOff sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        </>
      )}

      {requestSpan && (
        <Chip size="small" variant="outlined" icon={<AltRoute sx={{ fontSize: 14 }} />}
          label={`${requestSpan.endpoint} · ${formatDuration(requestSpan.durationMs)}`}
          onDelete={() => { setRequestSpan(null); setPage(0) }}
          sx={{ fontFamily: 'monospace', fontSize: '0.7rem', height: 22, maxWidth: 260, color: lt.searchText, borderColor: lt.chipBorderInactive }} />
      )}

      {filterFile && (
        <Chip size="small" variant="outlined" icon={<InsertDriveFile sx={{ fontSize: 13 }} />}
          label={filterFile}
          onDelete={() => { setFilterFile(''); setPage(0) }}
          sx={{ fontFamily: 'monospace', fontSize: '0.7rem', height: 22, maxWidth: 260, color: lt.searchText, borderColor: lt.chipBorderInactive }} />
      )}

      {highlightTerms.map(term => (
        <Chip
          key={term.text}
          label={term.text.length > 30 ? term.text.substring(0, 30) + '…' : term.text}
          size="small"
          onDelete={() => toggleHighlight(term.text)}
          sx={{
            bgcolor: highlightColors[term.slot % highlightColors.length],
            color: isDark ? '#E8ECF1' : '#333',
            fontFamily: 'monospace',
            fontSize: '0.7rem',
            height: 22,
            maxWidth: 200,
            '& .MuiChip-deleteIcon': { color: isDark ? '#E8ECF1' : '#555', fontSize: 16 },
          }}
        />
      ))}

      <Box sx={{ flex: 1 }} />

      <Tooltip title={t('logAnalyzer.rawLog.help.button')} arrow>
        <IconButton size="small" aria-label={t('logAnalyzer.rawLog.help.button')} onClick={() => setHelpOpen(true)} sx={{ color: lt.iconColor }}>
          <HelpOutline sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={t('logAnalyzer.rawLog.savedButton')} arrow>
        <IconButton size="small" onClick={(e) => setSavedAnchor(e.currentTarget)} sx={{ color: lt.iconColor }}>
          <StarBorder sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={t('logAnalyzer.rawLog.columns.title')} arrow>
        <IconButton size="small" onClick={(e) => setColumnsAnchor(e.currentTarget)} sx={{ color: lt.iconColor }}>
          <ViewColumn sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={wordWrap ? t('containers.logs.nowrapLines') : t('containers.logs.wrapLines')} arrow>
        <IconButton size="small" onClick={() => { keepPosition(); updatePrefs(p => ({ ...p, wrap: !p.wrap })) }}
          sx={{ color: wordWrap ? toggleOnColor : lt.iconColor }}>
          <WrapText sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={prefs.fold ? t('logAnalyzer.rawLog.fold.off') : t('logAnalyzer.rawLog.fold.on')} arrow>
        <IconButton size="small" onClick={() => { keepPosition(); updatePrefs(p => ({ ...p, fold: !p.fold })) }}
          sx={{ color: prefs.fold ? toggleOnColor : lt.iconColor }}>
          <UnfoldLess sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={copySnackbar ? t('containers.logs.copied') : t('containers.logs.copyAll')} arrow>
        <IconButton size="small" onClick={handleCopyAll} sx={{ color: lt.iconColor }}>
          <ContentCopy sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>

      <Tooltip title={t('logAnalyzer.rawLog.exportLines')} arrow>
        <span>
          <IconButton size="small" aria-label={t('logAnalyzer.rawLog.exportLines')} onClick={exportFiltered} disabled={exporting || total === 0} sx={{ color: lt.iconColor }}>
            {exporting ? <CircularProgress size={14} sx={{ color: lt.iconColor }} /> : <Download sx={{ fontSize: 18 }} />}
          </IconButton>
        </span>
      </Tooltip>

      <Tooltip title={fullscreen ? t('logAnalyzer.rawLog.exitFullscreen') : t('logAnalyzer.rawLog.fullscreen')} arrow>
        <IconButton size="small" onClick={toggleFullscreen} sx={{ color: lt.iconColor }}>
          {fullscreen ? <FullscreenExit sx={{ fontSize: 18 }} /> : <Fullscreen sx={{ fontSize: 18 }} />}
        </IconButton>
      </Tooltip>

      <TextField
        size="small"
        placeholder={t('logAnalyzer.rawLog.goToLine')}
        inputRef={goToLineRef}
        slotProps={{
          input: { sx: { ...smallInputSx, fontSize: '0.75rem', height: 28, fontFamily: 'monospace' } },
          htmlInput: { inputMode: 'numeric', pattern: '[0-9]*', maxLength: 8 },
        }}
        sx={{ width: 150 }}
        onInput={(e) => {
          const input = e.target as HTMLInputElement
          input.value = input.value.replace(/\D/g, '').slice(0, 8)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const val = Number((e.target as HTMLInputElement).value)
            if (val > 0) {
              scrollToLine(val);
              (e.target as HTMLInputElement).value = ''
            }
          }
        }}
      />

      <Typography variant="caption" sx={{ color: lt.chipInactive, fontFamily: 'monospace', fontSize: '0.7rem' }}>
        {total.toLocaleString()} {t('logAnalyzer.common.lines')}
      </Typography>

      {notice && !errorText && (
        <Typography role="status" variant="caption" sx={{ flexBasis: '100%', color: lt.chipInactive, fontSize: '0.72rem' }}>
          {notice}
        </Typography>
      )}

      {errorText && (
        <Typography variant="caption" sx={{ flexBasis: '100%', color: lt.levelColors.ERROR, fontSize: '0.72rem' }}>
          {errorText}
        </Typography>
      )}
    </Box>
  )

  const logViewerContent = (
    <Box sx={{
      fontFamily: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', monospace",
      fontSize: '0.8rem',
      bgcolor: lt.logViewerBg,
    }}>
      <Box onDoubleClick={handleLogDoubleClick} onWheel={cancelAim} onPointerDown={cancelAim} onKeyDown={cancelAim}>
        {lines.length === 0 && !loading && (
          <Box sx={{ p: 3, textAlign: 'center', color: lt.emptyText }}>
            {t('containers.logs.noResults')}
          </Box>
        )}

        {lines.length > 0 && (
          <Box sx={{ display: 'flex' }}>
            <List
              listRef={listRef}
              rowComponent={VirtualRow}
              rowCount={rows.length}
              rowHeight={wordWrap ? wrappedRowHeight : ROW_HEIGHT}
              rowProps={rowProps}
              overscanCount={20}
              defaultHeight={listHeight}
              onRowsRendered={handleRowsRendered}
              style={{ backgroundColor: lt.logViewerBg, height: listHeight, flex: 1, minWidth: 0 }}
            />
            {density && (
              <DensityStrip
                density={density}
                height={listHeight}
                pageStart={win.firstChunk * WINDOW_CHUNK}
                pageSize={lines.length}
                errorColor={lt.levelColors.ERROR}
                warnColor={lt.levelColors.WARN}
                frameColor={lt.searchText}
                label={t('logAnalyzer.rawLog.density')}
                onPick={scrollToPosition}
              />
            )}
          </Box>
        )}
      </Box>

      {detailLine && (
        <LineDetailPanel
          analysisId={analysisId}
          line={detailLine}
          tabs={detailTabs}
          onSelectTab={setDetailActive}
          onCloseTab={closeDetailTab}
          split={prefs.detailSplit}
          onSplitChange={(on) => updatePrefs(p => ({ ...p, detailSplit: on }))}
          markedLines={markedLines}
          lt={lt}
          levelColor={levelColor}
          height={detailHeight}
          onResize={(h) => setPrefs(p => ({ ...p, detailHeight: Math.min(Math.max(MIN_DETAIL_HEIGHT, Math.round(h)), Math.max(MIN_DETAIL_HEIGHT, viewerHeight - 120)) }))}
          onResizeEnd={() => updatePrefs(p => p)}
          onResetHeight={() => updatePrefs(p => ({ ...p, detailHeight: DEFAULT_VIEW_PREFS.detailHeight }))}
          onGoToLine={scrollToPosition}
          onToggleMark={toggleMark}
          onFilterThread={filterByThread}
        />
      )}
    </Box>
  )

  const loadedFrom = total === 0 ? 0 : win.firstChunk * WINDOW_CHUNK + 1
  const paginationContent = (
    <Box ref={paginationRef} sx={{
      display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1, px: 1.5, height: 32,
      bgcolor: lt.toolbarBg, borderTop: `1px solid ${lt.toolbarBorder}`, borderRadius: fullscreen ? 0 : '0 0 4px 4px',
      color: lt.chipInactive, fontFamily: 'monospace', fontSize: '0.72rem',
    }}>
      {win.loadingMore && <CircularProgress size={12} sx={{ color: lt.chipInactive }} />}
      <span>
        {t('logAnalyzer.rawLog.window.loaded', {
          from: loadedFrom.toLocaleString(),
          to: (total === 0 ? 0 : loadedFrom + lines.length - 1).toLocaleString(),
          total: total.toLocaleString(),
        })}
      </span>
      <Tooltip title={t('logAnalyzer.rawLog.window.top')} arrow>
        <span>
          <IconButton size="small" disabled={total === 0} onClick={goToTop} sx={{ color: lt.iconColor }}>
            <VerticalAlignTop sx={{ fontSize: 17 }} />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title={t('logAnalyzer.rawLog.window.bottom')} arrow>
        <span>
          <IconButton size="small" disabled={total === 0} onClick={goToBottom} sx={{ color: lt.iconColor }}>
            <VerticalAlignBottom sx={{ fontSize: 17 }} />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  )

  const menuLine = rowMenu?.line
  const menuSelection = rowMenu?.selection ?? ''
  const closeMenu = () => setRowMenu(null)
  const menuIcon = { fontSize: 18 } as const

  const overlays = (
    <>
      <TimeRangePopover
        anchorEl={timeAnchor}
        onClose={() => setTimeAnchor(null)}
        timeFrom={timeFrom} timeTo={timeTo}
        onChange={(from, to) => { setTimeFrom(from); setTimeTo(to); setPage(0) }}
        min={timeRangeStart ? dayjs(timeRangeStart) : null}
        max={timeRangeEnd ? dayjs(timeRangeEnd) : null}
        onGoToTime={goToTime}
      />

      <RawLogHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />

      <SavedFiltersMenu
        anchorEl={savedAnchor}
        onClose={() => setSavedAnchor(null)}
        current={currentFilterValues()}
        canSave={!!(search || exclude || filterLevels.length > 0 || filterThread || filterFile)}
        onApply={applyFilterValues}
      />

      <Menu anchorEl={columnsAnchor} open={!!columnsAnchor} onClose={() => setColumnsAnchor(null)}>
        {LOG_COLUMN_KEYS.map(key => (
          <MenuItem key={key} dense onClick={() => { keepPosition(); updatePrefs(p => ({ ...p, columns: { ...p.columns, [key]: !p.columns[key] } })) }}>
            <Checkbox size="small" checked={prefs.columns[key]} sx={{ p: 0, mr: 1 }} />
            <ListItemText>{t(`logAnalyzer.rawLog.columns.${key}`)}</ListItemText>
          </MenuItem>
        ))}
      </Menu>

      <Menu
        open={!!rowMenu}
        onClose={closeMenu}
        anchorReference="anchorPosition"
        anchorPosition={rowMenu ? { top: rowMenu.y, left: rowMenu.x } : undefined}
      >
        {menuLine && [
          <MenuItem key="details" dense onClick={() => { openDetail(menuLine, false); closeMenu() }}>
            <ListItemIcon><Subject sx={menuIcon} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.viewDetails')}</ListItemText>
          </MenuItem>,
          <MenuItem key="detailsTab" dense onClick={() => { openDetail(menuLine, true); closeMenu() }}>
            <ListItemIcon><Tab sx={menuIcon} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.viewDetailsNewTab')}</ListItemText>
          </MenuItem>,
          hasFilters && (
            <MenuItem key="context" dense onClick={() => { showUnfiltered(menuLine.position); closeMenu() }}>
              <ListItemIcon><UnfoldMore sx={menuIcon} /></ListItemIcon>
              <ListItemText>{t('logAnalyzer.rawLog.menu.showInContext')}</ListItemText>
            </MenuItem>
          ),
          <MenuItem key="mark" dense onClick={() => { toggleMark(menuLine.position); closeMenu() }}>
            <ListItemIcon>{markedLines.has(menuLine.position) ? <Bookmark sx={menuIcon} /> : <BookmarkBorder sx={menuIcon} />}</ListItemIcon>
            <ListItemText>{markedLines.has(menuLine.position) ? t('logAnalyzer.rawLog.menu.removeBookmark') : t('logAnalyzer.rawLog.menu.addBookmark')}</ListItemText>
          </MenuItem>,
          <MenuItem key="copyLine" dense onClick={() => { copyToClipboard(formatLineForCopy(menuLine, prefs.columns)).catch(() => {}); closeMenu() }}>
            <ListItemIcon><ContentCopy sx={{ fontSize: 16 }} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.copyLine')}</ListItemText>
          </MenuItem>,
          <MenuItem key="copy" dense onClick={() => { copyToClipboard(menuLine.message ?? '').catch(() => {}); closeMenu() }}>
            <ListItemIcon><ContentCopy sx={{ fontSize: 16 }} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.copyMessage')}</ListItemText>
          </MenuItem>,
          <MenuItem key="copyLink" dense onClick={() => { copyLineLink(menuLine); closeMenu() }}>
            <ListItemIcon><LinkIcon sx={menuIcon} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.copyLink')}</ListItemText>
          </MenuItem>,
          <Divider key="d1" />,
          <MenuItem key="request" dense onClick={() => { showRequest(menuLine); closeMenu() }}>
            <ListItemIcon><AltRoute sx={menuIcon} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.showRequest')}</ListItemText>
          </MenuItem>,
          <MenuItem key="file" dense disabled={!menuLine.sourceFile || menuLine.sourceFile === filterFile}
            onClick={() => { setFilterFile(menuLine.sourceFile); setPage(0); closeMenu() }}>
            <ListItemIcon><InsertDriveFile sx={{ fontSize: 16 }} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.filterFile')}</ListItemText>
          </MenuItem>,
          <MenuItem key="thread" dense disabled={!menuLine.thread || menuLine.thread === filterThread}
            onClick={() => { filterByThread(menuLine.thread!); closeMenu() }}>
            <ListItemIcon><FilterAlt sx={menuIcon} /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.rawLog.menu.filterThread')}</ListItemText>
          </MenuItem>,
          menuSelection ? [
            <MenuItem key="highlight" dense onClick={() => { toggleHighlight(menuSelection); closeMenu() }}>
              <ListItemIcon><BorderColor sx={{ fontSize: 16 }} /></ListItemIcon>
              <ListItemText>{t('logAnalyzer.rawLog.menu.highlightSelection')}</ListItemText>
            </MenuItem>,
            <MenuItem key="find" dense onClick={() => { searchFor(menuSelection, 'find'); closeMenu() }}>
              <ListItemIcon><Search sx={menuIcon} /></ListItemIcon>
              <ListItemText>{t('logAnalyzer.rawLog.menu.findSelection')}</ListItemText>
            </MenuItem>,
            <MenuItem key="filter" dense onClick={() => { searchFor(menuSelection, 'filter'); closeMenu() }}>
              <ListItemIcon><FilterAlt sx={menuIcon} /></ListItemIcon>
              <ListItemText>{t('logAnalyzer.rawLog.menu.filterSelection')}</ListItemText>
            </MenuItem>,
            // the exclude box separates its texts with commas
            <MenuItem key="exclude" dense disabled={menuSelection.includes(',')}
              onClick={() => { excludeText(menuSelection); closeMenu() }}>
              <ListItemIcon><Block sx={menuIcon} /></ListItemIcon>
              <ListItemText>{t('logAnalyzer.rawLog.menu.excludeSelection')}</ListItemText>
            </MenuItem>,
          ] : null,
        ]}
      </Menu>
    </>
  )

  if (fullscreen) {
    return (
      <Dialog fullScreen open onClose={toggleFullscreen} PaperProps={{ sx: { bgcolor: lt.logViewerBg } }}>
        {loading && <LinearProgress />}
        {toolbarContent}
        {logViewerContent}
        {paginationContent}
        {overlays}
      </Dialog>
    )
  }

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 0 }} />}
      {toolbarContent}
      {logViewerContent}
      {paginationContent}
      {overlays}
    </Box>
  )
}
