import { useMemo, useState } from 'react'
import {
  Alert, Autocomplete, Box, Chip, IconButton, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TableSortLabel, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material'
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts'
import { HelpOutline } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import type { TimeProfile } from '../../../services/logAnalyzerService'
import { useTableHeaderTheme } from '../../../hooks/useTableHeaderTheme'
import { formatDuration } from '../../../utils/formatDuration'
import { stickyTableContainerSx } from '../../../utils/pageLayout'
import {
  SPEED_THRESHOLD_PCT, compareTimeline, endpointNames, formatCalls, restrictToEndpoint, snapRange, usageMix,
  type MinuteRange, type MixRow, type WindowTotals,
} from '../../../utils/timeProfileComparison'
import { TimeComparisonControls, type TimeComparisonControlsProps } from './TimeComparisonControls'
import { formatCallsDelta, formatPct } from './TimelineComparisonTab'
import { SIDE_COLORS, TimelineCharts } from './TimelineCharts'

type SortField = 'endpoint' | 'aCalls' | 'bCalls' | 'callsDelta' | 'aShare' | 'bShare' | 'shareDelta' | 'aAvg' | 'bAvg' | 'avgPct'

const CHART_ROWS = 12

interface Props {
  a: TimeProfile
  b: TimeProfile
  labelA: string
  labelB: string
  controls: TimeComparisonControlsProps
  range: MinuteRange | null
}

function sortValue(row: MixRow, field: SortField): number | string {
  if (field === 'endpoint') return row.endpoint
  // The default order ranks by how much the share moved, in either direction.
  if (field === 'shareDelta') return Math.abs(row.shareDelta)
  return row[field] ?? -Infinity
}

export function UsageMixTab({ a, b, labelA, labelB, controls, range }: Props) {
  const { t } = useTranslation()
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const { theadBg, theadColor, theadSortSx } = useTableHeaderTheme()
  const [sort, setSort] = useState<SortField>('shareDelta')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [chosenEndpoint, setEndpoint] = useState<string | null>(null)
  const [ranking, setRanking] = useState<'share' | 'calls'>('share')

  const mix = useMemo(() => usageMix(a, b, range), [a, b, range])
  // Rarely called endpoints the server grouped into one row to keep the profile small.
  const screens = controls.source === 'screens'
  const itemLabel = screens ? t('logAnalyzer.compare.colScreen') : 'Endpoint'
  const folded = Math.max(a.foldedEndpoints ?? 0, b.foldedEndpoints ?? 0)

  // The list covers the whole profiles, not the window, so a choice survives a change of window.
  const endpointOptions = useMemo(() => endpointNames(a, b), [a, b])
  const endpoint = chosenEndpoint !== null && endpointOptions.includes(chosenEndpoint) ? chosenEndpoint : null

  // Over the whole day, for the chosen endpoint or for everything; the window is only shaded.
  const timeline = useMemo(() => endpoint === null
    ? compareTimeline(a, b)
    : compareTimeline(restrictToEndpoint(a, endpoint), restrictToEndpoint(b, endpoint)),
  [a, b, endpoint])

  const visible = useMemo(
    () => endpoint === null ? mix.rows : mix.rows.filter(r => r.endpoint === endpoint),
    [mix, endpoint])

  const rows = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1
    return [...visible]
      .sort((x, y) => {
        const vx = sortValue(x, sort), vy = sortValue(y, sort)
        if (typeof vx === 'string') return vx.localeCompare(vy as string) * dir
        return ((vx as number) - (vy as number)) * dir
      })
  }, [visible, sort, sortDir])

  const chartData = useMemo(() => visible.slice(0, CHART_ROWS).map(r => ({
    endpoint: r.endpoint.length > 30 ? r.endpoint.substring(0, 28) + '...' : r.endpoint,
    a: Number(r.aShare.toFixed(1)),
    b: Number(r.bShare.toFixed(1)),
  })), [visible])

  // The share chart hides how many calls moved, so this one ranks the rows by that instead.
  const deltaData = useMemo(() => visible
    .filter(r => r.callsDelta !== 0)
    .sort((x, y) => Math.abs(y.callsDelta) - Math.abs(x.callsDelta))
    .slice(0, CHART_ROWS)
    .map(r => ({
      endpoint: r.endpoint.length > 30 ? r.endpoint.substring(0, 28) + '...' : r.endpoint,
      // One series per direction, so each bar, its tooltip line and the legend take the side's colour.
      a: r.callsDelta < 0 ? Number(r.callsDelta.toFixed(1)) : null,
      b: r.callsDelta > 0 ? Number(r.callsDelta.toFixed(1)) : null,
      label: `${formatCallsDelta(r.callsDelta, r.callsPct)} · A ${formatCalls(r.aCalls)} → B ${formatCalls(r.bCalls)}`,
    })), [visible])

  // A side averaged over several days shows calls per day, and its header says so.
  // With no difference in calls there is nothing to rank by it, and the switch is not offered.
  const byCalls = ranking === 'calls' && deltaData.length > 0

  const callsHeader = (side: 'A' | 'B', profile: TimeProfile) =>
    t(profile.averagedDays ? 'logAnalyzer.compare.colCallsPerDay' : 'logAnalyzer.compare.colCalls', { side })

  const handleSort = (field: SortField) => {
    if (sort === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSort(field); setSortDir(field === 'endpoint' ? 'asc' : 'desc') }
  }

  const header = (field: SortField, label: string, align: 'left' | 'right' = 'right') => (
    <TableCell align={align}>
      <TableSortLabel active={sort === field} direction={sort === field ? sortDir : 'desc'}
        onClick={() => handleSort(field)} sx={theadSortSx}>{label}</TableSortLabel>
    </TableCell>
  )

  const statusChip = (r: MixRow) => {
    switch (r.status) {
      case 'new': return <Chip size="small" color="info" label={t('logAnalyzer.compare.mixNew')} />
      case 'gone': return <Chip size="small" color="warning" label={t('logAnalyzer.compare.mixGone')} />
      case 'more': return <Chip size="small" color="primary" label={t('logAnalyzer.compare.mixMore')} />
      case 'less': return <Chip size="small" color="default" label={t('logAnalyzer.compare.mixLess')} />
      default: return <Chip size="small" variant="outlined" label={t('logAnalyzer.compare.similar')} />
    }
  }

  const totals = (side: 'A' | 'B', totalsOf: WindowTotals) => t('logAnalyzer.compare.windowSummary', {
    side, calls: formatCalls(totalsOf.calls),
    avg: totalsOf.avg === null ? '-' : formatDuration(Math.round(totalsOf.avg)),
  })
  const duration = (ms: number | null) => ms === null ? '-' : formatDuration(Math.round(ms))
  const share = (pct: number, calls: number) => calls === 0 ? '-' : `${pct.toFixed(1)}%`
  const avgColor = (pct: number | null) =>
    pct === null ? 'text.secondary' : pct > SPEED_THRESHOLD_PCT ? 'error.main' : pct < -SPEED_THRESHOLD_PCT ? 'success.main' : 'text.secondary'
  const axisTick = { fontSize: 11, fill: isDark ? '#999' : '#666' }

  return (
    <>
      <TimeComparisonControls {...controls} />

      <Stack direction="row" spacing={1.5} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
        <Autocomplete size="small" sx={{ minWidth: 320 }} options={endpointOptions} value={endpoint}
          onChange={(_, v) => setEndpoint(v)}
          renderInput={(params) => <TextField {...params} label={itemLabel} />} />
        <Typography variant="body2" color="text.secondary">{totals('A', mix.a)}</Typography>
        <Typography variant="body2" color="text.secondary">{totals('B', mix.b)}</Typography>
      </Stack>

      {folded > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" mb={1}>
          {t(screens ? 'logAnalyzer.compare.mixFoldedScreens' : 'logAnalyzer.compare.mixFolded', { count: folded })}
        </Typography>
      )}

      <Typography variant="subtitle2" color="text.secondary" mb={1}>
        {endpoint === null
          ? t(screens ? 'logAnalyzer.compare.mixTimelineAllScreens' : 'logAnalyzer.compare.mixTimelineAll')
          : t('logAnalyzer.compare.mixTimelineEndpoint', { endpoint })}
      </Typography>
      <TimelineCharts rows={timeline} labelA={labelA} labelB={labelB} allowP95={endpoint === null} highlight={range}
        onSelectRange={(from, last) => controls.onRangeChange(snapRange({ from, to: last + a.bucketMinutes }, controls.bucketMinutes))} />

      {visible.length === 0 ? (
        <Alert severity="info">{t('logAnalyzer.compare.mixEmpty')}</Alert>
      ) : (
        <>
          {/* One ranking at a time: by share or by number of calls, so the table stays in reach. */}
          <Paper elevation={0} sx={{ p: 2, mb: 2, border: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" alignItems="center" spacing={0.5} mb={1}>
              <Typography variant="subtitle2" fontWeight={600}>
                {t(byCalls ? 'logAnalyzer.compare.deltaChart' : 'logAnalyzer.compare.mixChart')}
              </Typography>
              <Tooltip arrow placement="right-start" slotProps={{ tooltip: { sx: { maxWidth: 460 } } }} title={
                <Box component="ul" sx={{ m: 0, pl: 2, py: 0.5, '& li': { mb: 0.5 } }}>
                  {byCalls ? (
                    <>
                      <li>{t('logAnalyzer.compare.deltaHelpBars')}</li>
                      <li>{t('logAnalyzer.compare.deltaHelpTop', { count: CHART_ROWS })}</li>
                      <li>{t('logAnalyzer.compare.deltaHelpCaution')}</li>
                    </>
                  ) : (
                    <>
                      <li>{t('logAnalyzer.compare.mixHelpShare')}</li>
                      <li>{t('logAnalyzer.compare.mixHelpBars')}</li>
                      <li>{t('logAnalyzer.compare.mixHelpTop', { count: CHART_ROWS })}</li>
                      <li>{t('logAnalyzer.compare.mixHelpWhy')}</li>
                      <li>{t('logAnalyzer.compare.mixHelpCaution')}</li>
                    </>
                  )}
                </Box>
              }>
                <IconButton size="small" aria-label={t(byCalls ? 'logAnalyzer.compare.deltaHelpTitle' : 'logAnalyzer.compare.mixHelpTitle')}>
                  <HelpOutline fontSize="small" />
                </IconButton>
              </Tooltip>
              <Box sx={{ flex: 1 }} />
              {deltaData.length > 0 && (
                <ToggleButtonGroup size="small" exclusive value={byCalls ? 'calls' : 'share'}
                  onChange={(_, v) => { if (v) setRanking(v) }}>
                  <ToggleButton value="share" sx={{ textTransform: 'none', py: 0, px: 1 }}>{t('logAnalyzer.compare.rankShare')}</ToggleButton>
                  <ToggleButton value="calls" sx={{ textTransform: 'none', py: 0, px: 1 }}>{t('logAnalyzer.compare.rankCalls')}</ToggleButton>
                </ToggleButtonGroup>
              )}
            </Stack>
            {byCalls ? (
              <ResponsiveContainer width="100%" height={Math.max(160, deltaData.length * 26 + 50)}>
                <BarChart data={deltaData} layout="vertical" margin={{ left: 10, right: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#333' : '#eee'} />
                  <XAxis type="number" tick={axisTick}
                    tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${formatCalls(v)}`} />
                  <YAxis type="category" dataKey="endpoint" tick={{ ...axisTick, fontSize: 10 }} width={190} />
                  <RechartsTooltip contentStyle={{ backgroundColor: isDark ? '#1e1e2e' : '#fff', border: 'none', fontSize: 12 }}
                    formatter={(_v, _name, item) => [item.payload.label, t('logAnalyzer.compare.colCallsDelta')]} />
                  <ReferenceLine x={0} stroke={isDark ? '#777' : '#999'} />
                  <Legend />
                  <Bar dataKey="a" stackId="delta" name={t('logAnalyzer.compare.deltaLegend', { side: 'A', label: labelA })}
                    fill={SIDE_COLORS.A} radius={[3, 0, 0, 3]} />
                  <Bar dataKey="b" stackId="delta" name={t('logAnalyzer.compare.deltaLegend', { side: 'B', label: labelB })}
                    fill={SIDE_COLORS.B} radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(160, chartData.length * 26 + 50)}>
                <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#333' : '#eee'} />
                  <XAxis type="number" tick={axisTick} tickFormatter={(v: number) => `${v}%`} />
                  <YAxis type="category" dataKey="endpoint" tick={{ ...axisTick, fontSize: 10 }} width={190} />
                  <RechartsTooltip contentStyle={{ backgroundColor: isDark ? '#1e1e2e' : '#fff', border: 'none', fontSize: 12 }}
                    formatter={(v) => `${v}%`} />
                  <Legend />
                  <Bar dataKey="a" name={`A: ${labelA}`} fill={SIDE_COLORS.A} radius={[0, 3, 3, 0]} />
                  <Bar dataKey="b" name={`B: ${labelB}`} fill={SIDE_COLORS.B} radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </Paper>

          <TableContainer sx={stickyTableContainerSx}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow sx={{ '& th': { bgcolor: theadBg, color: theadColor } }}>
                  {header('endpoint', itemLabel, 'left')}
                  {header('aCalls', callsHeader('A', a))}
                  {header('bCalls', callsHeader('B', b))}
                  {header('callsDelta', t('logAnalyzer.compare.colCallsDelta'))}
                  {header('aShare', t('logAnalyzer.compare.colShare', { side: 'A' }))}
                  {header('bShare', t('logAnalyzer.compare.colShare', { side: 'B' }))}
                  {header('shareDelta', t('logAnalyzer.compare.colShareDelta'))}
                  {header('aAvg', t('logAnalyzer.compare.colAvg', { side: 'A' }))}
                  {header('bAvg', t('logAnalyzer.compare.colAvg', { side: 'B' }))}
                  {header('avgPct', 'Δ %')}
                  <TableCell>{t('logAnalyzer.compare.colUsage')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map(r => (
                  <TableRow key={r.endpoint} hover>
                    <TableCell><Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.78rem">{r.endpoint}</Typography></TableCell>
                    <TableCell align="right">{formatCalls(r.aCalls)}</TableCell>
                    <TableCell align="right">{formatCalls(r.bCalls)}</TableCell>
                    <TableCell align="right"><Typography variant="body2" color="text.secondary" fontSize="0.8rem" noWrap>{formatCallsDelta(r.callsDelta, r.callsPct)}</Typography></TableCell>
                    <TableCell align="right">{share(r.aShare, r.aCalls)}</TableCell>
                    <TableCell align="right">{share(r.bShare, r.bCalls)}</TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" fontWeight={600} fontSize="0.8rem"
                        color={r.status === 'similar' ? 'text.secondary' : 'text.primary'}>
                        {`${r.shareDelta > 0 ? '+' : ''}${r.shareDelta.toFixed(1)} pp`}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{duration(r.aAvg)}</TableCell>
                    <TableCell align="right">{duration(r.bAvg)}</TableCell>
                    <TableCell align="right"><Typography variant="body2" color={avgColor(r.avgPct)} fontSize="0.8rem">{formatPct(r.avgPct)}</Typography></TableCell>
                    <TableCell>{statusChip(r)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </>
  )
}
