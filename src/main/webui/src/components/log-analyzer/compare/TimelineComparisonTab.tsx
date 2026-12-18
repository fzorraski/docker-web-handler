import { useMemo, useState } from 'react'
import {
  Alert, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel,
  Tooltip, Typography,
} from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { TimeProfile } from '../../../services/logAnalyzerService'
import { useTableHeaderTheme } from '../../../hooks/useTableHeaderTheme'
import { formatDuration } from '../../../utils/formatDuration'
import { stickyTableContainerSx } from '../../../utils/pageLayout'
import { compareTimeline, formatCalls, snapRange, type MinuteRange, type TimelineRow } from '../../../utils/timeProfileComparison'
import { TimeComparisonControls, type TimeComparisonControlsProps } from './TimeComparisonControls'
import { TimelineCharts } from './TimelineCharts'

export function formatPct(pct: number | null): string {
  return pct === null ? '' : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`
}

/** Difference in calls as an absolute number, with the percentage when there is a base to compare against. */
export function formatCallsDelta(delta: number, pct: number | null): string {
  const absolute = `${delta > 0 ? '+' : ''}${formatCalls(delta)}`
  return pct === null || delta === 0 ? absolute : `${absolute} (${formatPct(pct)})`
}

type SortField = 'minuteOfDay' | 'aCalls' | 'bCalls' | 'callsDelta' | 'aAvg' | 'bAvg' | 'avgPct' | 'aP95' | 'bP95'

interface Props {
  a: TimeProfile
  b: TimeProfile
  labelA: string
  labelB: string
  controls: TimeComparisonControlsProps
  /** Window currently applied to the usage mix, highlighted here. */
  range: MinuteRange | null
  /** A bucket was picked: show which endpoints changed in it. */
  onSelectBucket: (minuteOfDay: number) => void
}

export function TimelineComparisonTab({ a, b, labelA, labelB, controls, range, onSelectBucket }: Props) {
  const { t } = useTranslation()
  const { theadBg, theadColor, theadSortSx } = useTableHeaderTheme()
  const [sort, setSort] = useState<SortField>('minuteOfDay')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  const rows = useMemo(() => compareTimeline(a, b), [a, b])
  // The charts keep the whole day (the window is shaded on them); the table lists the window only.
  const windowRows = useMemo(
    () => range ? rows.filter(r => r.minuteOfDay >= range.from && r.minuteOfDay < range.to) : rows,
    [rows, range])
  const unexplained = windowRows.filter(r => r.unexplained).length
  // The count chip doubles as a filter; it cannot stay on once nothing matches.
  const [chosenOnlyUnexplained, setOnlyUnexplained] = useState(false)
  const onlyUnexplained = chosenOnlyUnexplained && unexplained > 0
  const tableRows = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1
    return (onlyUnexplained ? windowRows.filter(r => r.unexplained) : [...windowRows]).sort((x, y) => {
      const vx = x[sort], vy = y[sort]
      // Buckets with nothing to show in the column go last, whichever the direction.
      if (vx === null || vy === null) return vx === vy ? x.minuteOfDay - y.minuteOfDay : vx === null ? 1 : -1
      return (vx - vy) * dir || x.minuteOfDay - y.minuteOfDay
    })
  }, [windowRows, sort, sortDir, onlyUnexplained])

  // A side averaged over several days shows calls per day, and its header says so.
  const callsHeader = (side: 'A' | 'B', profile: TimeProfile) =>
    t(profile.averagedDays ? 'logAnalyzer.compare.colCallsPerDay' : 'logAnalyzer.compare.colCalls', { side })

  const handleSort = (field: SortField) => {
    if (sort === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    // Time reads best from the start of the day; numbers from the largest.
    else { setSort(field); setSortDir(field === 'minuteOfDay' ? 'asc' : 'desc') }
  }
  const header = (field: SortField, label: string, align: 'left' | 'right' = 'right') => (
    <TableCell align={align} sortDirection={sort === field ? sortDir : false}>
      <TableSortLabel active={sort === field} direction={sort === field ? sortDir : 'desc'}
        onClick={() => handleSort(field)} sx={theadSortSx}>{label}</TableSortLabel>
    </TableCell>
  )

  const loadChip = (r: TimelineRow) => {
    switch (r.load) {
      case 'more': return <Chip size="small" color="warning" label={t('logAnalyzer.compare.loadMore')} />
      case 'less': return <Chip size="small" color="info" label={t('logAnalyzer.compare.loadLess')} />
      case 'same': return <Chip size="small" variant="outlined" label={t('logAnalyzer.compare.loadSame')} />
      case 'onlyA': return <Chip size="small" variant="outlined" label={t('logAnalyzer.compare.loadOnlyA')} />
      case 'onlyB': return <Chip size="small" variant="outlined" label={t('logAnalyzer.compare.loadOnlyB')} />
      default: return null
    }
  }

  const speedChip = (r: TimelineRow) => {
    if (r.unexplained) {
      return (
        <Tooltip title={t('logAnalyzer.compare.unexplainedHint')}>
          <Chip size="small" color="error" label={t('logAnalyzer.compare.unexplained')} />
        </Tooltip>
      )
    }
    switch (r.speed) {
      case 'slower': return <Chip size="small" color="error" variant="outlined" label={`B ${t('logAnalyzer.compare.slower')}`} />
      case 'faster': return <Chip size="small" color="success" label={`B ${t('logAnalyzer.compare.faster')}`} />
      case 'similar': return <Chip size="small" variant="outlined" label={t('logAnalyzer.compare.similar')} />
      default: return null
    }
  }

  const speedColor = (r: TimelineRow) =>
    r.speed === 'slower' ? 'error.main' : r.speed === 'faster' ? 'success.main' : 'text.secondary'
  const duration = (ms: number | null) => ms === null ? '-' : formatDuration(Math.round(ms))

  return (
    <>
      <TimeComparisonControls {...controls} />

      {rows.length === 0 ? (
        <Alert severity="info">{t('logAnalyzer.compare.timeNoCalls')}</Alert>
      ) : (
        <>
          <TimelineCharts rows={rows} labelA={labelA} labelB={labelB} highlight={range}
            // The rows belong to the loaded profiles, which lag behind a bucket width just changed.
            onSelectRange={(from, last) => controls.onRangeChange(snapRange({ from, to: last + a.bucketMinutes }, controls.bucketMinutes))} />

          <Stack direction="row" spacing={2} alignItems="center" mb={1} flexWrap="wrap" useFlexGap>
            {unexplained > 0 && (
              <Tooltip title={t(onlyUnexplained ? 'logAnalyzer.compare.unexplainedShowAll' : 'logAnalyzer.compare.unexplainedShowOnly')}>
                <Chip size="small" color="error" variant={onlyUnexplained ? 'filled' : 'outlined'}
                  label={t('logAnalyzer.compare.unexplainedCount', { count: unexplained })}
                  onClick={() => setOnlyUnexplained(!onlyUnexplained)}
                  onDelete={onlyUnexplained ? () => setOnlyUnexplained(false) : undefined} />
              </Tooltip>
            )}
            <Typography variant="caption" color="text.secondary">{t(controls.source === 'screens' ? 'logAnalyzer.compare.rowHintScreens' : 'logAnalyzer.compare.rowHint')}</Typography>
          </Stack>

          <TableContainer sx={stickyTableContainerSx}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow sx={{ '& th': { bgcolor: theadBg, color: theadColor } }}>
                  {header('minuteOfDay', t('logAnalyzer.compare.colTime'), 'left')}
                  {header('aCalls', callsHeader('A', a))}
                  {header('bCalls', callsHeader('B', b))}
                  {header('callsDelta', t('logAnalyzer.compare.colCallsDelta'))}
                  {header('aAvg', t('logAnalyzer.compare.colAvg', { side: 'A' }))}
                  {header('bAvg', t('logAnalyzer.compare.colAvg', { side: 'B' }))}
                  {header('avgPct', 'Δ %')}
                  {header('aP95', 'A P95')}
                  {header('bP95', 'B P95')}
                  <TableCell>{t('logAnalyzer.compare.colLoad')}</TableCell>
                  <TableCell>{t('logAnalyzer.compare.colSpeed')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {tableRows.map(r => (
                  <TableRow key={r.minuteOfDay} hover sx={{ cursor: 'pointer' }}
                    onClick={() => onSelectBucket(r.minuteOfDay)}>
                    <TableCell><Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.78rem">{r.label}</Typography></TableCell>
                    <TableCell align="right">{formatCalls(r.aCalls)}</TableCell>
                    <TableCell align="right">{formatCalls(r.bCalls)}</TableCell>
                    <TableCell align="right"><Typography variant="body2" color="text.secondary" fontSize="0.8rem" noWrap>{r.load ? formatCallsDelta(r.callsDelta, r.callsPct) : ''}</Typography></TableCell>
                    <TableCell align="right">{duration(r.aAvg)}</TableCell>
                    <TableCell align="right">{duration(r.bAvg)}</TableCell>
                    <TableCell align="right"><Typography variant="body2" color={speedColor(r)} fontWeight={600} fontSize="0.8rem">{r.speed ? formatPct(r.avgPct) : ''}</Typography></TableCell>
                    <TableCell align="right">{duration(r.aP95)}</TableCell>
                    <TableCell align="right">{duration(r.bP95)}</TableCell>
                    <TableCell>{loadChip(r)}</TableCell>
                    <TableCell>{speedChip(r)}</TableCell>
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
