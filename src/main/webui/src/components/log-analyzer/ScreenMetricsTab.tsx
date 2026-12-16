import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  Alert, Autocomplete, Box, Chip, Collapse, IconButton, LinearProgress, Stack, TextField, Typography,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, TablePagination, TableSortLabel,
  ToggleButton, ToggleButtonGroup, Tooltip, Menu, MenuItem, ListItemIcon, ListItemText,
} from '@mui/material'
import { KeyboardArrowDown, KeyboardArrowUp, QueryStats } from '@mui/icons-material'
import dayjs from 'dayjs'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../../hooks/useTableHeaderTheme'
import { usePaginatedFetch } from '../../hooks/usePaginatedFetch'
import { formatDuration } from '../../utils/formatDuration'
import { formatLogTimestampShort } from '../../utils/format'
import { LineLink } from './LineLink'
import type { ScreenMetric, ScreenMetricGrid, ScreenStat, GridStat } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'

type View = 'screens' | 'grids' | 'events'
type SortDir = 'asc' | 'desc'
type EventSort = 'time' | 'duration' | 'open' | 'data' | 'screen'

const mono = { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }
const sortLabelSx = { color: 'inherit !important', '& .MuiTableSortLabel-icon': { color: 'inherit !important' } }

function durationColor(ms: number): 'default' | 'warning' | 'error' {
  if (ms >= 3000) return 'error'
  if (ms >= 1000) return 'warning'
  return 'default'
}

/** Backend averages are -1 when there was no sample to average. */
function ms(value: number) {
  return value < 0 ? '-' : formatDuration(value)
}

function gridFetchMs(g: ScreenMetricGrid) {
  return g.pages.reduce((sum, p) => sum + Math.max(0, p.ms), 0)
}

function dataMs(m: ScreenMetric) {
  return m.grids.reduce((sum, g) => sum + Math.max(0, g.countMs) + gridFetchMs(g), 0)
}

function useClientSort<T>(rows: T[], initial: keyof T) {
  const [field, setField] = useState<keyof T>(initial)
  const [dir, setDir] = useState<SortDir>('desc')
  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const x = a[field], y = b[field]
    const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    return dir === 'asc' ? cmp : -cmp
  }), [rows, field, dir])
  const toggle = (f: keyof T) => {
    if (f === field) setDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setField(f); setDir(typeof rows[0]?.[f] === 'number' ? 'desc' : 'asc') }
  }
  return { sorted, field, dir, toggle }
}

/** Millisecond precision: chart buckets start at the log's first timestamp, not on a whole second. */
const LOCAL_ISO = 'YYYY-MM-DDTHH:mm:ss.SSS'

/**
 * Mount with `key={analysisId}`: the filters, page and expanded row belong to one analysis.
 */
export function ScreenMetricsTab({ analysisId, onJumpToLine, onViewInsights, truncated = false, initialTimeRange, onTimeRangeConsumed }: {
  analysisId: string
  onJumpToLine?: (line: number) => void
  /** opens Performance Insights for one screen (row context menu) */
  onViewInsights?: (screen: string) => void
  /** the log had more events than the configured limit */
  truncated?: boolean
  /** period (and screen, when the chart was filtered to one) of a Performance Insights bucket to list in the Events view */
  initialTimeRange?: { from: string; to: string; screen?: string } | null
  onTimeRangeConsumed?: () => void
}) {
  const { t } = useTranslation()
  const headerTheme = useTableHeaderTheme()
  const headSx = { bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor, whiteSpace: 'nowrap' } }

  const [view, setView] = useState<View>('screens')
  const [filterAction, setFilterAction] = useState('')
  const [filterUser, setFilterUser] = useState('')
  const [filterScreen, setFilterScreen] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [filters, setFilters] = useState<{ actions: string[]; screens: string[]; users: string[] }>({ actions: [], screens: [], users: [] })
  const [screenStats, setScreenStats] = useState<ScreenStat[]>([])
  const [gridStats, setGridStats] = useState<GridStat[]>([])
  const [statsLoading, setStatsLoading] = useState(false)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(25)
  const [sort, setSort] = useState<EventSort>('time')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [timeRange, setTimeRange] = useState<{ from: string; to: string } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; screen: string } | null>(null)

  useEffect(() => {
    logService.getScreenMetricFilters(analysisId).then(setFilters).catch(() => {})
  }, [analysisId])

  useEffect(() => {
    const controller = new AbortController()
    setStatsLoading(true)
    logService.getScreenMetricStats(analysisId, { action: filterAction || undefined, user: filterUser || undefined, signal: controller.signal })
      .then(res => { setScreenStats(res.screens); setGridStats(res.grids) })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setStatsLoading(false) })
    return () => controller.abort()
  }, [analysisId, filterAction, filterUser])

  useEffect(() => {
    if (!initialTimeRange) return
    // The backend compares against the log's own local timestamps, which carry no zone
    setTimeRange({ from: dayjs(initialTimeRange.from).format(LOCAL_ISO), to: dayjs(initialTimeRange.to).format(LOCAL_ISO) })
    // Show exactly what the bucket counted: its screen if it had one, and none of the filters
    // left over in this tab, which the chart never applied
    setFilterScreen(initialTimeRange.screen ?? '')
    setFilterAction('')
    setFilterUser('')
    setFilterStatus('')
    setSort('duration')
    setSortDir('desc')
    setPage(0)
    setView('events')
    onTimeRangeConsumed?.()
  }, [initialTimeRange, onTimeRangeConsumed])

  const { data: events, total, loading: eventsLoading } = usePaginatedFetch<ScreenMetric>(
    (signal) => logService.getScreenMetrics(analysisId, {
      action: filterAction || undefined,
      user: filterUser || undefined,
      screen: filterScreen || undefined,
      status: filterStatus || undefined,
      timeFrom: timeRange?.from,
      timeTo: timeRange?.to,
      sort, sortDir, page, size: rowsPerPage, signal,
    }),
    [analysisId, filterAction, filterUser, filterScreen, filterStatus, timeRange, sort, sortDir, page, rowsPerPage],
  )

  // Row keys are positions in the current page, so a new page must not inherit an open row
  useEffect(() => { setExpanded(null) }, [events])

  const screens = useClientSort(screenStats, 'avgMs')
  const grids = useClientSort(gridStats, 'avgTotalMs')

  const handleEventSort = (field: EventSort) => {
    if (sort === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSort(field); setSortDir(field === 'time' || field === 'screen' ? 'asc' : 'desc') }
    setPage(0)
  }

  const showScreenEvents = (screen: string) => {
    setFilterScreen(screen)
    setSort('duration')
    setSortDir('desc')
    setPage(0)
    setView('events')
  }

  const openContextMenu = (screen: string) => onViewInsights
    ? (e: React.MouseEvent) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, screen }) }
    : undefined

  const statusOptions = [
    { value: 'ok', label: t('logAnalyzer.screenMetrics.statusOk') },
    { value: 'error', label: t('logAnalyzer.screenMetrics.statusError') },
  ]

  const statHead = <T,>(s: { field: keyof T; dir: SortDir; toggle: (f: keyof T) => void }, field: keyof T, label: string, hint?: string) => (
    <TableCell sortDirection={s.field === field ? s.dir : false} align={field === 'screen' || field === 'grid' ? 'left' : 'right'}>
      <Tooltip title={hint ?? ''} placement="top">
        <TableSortLabel active={s.field === field} direction={s.field === field ? s.dir : 'desc'} onClick={() => s.toggle(field)} sx={sortLabelSx}>
          {label}
        </TableSortLabel>
      </Tooltip>
    </TableCell>
  )

  const eventHead = (field: EventSort, label: string, hint?: string) => (
    <TableCell sortDirection={sort === field ? sortDir : false}>
      <Tooltip title={hint ?? ''} placement="top">
        <TableSortLabel active={sort === field} direction={sort === field ? sortDir : 'asc'} onClick={() => handleEventSort(field)} sx={sortLabelSx}>
          {label}
        </TableSortLabel>
      </Tooltip>
    </TableCell>
  )

  const errorCell = (count: number) => (
    <TableCell align="right">
      {count > 0 ? <Chip size="small" color="error" label={count} /> : <Typography variant="body2" fontSize="0.8rem" color="text.secondary">0</Typography>}
    </TableCell>
  )

  const durationCell = (value: number) => (
    <TableCell align="right">
      {value < 0 ? '-' : <Chip size="small" label={formatDuration(value)} color={durationColor(value)} />}
    </TableCell>
  )

  const plainMs = (value: number) => (
    <TableCell align="right"><Typography variant="body2" fontSize="0.8rem">{ms(value)}</Typography></TableCell>
  )

  return (
    <Box>
      {(view === 'events' ? eventsLoading : statsLoading) && <LinearProgress sx={{ mb: 1 }} />}
      <Typography variant="body2" color="text.secondary" mb={2}>{t('logAnalyzer.screenMetrics.description')}</Typography>
      {truncated && <Alert severity="warning" sx={{ mb: 2 }}>{t('logAnalyzer.screenMetrics.truncated')}</Alert>}
      <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => { if (v) setView(v) }}>
          <ToggleButton value="screens">{t('logAnalyzer.screenMetrics.viewScreens')}</ToggleButton>
          <ToggleButton value="grids">{t('logAnalyzer.screenMetrics.viewGrids')}</ToggleButton>
          <ToggleButton value="events">{t('logAnalyzer.screenMetrics.viewEvents')}</ToggleButton>
        </ToggleButtonGroup>
        <Autocomplete size="small" sx={{ minWidth: 160 }} options={filters.actions} value={filterAction || null}
          onChange={(_, v) => { setFilterAction(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.screenMetrics.action')} />} />
        <Autocomplete size="small" sx={{ minWidth: 180 }} options={filters.users} value={filterUser || null}
          onChange={(_, v) => { setFilterUser(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.screenMetrics.user')} />} />
        {view === 'events' && (
          <>
            <Autocomplete size="small" sx={{ minWidth: 240 }} options={filters.screens} value={filterScreen || null}
              onChange={(_, v) => { setFilterScreen(v ?? ''); setPage(0) }}
              renderInput={(params) => <TextField {...params} label={t('logAnalyzer.screenMetrics.screen')} />} />
            <Autocomplete size="small" sx={{ minWidth: 150 }} options={statusOptions}
              value={statusOptions.find(o => o.value === filterStatus) ?? null}
              onChange={(_, v) => { setFilterStatus(v?.value ?? ''); setPage(0) }}
              getOptionLabel={(o) => o.label} isOptionEqualToValue={(o, v) => o.value === v.value}
              renderInput={(params) => <TextField {...params} label={t('logAnalyzer.screenMetrics.status')} />} />
            {timeRange && (
              <Chip color="primary" variant="outlined" onDelete={() => { setTimeRange(null); setPage(0) }}
                label={`${formatLogTimestampShort(timeRange.from)} — ${formatLogTimestampShort(timeRange.to)}`} />
            )}
          </>
        )}
      </Stack>

      {view === 'screens' && (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={headSx}>
                {statHead(screens, 'screen', t('logAnalyzer.screenMetrics.screen'))}
                {statHead(screens, 'count', t('logAnalyzer.screenMetrics.count'))}
                {statHead(screens, 'errorCount', t('logAnalyzer.screenMetrics.errors'))}
                {statHead(screens, 'avgMs', t('logAnalyzer.screenMetrics.avg'))}
                {statHead(screens, 'p95Ms', 'P95')}
                {statHead(screens, 'maxMs', t('logAnalyzer.screenMetrics.max'))}
                {statHead(screens, 'avgOpenMs', t('logAnalyzer.screenMetrics.avgOpen'), t('logAnalyzer.screenMetrics.openHint'))}
                {statHead(screens, 'avgDataMs', t('logAnalyzer.screenMetrics.avgData'), t('logAnalyzer.screenMetrics.dataHint'))}
                {statHead(screens, 'avgFirstOpenMs', t('logAnalyzer.screenMetrics.avgFirstOpen'), t('logAnalyzer.screenMetrics.firstOpenHint'))}
                {statHead(screens, 'avgReopenMs', t('logAnalyzer.screenMetrics.avgReopen'), t('logAnalyzer.screenMetrics.reopenHint'))}
              </TableRow>
            </TableHead>
            <TableBody>
              {screens.sorted.map(s => (
                <TableRow key={s.screen} hover sx={{ cursor: 'pointer' }} onClick={() => showScreenEvents(s.screen)}
                  onContextMenu={openContextMenu(s.screen)}>
                  <TableCell><Typography variant="body2" sx={mono}>{s.screen}</Typography></TableCell>
                  <TableCell align="right">{s.count}</TableCell>
                  {errorCell(s.errorCount)}
                  {durationCell(s.avgMs)}
                  {durationCell(s.p95Ms)}
                  {durationCell(s.maxMs)}
                  {plainMs(s.avgOpenMs)}
                  {plainMs(s.avgDataMs)}
                  {plainMs(s.avgFirstOpenMs)}
                  {plainMs(s.avgReopenMs)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {view === 'grids' && (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={headSx}>
                {statHead(grids, 'grid', t('logAnalyzer.screenMetrics.grid'))}
                {statHead(grids, 'screen', t('logAnalyzer.screenMetrics.screen'))}
                <TableCell>{t('logAnalyzer.screenMetrics.search')}</TableCell>
                {statHead(grids, 'count', t('logAnalyzer.screenMetrics.count'))}
                {statHead(grids, 'errorCount', t('logAnalyzer.screenMetrics.errors'))}
                {statHead(grids, 'avgCountMs', t('logAnalyzer.screenMetrics.avgCount'), t('logAnalyzer.screenMetrics.countHint'))}
                {statHead(grids, 'avgFetchMs', t('logAnalyzer.screenMetrics.avgFetch'), t('logAnalyzer.screenMetrics.fetchHint'))}
                {statHead(grids, 'avgTotalMs', t('logAnalyzer.screenMetrics.avg'))}
                {statHead(grids, 'p95TotalMs', 'P95')}
                {statHead(grids, 'maxTotalMs', t('logAnalyzer.screenMetrics.max'))}
                {statHead(grids, 'maxTotalRows', t('logAnalyzer.screenMetrics.maxRows'), t('logAnalyzer.screenMetrics.maxRowsHint'))}
              </TableRow>
            </TableHead>
            <TableBody>
              {grids.sorted.map(g => (
                <TableRow key={`${g.screen}/${g.grid}`} hover>
                  <TableCell><Typography variant="body2" sx={mono}>{g.grid}</Typography></TableCell>
                  <TableCell><Typography variant="body2" fontSize="0.8rem">{g.screen}</Typography></TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5}>{g.searchTypes.map(s => <Chip key={s} size="small" variant="outlined" label={s} />)}</Stack>
                  </TableCell>
                  <TableCell align="right">{g.count}</TableCell>
                  {errorCell(g.errorCount)}
                  {plainMs(g.avgCountMs)}
                  {plainMs(g.avgFetchMs)}
                  {durationCell(g.avgTotalMs)}
                  {durationCell(g.p95TotalMs)}
                  {durationCell(g.maxTotalMs)}
                  <TableCell align="right">{g.maxTotalRows.toLocaleString()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {view === 'events' && (
        <>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow sx={headSx}>
                  <TableCell padding="checkbox" />
                  {eventHead('time', t('logAnalyzer.screenMetrics.time'))}
                  <TableCell>{t('logAnalyzer.screenMetrics.action')}</TableCell>
                  {eventHead('screen', t('logAnalyzer.screenMetrics.screen'))}
                  <TableCell>{t('logAnalyzer.screenMetrics.user')}</TableCell>
                  <TableCell>{t('logAnalyzer.screenMetrics.source')}</TableCell>
                  {eventHead('duration', t('logAnalyzer.apiCalls.duration'))}
                  {eventHead('open', t('logAnalyzer.screenMetrics.open'), t('logAnalyzer.screenMetrics.openHint'))}
                  {eventHead('data', t('logAnalyzer.screenMetrics.data'), t('logAnalyzer.screenMetrics.dataHint'))}
                  <TableCell>{t('logAnalyzer.screenMetrics.status')}</TableCell>
                  {onJumpToLine && <TableCell>{t('logAnalyzer.customFields.line')}</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {events.map((m, i) => {
                  // File and line repeat when two uploads with the same file name are merged
                  const key = `${m.sourceFile}-${m.lineNumber}-${i}`
                  const open = expanded === key
                  const failed = !!m.status && m.status.toUpperCase() !== 'OK'
                  return (
                    <Fragment key={key}>
                      <TableRow hover sx={{ cursor: m.grids.length ? 'pointer' : 'default', '& > td': { borderBottom: open ? 'none' : undefined } }}
                        onClick={() => { if (m.grids.length) setExpanded(open ? null : key) }}
                        onContextMenu={openContextMenu(m.screen)}>
                        <TableCell padding="checkbox">
                          {m.grids.length > 0 && <IconButton size="small">{open ? <KeyboardArrowUp fontSize="small" /> : <KeyboardArrowDown fontSize="small" />}</IconButton>}
                        </TableCell>
                        <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{m.timestamp?.replace('T', ' ') ?? '-'}</Typography></TableCell>
                        <TableCell><Chip size="small" variant="outlined" label={m.action} /></TableCell>
                        <TableCell><Typography variant="body2" sx={mono}>{m.screen}</Typography></TableCell>
                        <TableCell><Typography variant="body2" fontSize="0.8rem">{m.user ?? '-'}{m.client ? ` (${m.client})` : ''}</Typography></TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Typography variant="body2" fontSize="0.8rem">{m.openSource ?? '-'}</Typography>
                            {m.firstOpen && <Chip size="small" color="info" variant="outlined" label={t('logAnalyzer.screenMetrics.firstOpen')} />}
                          </Stack>
                        </TableCell>
                        <TableCell><Chip size="small" label={formatDuration(m.durationMs)} color={durationColor(m.durationMs)} /></TableCell>
                        <TableCell><Typography variant="body2" fontSize="0.8rem">{ms(m.openMs)}</Typography></TableCell>
                        <TableCell><Typography variant="body2" fontSize="0.8rem">{m.grids.length ? formatDuration(dataMs(m)) : '-'}</Typography></TableCell>
                        <TableCell><Chip size="small" color={failed ? 'error' : 'success'} variant={failed ? 'filled' : 'outlined'} label={m.status ?? '-'} /></TableCell>
                        {onJumpToLine && <TableCell><LineLink line={m.lineNumber} onClick={onJumpToLine} /></TableCell>}
                      </TableRow>
                      {m.grids.length > 0 && (
                        <TableRow>
                          <TableCell colSpan={onJumpToLine ? 11 : 10} sx={{ py: 0 }}>
                            <Collapse in={open} unmountOnExit>
                              <Table size="small" sx={{ my: 1 }}>
                                <TableHead>
                                  <TableRow>
                                    <TableCell>{t('logAnalyzer.screenMetrics.grid')}</TableCell>
                                    <TableCell>{t('logAnalyzer.screenMetrics.search')}</TableCell>
                                    <TableCell align="right">{t('logAnalyzer.screenMetrics.filters')}</TableCell>
                                    <TableCell align="right">{t('logAnalyzer.screenMetrics.totalRows')}</TableCell>
                                    <TableCell align="right">{t('logAnalyzer.screenMetrics.countQuery')}</TableCell>
                                    <TableCell>{t('logAnalyzer.screenMetrics.pages')}</TableCell>
                                    <TableCell align="right">{t('logAnalyzer.screenMetrics.errors')}</TableCell>
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {m.grids.map((g, gi) => (
                                    <TableRow key={gi}>
                                      <TableCell><Typography variant="body2" sx={mono}>{g.grid}</Typography></TableCell>
                                      <TableCell>{g.search ?? '-'}</TableCell>
                                      <TableCell align="right">{g.filters}</TableCell>
                                      <TableCell align="right">{g.total.toLocaleString()}</TableCell>
                                      <TableCell align="right">{formatDuration(g.countMs)}</TableCell>
                                      <TableCell>
                                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                          {g.pages.map((p, j) => (
                                            <Chip key={j} size="small" variant="outlined" color={durationColor(p.ms)}
                                              label={t('logAnalyzer.screenMetrics.pageLabel', {
                                                offset: p.offset, limit: p.limit, rows: p.rows < 0 ? '?' : p.rows, time: formatDuration(p.ms),
                                              })} />
                                          ))}
                                        </Stack>
                                      </TableCell>
                                      {errorCell(g.errors)}
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </Collapse>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={total} page={page} onPageChange={(_, p) => setPage(p)}
            rowsPerPage={rowsPerPage} onRowsPerPageChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(0) }}
            showFirstButton showLastButton />
        </>
      )}

      {onViewInsights && (
        <Menu open={contextMenu !== null} onClose={() => setContextMenu(null)} anchorReference="anchorPosition"
          anchorPosition={contextMenu ? { top: contextMenu.y, left: contextMenu.x } : undefined}>
          <MenuItem onClick={() => { if (contextMenu) onViewInsights(contextMenu.screen); setContextMenu(null) }}>
            <ListItemIcon><QueryStats fontSize="small" /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.insights.viewPerformance')}</ListItemText>
          </MenuItem>
        </Menu>
      )}
    </Box>
  )
}
