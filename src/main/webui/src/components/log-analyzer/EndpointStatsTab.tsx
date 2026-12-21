import { useState, useEffect, useMemo } from 'react'
import {
  Autocomplete, Box, Typography, Chip, LinearProgress, TextField, Stack,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, TableSortLabel,
  Menu, MenuItem, ListItemIcon, ListItemText,
  Paper, IconButton, Tooltip,
} from '@mui/material'
import { QueryStats, InfoOutlined, Download } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../../hooks/useTableHeaderTheme'
import { formatDuration } from '../../utils/formatDuration'
import type { EndpointFailures, EndpointStats } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'

function durationColor(ms: number): string {
  if (ms < 500) return 'success.main'
  if (ms < 2000) return 'warning.main'
  if (ms < 5000) return '#ed6c02'
  return 'error.main'
}

/** Time spent in an endpoint over the whole log: seconds, minutes or hours, never thousands of minutes. */
export function formatTotalTime(ms: number): string {
  if (ms < 60_000) return formatDuration(Math.round(ms))
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`
  return `${(ms / 3_600_000).toFixed(1)}h`
}

/** Calls x average: what the endpoint cost in total, which neither column shows on its own. */
export function totalTimeMs(s: Pick<EndpointStats, 'callCount' | 'avgDurationMs'>): number {
  return s.callCount * s.avgDurationMs
}

export function formatShare(share: number): string {
  const pct = share * 100
  if (pct > 0 && pct < 0.1) return '<0.1%'
  return `${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`
}

/** "3 of 4574" is not 0%: below one percent the figure says so instead of rounding to nothing. */
export function formatRate(part: number, total: number): string {
  if (total <= 0 || part <= 0) return '0%'
  const pct = (part / total) * 100
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`
}

/** How loud a count should be: nothing below 1%, a warning up to 10%, an error above. */
export function rateSeverity(part: number, total: number): 'none' | 'low' | 'warning' | 'error' {
  if (total <= 0 || part <= 0) return 'none'
  const pct = (part / total) * 100
  if (pct < 1) return 'low'
  return pct <= 10 ? 'warning' : 'error'
}

type SortField = keyof EndpointStats | 'totalTime' | 'failures'

function RateCell({ part, total, tooltip }: { part: number; total: number; tooltip?: string }) {
  const severity = rateSeverity(part, total)
  if (severity === 'none') return <Typography variant="body2" color="text.secondary">0</Typography>
  const label = `${part.toLocaleString()} (${formatRate(part, total)})`
  const content = severity === 'low'
    ? <Typography variant="body2" component="span">{label}</Typography>
    : <Chip size="small" label={label} color={severity} variant={severity === 'warning' ? 'outlined' : 'filled'} />
  return tooltip ? <Tooltip title={tooltip} arrow><span>{content}</span></Tooltip> : content
}

function healthBorderColor(s: EndpointStats): string {
  const slowPercent = s.callCount > 0 ? s.slowCount / s.callCount : 0
  if (slowPercent > 0.3 || s.avgDurationMs >= 5000) return '#d32f2f'
  if (slowPercent > 0.1 || s.avgDurationMs >= 2000) return '#ed6c02'
  if (slowPercent > 0.03 || s.avgDurationMs >= 500) return '#ffc107'
  return '#4caf50'
}

export function EndpointStatsTab({ analysisId, onViewInsights, hasConnectionDelay = false }: { analysisId: string; onViewInsights?: (endpoint: string) => void; hasConnectionDelay?: boolean }) {
  const { t } = useTranslation()
  const headerTheme = useTableHeaderTheme()
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; endpoint: string } | null>(null)

  const [stats, setStats] = useState<EndpointStats[]>([])
  const [sortField, setSortField] = useState<SortField>('callCount')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [filterEndpoint, setFilterEndpoint] = useState('')
  const [loading, setLoading] = useState(false)
  const [failures, setFailures] = useState<Record<string, EndpointFailures>>({})

  useEffect(() => {
    // an answer that arrives after another analysis was chosen must not be shown under it
    let current = true
    setLoading(true)
    logService.getApiStats(analysisId).then(s => { if (current) setStats(s) }).catch(() => {})
      .finally(() => { if (current) setLoading(false) })
    // Optional: the table is complete without it, the column just stays hidden.
    setFailures({})
    setSortField(field => field === 'failures' ? 'callCount' : field)
    logService.getApiStatsFailures(analysisId).then(f => { if (current) setFailures(f) }).catch(() => {})
    return () => { current = false }
  }, [analysisId])

  const hasFailures = useMemo(() => stats.some(s => failures[s.endpoint]), [stats, failures])
  const hasMedian = useMemo(() => stats.some(s => (s.p50DurationMs ?? -1) >= 0), [stats])

  const endpointOptions = useMemo(() => stats.map(s => s.endpoint), [stats])

  const filtered = useMemo(() => {
    if (!filterEndpoint) return stats
    return stats.filter(s => s.endpoint.toLowerCase().includes(filterEndpoint.toLowerCase()))
  }, [stats, filterEndpoint])

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (sortField === 'endpoint') {
        return sortDir === 'desc' ? b.endpoint.localeCompare(a.endpoint) : a.endpoint.localeCompare(b.endpoint)
      }
      const value = (s: EndpointStats) =>
        sortField === 'totalTime' ? totalTimeMs(s)
          : sortField === 'failures' ? failures[s.endpoint]?.noResponse ?? 0
            : (s[sortField] ?? -1) as number
      const av = value(a), bv = value(b)
      return sortDir === 'desc' ? bv - av : av - bv
    })
  }, [filtered, sortField, sortDir, failures])

  // The share is of every endpoint, filtered or not, so filtering does not change what a row says.
  const grandTotalMs = useMemo(() => stats.reduce((sum, s) => sum + totalTimeMs(s), 0), [stats])

  const summary = useMemo(() => {
    const totalCalls = stats.reduce((sum, s) => sum + s.callCount, 0)
    const totalSlow = stats.reduce((sum, s) => sum + s.slowCount, 0)
    const totalSlowConnections = stats.reduce((sum, s) => sum + s.slowConnectionCount, 0)
    const weightedAvg = totalCalls > 0
      ? stats.reduce((sum, s) => sum + s.avgDurationMs * s.callCount, 0) / totalCalls
      : 0
    return { totalCalls, totalSlow, totalSlowConnections, weightedAvg }
  }, [stats])

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortField(field); setSortDir('desc') }
  }

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 1 }} />}

      {/* Summary cards */}
      <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" useFlexGap>
        <Paper elevation={0} sx={{ px: 2, py: 1, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary">{t('logAnalyzer.stats.totalCalls')}</Typography>
          <Typography variant="h6" fontWeight={700}>{summary.totalCalls.toLocaleString()}</Typography>
        </Paper>
        <Paper elevation={0} sx={{ px: 2, py: 1, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary">{t('logAnalyzer.stats.weightedAvg')}</Typography>
          <Typography variant="h6" fontWeight={700} color={durationColor(summary.weightedAvg)}>
            {formatDuration(Math.round(summary.weightedAvg))}
          </Typography>
        </Paper>
        <Paper elevation={0} sx={{ px: 2, py: 1, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary">{t('logAnalyzer.stats.totalTime')}</Typography>
          <Typography variant="h6" fontWeight={700}>{formatTotalTime(grandTotalMs)}</Typography>
        </Paper>
        <Paper elevation={0} sx={{ px: 2, py: 1, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary">{t('logAnalyzer.stats.totalSlow')}</Typography>
          <Typography variant="h6" fontWeight={700} color={summary.totalSlow > 0 ? 'error.main' : 'text.primary'}>
            {summary.totalSlow.toLocaleString()}
          </Typography>
        </Paper>
        {hasConnectionDelay && (
          <Paper elevation={0} sx={{ px: 2, py: 1, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">{t('logAnalyzer.stats.slowConnections')}</Typography>
            <Typography variant="h6" fontWeight={700} color={summary.totalSlowConnections > 0 ? 'error.main' : 'text.primary'}>
              {summary.totalSlowConnections.toLocaleString()}
            </Typography>
          </Paper>
        )}
      </Stack>

      <Stack direction="row" spacing={2} mb={2} alignItems="center">
        <Autocomplete
          size="small"
          sx={{ minWidth: 300 }}
          freeSolo
          options={endpointOptions}
          value={filterEndpoint || null}
          onInputChange={(_, v) => setFilterEndpoint(v ?? '')}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.stats.filterEndpoint')} />}
        />
        <Typography variant="caption" color="text.secondary">
          {sorted.length} / {stats.length}
        </Typography>
      </Stack>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow sx={{ bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor } }}>
              <TableCell>
                <TableSortLabel active={sortField === 'endpoint'} direction={sortField === 'endpoint' ? sortDir : 'asc'} onClick={() => handleSort('endpoint')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.endpoint')}
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">
                <TableSortLabel active={sortField === 'callCount'} direction={sortField === 'callCount' ? sortDir : 'asc'} onClick={() => handleSort('callCount')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.count')}
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">
                <TableSortLabel active={sortField === 'avgDurationMs'} direction={sortField === 'avgDurationMs' ? sortDir : 'asc'} onClick={() => handleSort('avgDurationMs')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.avg')}
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">
                <TableSortLabel active={sortField === 'minDurationMs'} direction={sortField === 'minDurationMs' ? sortDir : 'asc'} onClick={() => handleSort('minDurationMs')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.min')}
                </TableSortLabel>
              </TableCell>
              {hasMedian && (
                <TableCell align="right">
                  <Tooltip title={t('logAnalyzer.stats.p50Help')} arrow>
                    <TableSortLabel active={sortField === 'p50DurationMs'} direction={sortField === 'p50DurationMs' ? sortDir : 'asc'} onClick={() => handleSort('p50DurationMs')} sx={headerTheme.theadSortSx}>
                      P50
                    </TableSortLabel>
                  </Tooltip>
                </TableCell>
              )}
              <TableCell align="right">
                <TableSortLabel active={sortField === 'maxDurationMs'} direction={sortField === 'maxDurationMs' ? sortDir : 'asc'} onClick={() => handleSort('maxDurationMs')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.max')}
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">
                <TableSortLabel active={sortField === 'p95DurationMs'} direction={sortField === 'p95DurationMs' ? sortDir : 'asc'} onClick={() => handleSort('p95DurationMs')} sx={headerTheme.theadSortSx}>
                  P95
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">
                <TableSortLabel active={sortField === 'slowCount'} direction={sortField === 'slowCount' ? sortDir : 'asc'} onClick={() => handleSort('slowCount')} sx={headerTheme.theadSortSx}>
                  {t('logAnalyzer.stats.slow')}
                </TableSortLabel>
              </TableCell>
              {hasFailures && (
                <TableCell align="right">
                  <Tooltip title={t('logAnalyzer.stats.noResponseHelp')} arrow>
                    <TableSortLabel active={sortField === 'failures'} direction={sortField === 'failures' ? sortDir : 'desc'} onClick={() => handleSort('failures')} sx={headerTheme.theadSortSx}>
                      {t('logAnalyzer.stats.noResponse')}
                    </TableSortLabel>
                  </Tooltip>
                </TableCell>
              )}
              {hasConnectionDelay && (
                <TableCell align="right">
                  <TableSortLabel active={sortField === 'avgConnectionDelayMs'} direction={sortField === 'avgConnectionDelayMs' ? sortDir : 'asc'} onClick={() => handleSort('avgConnectionDelayMs')} sx={headerTheme.theadSortSx}>
                    {t('logAnalyzer.stats.avgDelay')}
                  </TableSortLabel>
                </TableCell>
              )}
              {hasConnectionDelay && (
                <TableCell align="right">
                  <TableSortLabel active={sortField === 'slowConnectionCount'} direction={sortField === 'slowConnectionCount' ? sortDir : 'asc'} onClick={() => handleSort('slowConnectionCount')} sx={headerTheme.theadSortSx}>
                    {t('logAnalyzer.stats.slowConn')}
                  </TableSortLabel>
                </TableCell>
              )}
              <TableCell width="14%">
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <TableSortLabel active={sortField === 'totalTime'} direction={sortField === 'totalTime' ? sortDir : 'desc'} onClick={() => handleSort('totalTime')} sx={headerTheme.theadSortSx}>
                    {t('logAnalyzer.stats.totalTime')}
                  </TableSortLabel>
                  <Box sx={{ flex: 1 }} />
                  <Tooltip title={t('logAnalyzer.stats.totalTimeHelp')} arrow placement="left">
                    <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'help' }} />
                  </Tooltip>
                  <Tooltip title={t('logAnalyzer.compare.export')} arrow>
                    <IconButton size="small" onClick={() => window.open(logService.getStatsExportUrl(analysisId))} sx={{ opacity: 0.4, '&:hover': { opacity: 1 } }}>
                      <Download sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {sorted.map((s) => (
              <TableRow key={s.endpoint} hover
                sx={{
                  cursor: onViewInsights ? 'context-menu' : undefined,
                  borderLeft: `3px solid ${healthBorderColor(s)}`,
                  '&:hover .insights-btn': { opacity: 1 },
                }}
                onContextMenu={onViewInsights ? (e) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, endpoint: s.endpoint }) } : undefined}
              >
                <TableCell><Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.8rem">{s.endpoint}</Typography></TableCell>
                <TableCell align="right">{s.callCount.toLocaleString()}</TableCell>
                <TableCell align="right">
                  <Typography variant="body2" color={durationColor(s.avgDurationMs)} fontWeight={500}>
                    {formatDuration(Math.round(s.avgDurationMs))}
                  </Typography>
                </TableCell>
                <TableCell align="right">{formatDuration(s.minDurationMs)}</TableCell>
                {hasMedian && (
                  <TableCell align="right">
                    {(s.p50DurationMs ?? -1) >= 0 ? formatDuration(s.p50DurationMs!) : '—'}
                  </TableCell>
                )}
                <TableCell align="right">{formatDuration(s.maxDurationMs)}</TableCell>
                <TableCell align="right">
                  <Typography variant="body2" color={durationColor(s.p95DurationMs)} fontWeight={500}>
                    {formatDuration(s.p95DurationMs)}
                  </Typography>
                </TableCell>
                <TableCell align="right"><RateCell part={s.slowCount} total={s.callCount} /></TableCell>
                {hasFailures && (
                  <TableCell align="right">
                    {/* a request without a response is not among the calls counted, so the base is both */}
                    <RateCell part={failures[s.endpoint]?.noResponse ?? 0}
                      total={s.callCount + (failures[s.endpoint]?.noResponse ?? 0)}
                      tooltip={failures[s.endpoint]?.http500
                        ? t('logAnalyzer.stats.noResponseHttp500', { count: failures[s.endpoint].http500 })
                        : undefined} />
                  </TableCell>
                )}
                {hasConnectionDelay && (
                  <TableCell align="right">
                    <Typography variant="body2" color={durationColor(s.avgConnectionDelayMs)} fontWeight={500}>
                      {s.avgConnectionDelayMs >= 0 ? formatDuration(Math.round(s.avgConnectionDelayMs)) : '—'}
                    </Typography>
                  </TableCell>
                )}
                {hasConnectionDelay && (
                  <TableCell align="right"><RateCell part={s.slowConnectionCount} total={s.callCount} /></TableCell>
                )}
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" fontWeight={500} noWrap sx={{ minWidth: 52, textAlign: 'right' }}>
                      {formatTotalTime(totalTimeMs(s))}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 44, textAlign: 'right' }}>
                      {grandTotalMs > 0 ? formatShare(totalTimeMs(s) / grandTotalMs) : '—'}
                    </Typography>
                    <Box sx={{ flex: 1 }} />
                    {onViewInsights && (
                      <IconButton
                        size="small"
                        className="insights-btn"
                        onClick={(e) => { e.stopPropagation(); onViewInsights(s.endpoint) }}
                        sx={{ opacity: 0, transition: 'opacity 0.15s', p: 0.25 }}
                      >
                        <QueryStats sx={{ fontSize: 16 }} />
                      </IconButton>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      {onViewInsights && (
        <Menu
          open={contextMenu !== null}
          onClose={() => setContextMenu(null)}
          anchorReference="anchorPosition"
          anchorPosition={contextMenu ? { top: contextMenu.y, left: contextMenu.x } : undefined}
        >
          <MenuItem onClick={() => { if (contextMenu) onViewInsights(contextMenu.endpoint); setContextMenu(null) }}>
            <ListItemIcon><QueryStats fontSize="small" /></ListItemIcon>
            <ListItemText>{t('logAnalyzer.insights.viewPerformance')}</ListItemText>
          </MenuItem>
        </Menu>
      )}
    </Box>
  )
}
