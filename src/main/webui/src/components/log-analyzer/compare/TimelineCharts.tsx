import { useMemo, useState } from 'react'
import { Box, Dialog, FormControlLabel, IconButton, Paper, Stack, Switch, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme } from '@mui/material'
import { Fullscreen, FullscreenExit } from '@mui/icons-material'
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceArea, ResponsiveContainer,
  Tooltip as RechartsTooltip, XAxis, YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { formatDuration } from '../../../utils/formatDuration'
import { dragSelection, formatMinuteOfDay, type MinuteRange, type TimelineRow } from '../../../utils/timeProfileComparison'
import { durationTicks, peakCap, timeTicks } from '../../../utils/chartScale'

export const SIDE_COLORS = { A: '#FF6D00', B: '#00BCD4' }

interface Props {
  rows: TimelineRow[]
  labelA: string
  labelB: string
  /** False when the rows have no P50 or P95 (a single endpoint's slice of the profile). */
  allowP95?: boolean
  /** Window of the day to shade on both charts. */
  highlight?: MinuteRange | null
  /** A stretch of buckets was dragged over on a chart: first and last bucket start, both included. */
  onSelectRange?: (from: number, last: number) => void
}

/** Requests per bucket and response time per bucket, A against B. */
export function TimelineCharts({ rows, labelA, labelB, allowP95 = true, highlight, onSelectRange }: Props) {
  const { t } = useTranslation()
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const [chosenMetric, setMetric] = useState<'avg' | 'p50' | 'p95'>('avg')
  const metric = allowP95 ? chosenMetric : 'avg'
  const nameA = `A: ${labelA}`
  const nameB = `B: ${labelB}`

  // Off unless asked for: a cut peak looks like a real value on the top line.
  const [clipPeaks, setClipPeaks] = useState(false)
  // The chart shown over the whole window, if any. Its switches are the same ones as in the page.
  const [expanded, setExpanded] = useState<'requests' | 'duration' | null>(null)

  const { chartData, yTicks, clipped, canClip } = useMemo(() => {
    const real = rows.map(r => ({
      aMs: metric === 'avg' ? (r.aAvg === null ? null : Math.round(r.aAvg)) : metric === 'p50' ? r.aP50 : r.aP95,
      bMs: metric === 'avg' ? (r.bAvg === null ? null : Math.round(r.bAvg)) : metric === 'p50' ? r.bP50 : r.bP95,
    }))
    const values = real.flatMap(v => [v.aMs, v.bMs]).filter((v): v is number => v !== null)
    const fence = peakCap(values)
    const cap = clipPeaks ? fence : null
    // The axis ends at a round value; a peak beyond it is drawn at the top and keeps its real value.
    const ticks = durationTicks(cap ?? Math.max(0, ...values))
    const top = ticks[ticks.length - 1]
    const clamp = (v: number | null) => v === null ? null : Math.min(v, top)
    let over = 0
    const data = rows.map((r, i) => {
      const { aMs, bMs } = real[i]
      if (aMs !== null && aMs > top) over++
      if (bMs !== null && bMs > top) over++
      return {
        label: r.label,
        // Per-day averages are fractional.
        aCalls: Math.round(r.aCalls * 10) / 10,
        bCalls: Math.round(r.bCalls * 10) / 10,
        aMs: clamp(aMs), bMs: clamp(bMs), aReal: aMs, bReal: bMs,
      }
    })
    return { chartData: data, yTicks: ticks, clipped: over, canClip: fence !== null }
  }, [rows, metric, clipPeaks])

  // Round times at a steady gap, instead of whichever labels happen to fit.
  const xTicks = useMemo(() => timeTicks(rows.map(r => r.minuteOfDay)).map(formatMinuteOfDay), [rows])

  // The shaded band runs from the first to the last bucket inside the window.
  const inside = highlight ? rows.filter(r => r.minuteOfDay >= highlight.from && r.minuteOfDay < highlight.to) : []
  const band = inside.length > 0 && (
    <ReferenceArea x1={inside[0].label} x2={inside[inside.length - 1].label}
      fill={theme.palette.primary.main} fillOpacity={0.12} strokeOpacity={0} />
  )

  // Small dots keep a bucket visible when its neighbours are empty and no line can be drawn to it.
  // A peak cut by the scale sits on the top line like any other point; the tooltip tells what it really was.
  const yTop = yTicks[yTicks.length - 1]
  const dot = (fill: string) => ({ r: 2, fill, strokeWidth: 0 })
  const axisTick = { fontSize: 11, fill: isDark ? '#999' : '#666' }
  const grid = <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#333' : '#eee'} />
  const tooltipStyle = { backgroundColor: isDark ? '#1e1e2e' : '#fff', border: 'none', fontSize: 12 }
  const paperSx = { flex: 1, minWidth: 0, p: 2, border: '1px solid', borderColor: 'divider' }

  const CHART_HEIGHT = 280

  // Dragging across either chart picks the window. The drag is tracked by axis label, which
  // is what the chart reports under the pointer.
  const [drag, setDrag] = useState<{ start: unknown; end: unknown } | null>(null)
  type Pointer = { activeLabel?: unknown }
  const dragHandlers = onSelectRange ? {
    onMouseDown: (e: Pointer) => { if (e?.activeLabel !== undefined) setDrag({ start: e.activeLabel, end: e.activeLabel }) },
    // Only when the pointer reaches another bucket: every update redraws both charts.
    onMouseMove: (e: Pointer) => {
      if (drag && e?.activeLabel !== undefined && e.activeLabel !== drag.end) setDrag({ start: drag.start, end: e.activeLabel })
    },
    onMouseUp: () => {
      const picked = drag && dragSelection(rows, drag.start, drag.end)
      setDrag(null)
      if (picked) onSelectRange(picked.from, picked.last)
    },
    onMouseLeave: () => setDrag(null),
    style: { cursor: 'crosshair', userSelect: 'none' as const },
  } : {}
  const dragBand = drag && drag.start !== drag.end && (
    <ReferenceArea x1={drag.start as string} x2={drag.end as string}
      fill={theme.palette.primary.main} fillOpacity={0.25} strokeOpacity={0} />
  )
  const expandButton = (chart: 'requests' | 'duration') => {
    const label = expanded ? t('logAnalyzer.compare.chartExitFullScreen') : t('logAnalyzer.compare.chartFullScreen')
    return (
      <Tooltip title={label}>
        <IconButton size="small" aria-label={label} onClick={() => setExpanded(expanded ? null : chart)}>
          {expanded ? <FullscreenExit fontSize="small" /> : <Fullscreen fontSize="small" />}
        </IconButton>
      </Tooltip>
    )
  }

  const requestsChart = (height: number) => (
    <>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
        <Typography variant="subtitle2" fontWeight={600}>{t('logAnalyzer.compare.requestsChart')}</Typography>
        {expandButton('requests')}
      </Stack>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={chartData} margin={{ left: 0, right: 10 }} {...dragHandlers}>
          {grid}
          <XAxis dataKey="label" tick={axisTick} ticks={xTicks} interval={0} />
          <YAxis tick={axisTick} allowDecimals={false} />
          <RechartsTooltip contentStyle={tooltipStyle} />
          <Legend />
          {band}
          {dragBand}
          <Bar dataKey="aCalls" name={nameA} fill={SIDE_COLORS.A} />
          <Bar dataKey="bCalls" name={nameB} fill={SIDE_COLORS.B} />
        </BarChart>
      </ResponsiveContainer>
    </>
  )

  const durationChart = (height: number) => (
    <>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
        <Typography variant="subtitle2" fontWeight={600}>{t('logAnalyzer.compare.durationChart')}</Typography>
        <Stack direction="row" alignItems="center" spacing={1}>
          {canClip && (
            <FormControlLabel sx={{ mr: 0 }}
              control={<Switch size="small" checked={clipPeaks} onChange={(_, on) => setClipPeaks(on)} />}
              label={<Typography variant="caption" color="text.secondary">{t('logAnalyzer.compare.clipPeaks')}</Typography>} />
          )}
          {allowP95 && (
            <ToggleButtonGroup size="small" exclusive value={metric} onChange={(_, v) => { if (v) setMetric(v) }}>
              <ToggleButton value="avg" sx={{ textTransform: 'none', py: 0, px: 1 }}>{t('logAnalyzer.compare.metricAvg')}</ToggleButton>
              <ToggleButton value="p50" sx={{ textTransform: 'none', py: 0, px: 1 }}>P50</ToggleButton>
              <ToggleButton value="p95" sx={{ textTransform: 'none', py: 0, px: 1 }}>P95</ToggleButton>
            </ToggleButtonGroup>
          )}
          {expandButton('duration')}
        </Stack>
      </Stack>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={chartData} margin={{ left: 0, right: 10 }} {...dragHandlers}>
          {grid}
          <XAxis dataKey="label" tick={axisTick} ticks={xTicks} interval={0} />
          <YAxis tick={axisTick} tickFormatter={(v: number) => formatDuration(v)} width={60}
            ticks={yTicks} domain={[0, yTop]} />
          <RechartsTooltip contentStyle={tooltipStyle}
            formatter={(v, _name, item) => formatDuration(Number(
              (item?.payload as Record<string, number | null> | undefined)?.[item?.dataKey === 'aMs' ? 'aReal' : 'bReal'] ?? v))} />
          <Legend />
          {band}
          {dragBand}
          <Line type="linear" dataKey="aMs" name={nameA} stroke={SIDE_COLORS.A} strokeWidth={2} dot={dot(SIDE_COLORS.A)} isAnimationActive={false} />
          <Line type="linear" dataKey="bMs" name={nameB} stroke={SIDE_COLORS.B} strokeWidth={2} dot={dot(SIDE_COLORS.B)} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      {clipped > 0 && (
        <Typography variant="caption" color="text.secondary">
          {t('logAnalyzer.compare.clippedHint', { count: clipped })}
        </Typography>
      )}
    </>
  )

  // Room left for the chart once the dialog's padding, title row and legend are taken out.
  const fullHeight = Math.max(CHART_HEIGHT, window.innerHeight - 140)

  return (
    <>
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} mb={onSelectRange ? 0.5 : 2}>
        <Paper elevation={0} sx={paperSx}>{requestsChart(CHART_HEIGHT)}</Paper>
        <Paper elevation={0} sx={paperSx}>{durationChart(CHART_HEIGHT)}</Paper>
      </Stack>
      {onSelectRange && (
        <Typography variant="caption" color="text.secondary" display="block" mb={2}>
          {t('logAnalyzer.compare.chartDragHint')}
        </Typography>
      )}
      <Dialog fullScreen open={expanded !== null} onClose={() => setExpanded(null)}>
        <Box sx={{ p: 3 }}>
          {expanded === 'requests' && requestsChart(fullHeight)}
          {expanded === 'duration' && durationChart(fullHeight)}
        </Box>
      </Dialog>
    </>
  )
}
