import { Fragment, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useContributePageCommands } from '../utils/paletteRegistry'
import {
  Alert, Autocomplete, Box, Button, Chip, IconButton, LinearProgress, ToggleButton, ToggleButtonGroup, Paper, Stack, Tab, Table, TableHead, TableRow, TableCell, TableBody,
  TableContainer, TableSortLabel, Tabs, TextField, Tooltip, Typography,
  alpha, useTheme,
} from '@mui/material'
import { CloudUpload, Download, SwapHoriz } from '@mui/icons-material'
import { Link, useSearchParams } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, ResponsiveContainer } from 'recharts'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../hooks/useTableHeaderTheme'
import { formatDuration } from '../utils/formatDuration'
import fetchWithAuth from '../services/fetchWithAuth'
import type { AnalysisSummary, EndpointStats, InsightsSource, StatsExport } from '../services/logAnalyzerService'
import * as logService from '../services/logAnalyzerService'
import { pageContainerSx, stickyTableContainerSx } from '../utils/pageLayout'
import { useTimeProfiles } from '../hooks/useTimeProfiles'
import { useNotification } from '../components/NotificationProvider'
import { SPEED_THRESHOLD_PCT, alignFoldedEndpoints, averagePerDay, formatMinuteOfDay, formatRangeEnd, snapRange, type MinuteRange } from '../utils/timeProfileComparison'
import type { TimeComparisonControlsProps } from '../components/log-analyzer/compare/TimeComparisonControls'
import { TimelineComparisonTab } from '../components/log-analyzer/compare/TimelineComparisonTab'
import { UsageMixTab } from '../components/log-analyzer/compare/UsageMixTab'
import { ComparisonInsights } from '../components/log-analyzer/compare/ComparisonInsights'

type CompareTab = 'endpoints' | 'timeline' | 'usageMix'

/** What an analysis id may look like when it arrives in the address. */
const ANALYSIS_ID = /^[A-Za-z0-9_-]{1,64}$/

interface ComparisonRow {
  endpoint: string
  a: EndpointStats | null
  b: EndpointStats | null
  deltaAvg: number
  deltaPct: number
  deltaP95: number
}

export default function StatsComparisonPage() {
  const { t } = useTranslation()
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const { theadBg, theadColor, theadSortSx } = useTableHeaderTheme()
  const { notify } = useNotification()

  const [analyses, setAnalyses] = useState<AnalysisSummary[]>([])
  // Known only after the list answered, so "no analyses" is not claimed while it is still loading.
  const [analysesLoaded, setAnalysesLoaded] = useState(false)
  // A list that could not be read is not an empty list: it gets an error and a retry.
  const [analysesFailed, setAnalysesFailed] = useState(false)
  const [exportA, setExportA] = useState<StatsExport | null>(null)
  const [exportB, setExportB] = useState<StatsExport | null>(null)
  const [sort, setSort] = useState<string>('deltaPct')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [showCharts, setShowCharts] = useState(false)
  const [hideNew, setHideNew] = useState(true)
  const [hideRemoved, setHideRemoved] = useState(true)
  const [hideFaster, setHideFaster] = useState(false)
  const [hideSlower, setHideSlower] = useState(false)
  const [hideSimilar, setHideSimilar] = useState(false)
  const [filterEndpoint, setFilterEndpoint] = useState('')

  // Time-based tabs. A side has an analysis id only when it was loaded from an analysis:
  // an imported file carries totals, not the calls a time profile is built from.
  const [tab, setTab] = useState<CompareTab>('endpoints')
  const [idA, setIdA] = useState<string | null>(null)
  const [idB, setIdB] = useState<string | null>(null)
  const [bucketMinutes, setBucketMinutes] = useState(15)
  const [dayA, setDayA] = useState<string | null>(null)
  const [dayB, setDayB] = useState<string | null>(null)
  const [range, setRange] = useState<MinuteRange | null>(null)
  // Screen metrics can stand in for the API calls on every tab, when a loaded analysis has any.
  const [chosenSource, setChosenSource] = useState<InsightsSource>('api')
  const hasScreenMetrics = analyses.some(x => (x.id === idA || x.id === idB) && x.screenMetricCount > 0)
  const timeSource: InsightsSource = hasScreenMetrics ? chosenSource : 'api'
  const profiles = useTimeProfiles(idA, idB, bucketMinutes, dayA, dayB, tab !== 'endpoints', timeSource)

  // A side that adds several days together is compared as its average day, so three days
  // of traffic do not read as three times the load.
  // Both sides are also made to name the same endpoints, so one grouped on a single side
  // does not read as new or gone.
  const [profileA, profileB] = useMemo(() => {
    if (!profiles.a || !profiles.b) return [null, null]
    return alignFoldedEndpoints(averagePerDay(profiles.a), averagePerDay(profiles.b))
  }, [profiles.a, profiles.b])

  // Two logs of different parts of the day line up nowhere: say so instead of showing empty verdicts.
  const noOverlap = useMemo(() => {
    if (!profileA || !profileB || profileA.buckets.length === 0 || profileB.buckets.length === 0) return null
    const inA = new Set(profileA.buckets.map(x => x.minuteOfDay))
    if (profileB.buckets.some(x => inA.has(x.minuteOfDay))) return null
    const span = (p: typeof profileA) => `${formatMinuteOfDay(p.buckets[0].minuteOfDay)} – ${
      formatRangeEnd(p.buckets[p.buckets.length - 1].minuteOfDay + p.bucketMinutes)}`
    return { a: span(profileA), b: span(profileB) }
  }, [profileA, profileB])

  /** Drops the window when what it was chosen on is replaced, and says so: it would otherwise just vanish. */
  const clearWindow = useCallback(() => {
    if (range) notify(t('logAnalyzer.compare.windowCleared'), 'info')
    setRange(null)
  }, [range, notify, t])

  // Which analysis each side is fetching, so the click is acknowledged before the data arrives.
  const [loadingSource, setLoadingSource] = useState<{ A?: string; B?: string }>({})

  // The address names the two analyses on screen (/compare?a=<id>&b=<id>), so it can be
  // reloaded or sent to someone and shows the same comparison, the same way round.
  const [searchParams, setSearchParams] = useSearchParams()
  // The analysis each side holds or is loading, so the address is not loaded back onto itself.
  const applied = useRef<{ A: string | null; B: string | null }>({ A: null, B: null })
  // The analysis each side really shows.
  const onScreen = useRef<{ A: string | null; B: string | null }>({ A: null, B: null })
  const showInAddress = useCallback((a: string | null, b: string | null) => {
    onScreen.current = { A: a, B: b }
    applied.current = { A: a, B: b }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (a) next.set('a', a); else next.delete('a')
      if (b) next.set('b', b); else next.delete('b')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const setSource = useCallback((target: 'A' | 'B', data: StatsExport | null, analysisId: string | null) => {
    // The window was chosen for the traffic of the old source and may not even exist in the new one.
    clearWindow()
    if (target === 'A') { setExportA(data); setIdA(analysisId); setDayA(null) }
    else { setExportB(data); setIdB(analysisId); setDayB(null) }
    showInAddress(target === 'A' ? analysisId : onScreen.current.A, target === 'B' ? analysisId : onScreen.current.B)
  }, [clearWindow, showInAddress])

  const handleSort = (field: string, defaultDir: 'asc' | 'desc' = 'asc') => {
    if (sort === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSort(field); setSortDir(defaultDir) }
  }

  const loadAnalyses = useCallback(() => {
    setAnalysesFailed(false)
    logService.listAnalyses()
      .then(list => { setAnalyses(list); setAnalysesLoaded(true) })
      .catch(() => setAnalysesFailed(true))
  }, [])
  useEffect(() => { loadAnalyses() }, [loadAnalyses])

  const loadFromAnalysis = useCallback(async (target: 'A' | 'B', id: string) => {
    setLoadingSource(s => ({ ...s, [target]: id }))
    try {
      const res = await fetchWithAuth(logService.getStatsExportUrl(id))
      const data = await res.json() as StatsExport
      if (res.ok === false || !Array.isArray(data?.endpoints)) throw new Error('Invalid response')
      setSource(target, data, id)
    } catch {
      notify(t('logAnalyzer.compare.loadAnalysisFailed'), 'error')
      // An id the address named and that could not be loaded (deleted since) leaves the address.
      showInAddress(onScreen.current.A, onScreen.current.B)
    } finally {
      setLoadingSource(s => ({ ...s, [target]: undefined }))
    }
  }, [setSource, showInAddress, notify, t])

  // Opened from the Log Analyzer or from a shared link: load what the address names and
  // this page does not show yet. Each id is tried once, so a failed one is not asked again.
  const loadLinked = useRef(loadFromAnalysis)
  loadLinked.current = loadFromAnalysis
  useEffect(() => {
    for (const side of ['A', 'B'] as const) {
      const wanted = searchParams.get(side === 'A' ? 'a' : 'b')
      // Anyone can write a link: only something shaped like an analysis id is ever requested.
      if (wanted && ANALYSIS_ID.test(wanted) && wanted !== applied.current[side]) {
        applied.current[side] = wanted
        void loadLinked.current(side, wanted)
      }
    }
  }, [searchParams])

  /**
   * Turns the comparison around: every verdict is stated about B. Each side keeps its day,
   * and the window stays: it is a time of day, the same on both sides.
   */
  const swapSides = () => {
    setExportA(exportB); setExportB(exportA)
    setIdA(idB); setIdB(idA)
    setDayA(dayB); setDayB(dayA)
    showInAddress(idB, idA)
  }

  const loadFile = useCallback((target: 'A' | 'B') => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const text = await file.text()
        const data = JSON.parse(text) as StatsExport
        if (!data.endpoints || !Array.isArray(data.endpoints)) throw new Error('Invalid format')
        setSource(target, data, null)
      } catch {
        notify(t('logAnalyzer.compare.invalidFile', { name: file.name }), 'error')
      }
    }
    input.click()
  }, [setSource, notify, t])

  // Per-screen totals of each analysis, fetched the first time Screens is chosen for it.
  // Each answer is kept under its analysis id, so a request is never repeated or mixed up
  // when the other side changes; a failure is kept too, to be shown with a way to retry.
  const [screenExports, setScreenExports] = useState<Record<string, StatsExport | 'failed'>>({})
  const requestedScreens = useRef(new Set<string>())
  const screens = timeSource === 'screens'
  const loadScreens = useCallback((id: string) => {
    requestedScreens.current.add(id)
    fetchWithAuth(logService.getStatsExportUrl(id, 'screens'))
      .then(async res => {
        const data = await res.json() as StatsExport
        if (res.ok === false || !Array.isArray(data?.endpoints)) throw new Error('Invalid response')
        setScreenExports(s => ({ ...s, [id]: data }))
      })
      .catch(() => setScreenExports(s => ({ ...s, [id]: 'failed' })))
  }, [])
  useEffect(() => {
    if (!screens) return
    for (const id of [idA, idB]) {
      if (id && !requestedScreens.current.has(id)) loadScreens(id)
    }
  }, [screens, idA, idB, loadScreens])

  // What the Endpoints tab compares: the API totals each side was loaded with, or its screens.
  // A side imported from a file has no screens.
  const screensOf = (id: string | null, base: StatsExport | null): StatsExport | null => {
    if (!id) return base && { ...base, endpoints: [] }
    const loaded = screenExports[id]
    return loaded && loaded !== 'failed' ? loaded : null
  }
  const shownA = screens ? screensOf(idA, exportA) : exportA
  const shownB = screens ? screensOf(idB, exportB) : exportB
  const failedScreens = screens ? [idA, idB].filter((id): id is string => !!id && screenExports[id] === 'failed') : []
  const retryScreens = () => {
    setScreenExports(s => Object.fromEntries(Object.entries(s).filter(([id]) => !failedScreens.includes(id))))
    failedScreens.forEach(loadScreens)
  }

  const rows = useMemo<ComparisonRow[]>(() => {
    if (!shownA || !shownB) return []
    const mapA = new Map(shownA.endpoints.map(s => [s.endpoint, s]))
    const mapB = new Map(shownB.endpoints.map(s => [s.endpoint, s]))
    const all = new Set([...mapA.keys(), ...mapB.keys()])
    const result: ComparisonRow[] = []
    for (const ep of all) {
      const a = mapA.get(ep) ?? null
      const b = mapB.get(ep) ?? null
      const deltaAvg = a && b ? b.avgDurationMs - a.avgDurationMs : 0
      const deltaPct = a && b && a.avgDurationMs > 0 ? (deltaAvg / a.avgDurationMs) * 100 : 0
      const deltaP95 = a && b ? b.p95DurationMs - a.p95DurationMs : 0
      result.push({ endpoint: ep, a, b, deltaAvg, deltaPct, deltaP95 })
    }
    return result
  }, [shownA, shownB])

  const sortedRows = useMemo(() => {
    const cmp = (r: ComparisonRow): number | string => {
      switch (sort) {
        case 'endpoint': return r.endpoint
        case 'aCalls': return r.a?.callCount ?? 0
        case 'bCalls': return r.b?.callCount ?? 0
        case 'aAvg': return r.a?.avgDurationMs ?? 0
        case 'bAvg': return r.b?.avgDurationMs ?? 0
        case 'deltaAvg': return r.deltaAvg
        case 'deltaPct': return r.deltaPct
        case 'aP95': return r.a?.p95DurationMs ?? 0
        case 'bP95': return r.b?.p95DurationMs ?? 0
        case 'deltaP95': return r.deltaP95
        default: return r.deltaPct
      }
    }
    return [...rows].sort((a, b) => {
      const va = cmp(a), vb = cmp(b)
      const dir = sortDir === 'asc' ? 1 : -1
      if (typeof va === 'string') return va.localeCompare(vb as string) * dir
      return ((va as number) - (vb as number)) * dir
    })
  }, [rows, sort, sortDir])

  const endpointOptions = useMemo(() => rows.map(r => r.endpoint).sort(), [rows])

  const filteredRows = useMemo(() => {
    return sortedRows.filter(r => {
      if (filterEndpoint && r.endpoint !== filterEndpoint) return false
      if (!r.a && hideNew) return false
      if (!r.b && hideRemoved) return false
      if (r.a && r.b) {
        if (hideFaster && r.deltaPct < -SPEED_THRESHOLD_PCT) return false
        if (hideSlower && r.deltaPct > SPEED_THRESHOLD_PCT) return false
        if (hideSimilar && r.deltaPct >= -SPEED_THRESHOLD_PCT && r.deltaPct <= SPEED_THRESHOLD_PCT) return false
      }
      return true
    })
  }, [sortedRows, filterEndpoint, hideFaster, hideSlower, hideNew, hideRemoved, hideSimilar])

  const summary = useMemo(() => {
    let faster = 0, slower = 0, similar = 0, newCount = 0, removedCount = 0
    for (const r of rows) {
      if (!r.a) { newCount++; continue }
      if (!r.b) { removedCount++; continue }
      if (r.deltaPct < -SPEED_THRESHOLD_PCT) faster++
      else if (r.deltaPct > SPEED_THRESHOLD_PCT) slower++
      else similar++
    }
    return { faster, slower, similar, newCount, removedCount, total: rows.length }
  }, [rows])

  const insights = useMemo(() => {
    if (!shownA || !shownB) return null
    const a = shownA.endpoints, b = shownB.endpoints
    const totalCallsA = a.reduce((s, e) => s + e.callCount, 0)
    const totalCallsB = b.reduce((s, e) => s + e.callCount, 0)
    const weightedAvgA = totalCallsA > 0 ? a.reduce((s, e) => s + e.avgDurationMs * e.callCount, 0) / totalCallsA : 0
    const weightedAvgB = totalCallsB > 0 ? b.reduce((s, e) => s + e.avgDurationMs * e.callCount, 0) / totalCallsB : 0
    const totalSlowA = a.reduce((s, e) => s + e.slowCount, 0)
    const totalSlowB = b.reduce((s, e) => s + e.slowCount, 0)
    const maxAvgA = a.reduce((m, e) => e.avgDurationMs > m.avgDurationMs ? e : m, a[0])
    const maxAvgB = b.reduce((m, e) => e.avgDurationMs > m.avgDurationMs ? e : m, b[0])
    const maxP95A = a.reduce((m, e) => e.p95DurationMs > m.p95DurationMs ? e : m, a[0])
    const maxP95B = b.reduce((m, e) => e.p95DurationMs > m.p95DurationMs ? e : m, b[0])
    return {
      totalCallsA, totalCallsB,
      weightedAvgA, weightedAvgB,
      totalSlowA, totalSlowB,
      endpointsA: a.length, endpointsB: b.length,
      maxAvgA, maxAvgB, maxP95A, maxP95B,
    }
  }, [shownA, shownB])

  const chartData = useMemo(() => {
    if (!rows.length) return []
    // Top 15 endpoints by highest avg between A and B, only where both exist
    return rows
      .filter(r => r.a && r.b)
      .sort((a, b) => Math.max(b.a!.avgDurationMs, b.b!.avgDurationMs) - Math.max(a.a!.avgDurationMs, a.b!.avgDurationMs))
      .slice(0, 15)
      .map(r => ({
        endpoint: r.endpoint.length > 30 ? r.endpoint.substring(0, 28) + '...' : r.endpoint,
        fullEndpoint: r.endpoint,
        'A Avg (ms)': Math.round(r.a!.avgDurationMs),
        'B Avg (ms)': Math.round(r.b!.avgDurationMs),
        'A P95 (ms)': r.a!.p95DurationMs,
        'B P95 (ms)': r.b!.p95DurationMs,
      }))
  }, [rows])

  const handleDownloadReport = useCallback(async () => {
    if (!shownA || !shownB) return
    try {
      const visibleEndpoints = new Set(filteredRows.map(r => r.endpoint))
      const filteredA = shownA.endpoints.filter(e => visibleEndpoints.has(e.endpoint))
      const filteredB = shownB.endpoints.filter(e => visibleEndpoints.has(e.endpoint))
      const blob = await logService.compareStats(shownA.label, shownB.label, filteredA, filteredB)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'stats-comparison.html'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // failed
    }
  }, [shownA, shownB, filteredRows])

  const labelA = exportA?.label ?? 'A'
  const labelB = exportB?.label ?? 'B'

  const verdict = (r: ComparisonRow) => {
    if (!r.a) return <Chip size="small" label={t('logAnalyzer.compare.mixNew')} color="info" />
    if (!r.b) return <Chip size="small" label={t('logAnalyzer.compare.mixGone')} color="warning" />
    if (r.deltaPct < -SPEED_THRESHOLD_PCT) return <Chip size="small" label={`B ${t('logAnalyzer.compare.faster')}`} color="success" />
    if (r.deltaPct > SPEED_THRESHOLD_PCT) return <Chip size="small" label={`B ${t('logAnalyzer.compare.slower')}`} color="error" />
    return <Chip size="small" label={t('logAnalyzer.compare.similar')} variant="outlined" />
  }

  const deltaColor = (val: number) => val < -SPEED_THRESHOLD_PCT ? 'success.main' : val > SPEED_THRESHOLD_PCT ? 'error.main' : 'text.secondary'
  // The P95 difference is in milliseconds, not percent: anything within this many ms stays neutral.
  const P95_NEUTRAL_MS = 5
  const deltaMsColor = (ms: number) => ms < -P95_NEUTRAL_MS ? 'success.main' : ms > P95_NEUTRAL_MS ? 'error.main' : 'text.secondary'

  // Decided on what was loaded, not on what is shown: with Screens chosen and no screen in
  // common the tabs (and the way back to API calls) must stay.
  const hasData = !!exportA && !!exportB && exportA.endpoints.length + exportB.endpoints.length > 0
  // Ctrl+Space reaches the three views once there is a comparison to show.
  useContributePageCommands('compare', t('navbar.compare'), hasData ? [
    { id: 'endpoints', label: screens ? t('logAnalyzer.insights.sourceScreens') : t('logAnalyzer.compare.tabEndpoints'), run: () => setTab('endpoints') },
    { id: 'timeline', label: t('logAnalyzer.compare.tabTimeline'), run: () => setTab('timeline') },
    { id: 'usageMix', label: t('logAnalyzer.compare.tabUsageMix'), run: () => setTab('usageMix') },
  ] : [])
  const itemLabel = screens ? t('logAnalyzer.compare.colScreen') : 'Endpoint'
  const itemsLabel = screens ? t('logAnalyzer.insights.sourceScreens') : t('logAnalyzer.compare.endpoints')
  const onSourceChange = (next: InsightsSource) => { setChosenSource(next); setDayA(null); setDayB(null); clearWindow() }

  // Span the two profiles cover together, offered by the window selector.
  const rangeBounds = useMemo<MinuteRange | null>(() => {
    const starts = [...(profiles.a?.buckets ?? []), ...(profiles.b?.buckets ?? [])].map(x => x.minuteOfDay)
    if (starts.length === 0) return null
    // A window chosen before a day was switched stays selectable even if the new day is shorter.
    // Snapped to the current width: right after a width change the loaded profiles still have the old one.
    return snapRange({
      from: Math.min(...starts, range?.from ?? Infinity),
      to: Math.max(Math.max(...starts) + bucketMinutes, range?.to ?? -Infinity),
    }, bucketMinutes)
  }, [profiles.a, profiles.b, bucketMinutes, range])

  const timeControls: TimeComparisonControlsProps = {
    bucketMinutes,
    // The window is kept, widened to the new bucket boundaries so nothing selected is lost.
    onBucketMinutesChange: (minutes) => { setBucketMinutes(minutes); setRange(r => r && snapRange(r, minutes)) },
    daysA: profiles.daysA, daysB: profiles.daysB, dayA, dayB,
    onDayChange: (side, day) => { if (side === 'A') setDayA(day); else setDayB(day) },
    callsWithoutTimestamp: (profiles.a?.callsWithoutTimestamp ?? 0) + (profiles.b?.callsWithoutTimestamp ?? 0),
    source: timeSource,
    range, onRangeChange: setRange, rangeBounds,
  }

  return (
    <Box sx={{ ...pageContainerSx, py: { xs: 1.5, sm: 2, md: 3 } }}>
      <Typography variant="h4" fontWeight={700} mb={0.5}>
        {t('logAnalyzer.compare.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary" mb={3}>
        {t('logAnalyzer.compare.subtitle')}
      </Typography>

      {analysesFailed && (
        <Alert severity="error" sx={{ mb: 3 }} action={
          <Button color="inherit" size="small" onClick={loadAnalyses}>{t('containers.loadFailedRetry')}</Button>
        }>{t('logAnalyzer.compare.analysesFailed')}</Alert>
      )}

      {/* Nothing to pick from: say why the cards are bare and where the logs come from. */}
      {analysesLoaded && !analysesFailed && analyses.length === 0 && !exportA && !exportB && (
        <Alert severity="info" sx={{ mb: 3 }} action={
          <Button color="inherit" size="small" component={Link} to="/logs" sx={{ whiteSpace: 'nowrap' }}>
            {t('logAnalyzer.compare.goToAnalyzer')}
          </Button>
        }>
          <Typography variant="body2" fontWeight={600}>{t('logAnalyzer.compare.noAnalysesTitle')}</Typography>
          <Typography variant="body2">{t('logAnalyzer.compare.noAnalysesHelp')}</Typography>
        </Alert>
      )}

      {/* Source selection */}
      <Stack direction="row" spacing={3} mb={3} alignItems="center">
        {(['A', 'B'] as const).map((side) => {
          const data = side === 'A' ? exportA : exportB
          return (
            <Fragment key={side}>
            {side === 'B' && exportA && exportB && (
              <Tooltip arrow title={t('logAnalyzer.compare.swapSides')}>
                <IconButton onClick={swapSides} aria-label={t('logAnalyzer.compare.swapSides')}><SwapHoriz /></IconButton>
              </Tooltip>
            )}
            <Box sx={{
              flex: 1, p: 2.5, borderRadius: 2,
              border: '1px solid', borderColor: data ? 'success.main' : 'divider',
              bgcolor: data ? alpha(theme.palette.success.main, isDark ? 0.06 : 0.03) : 'transparent',
            }}>
              <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ textTransform: 'uppercase', fontSize: '0.65rem', letterSpacing: '0.05em' }}>
                {side === 'A' ? t('logAnalyzer.compare.sourceA') : t('logAnalyzer.compare.sourceB')}
              </Typography>
              {data ? (
                <Stack direction="row" alignItems="center" justifyContent="space-between" mt={1}>
                  <Box>
                    <Typography variant="body1" fontWeight={600}>{data.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{data.endpoints.length} endpoints</Typography>
                  </Box>
                  <Button size="small" onClick={() => setSource(side, null, null)}>
                    {t('logAnalyzer.compare.changeFile')}
                  </Button>
                </Stack>
              ) : (
                <Stack spacing={1.5} mt={1}>
                  {loadingSource[side] && <LinearProgress aria-label={t('logAnalyzer.compare.loadingSource')} />}
                  <Button size="small" variant="outlined" startIcon={<CloudUpload />} onClick={() => loadFile(side)}>
                    {t('logAnalyzer.compare.importFile')}
                  </Button>
                  <Typography variant="caption" color="text.disabled" fontSize="0.65rem">
                    {t('logAnalyzer.compare.importFileHelp')}
                  </Typography>
                  {analyses.length > 0 && (
                    <>
                      <Typography variant="caption" color="text.disabled" fontSize="0.65rem">
                        {t('logAnalyzer.compare.orFromAnalysis')}
                      </Typography>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {analyses.map(a => (
                          <Chip key={a.id} size="small" variant="outlined"
                            label={a.label ?? a.sourceFiles[0]?.filename ?? a.id}
                            onClick={() => loadFromAnalysis(side, a.id)}
                            disabled={!!loadingSource[side]}
                            color={loadingSource[side] === a.id ? 'primary' : 'default'}
                            sx={{ cursor: 'pointer', fontSize: '0.7rem' }}
                          />
                        ))}
                      </Stack>
                    </>
                  )}
                </Stack>
              )}
            </Box>
            </Fragment>
          )
        })}
      </Stack>

      {hasData && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap
          sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)}>
            <Tab value="endpoints" label={screens ? t('logAnalyzer.insights.sourceScreens') : t('logAnalyzer.compare.tabEndpoints')} />
            <Tab value="timeline" label={t('logAnalyzer.compare.tabTimeline')} />
            <Tab value="usageMix" label={t('logAnalyzer.compare.tabUsageMix')} />
          </Tabs>
          {/* One switch for the three tabs; days and window belong to the traffic of the other source. */}
          {hasScreenMetrics && (
            <ToggleButtonGroup size="small" exclusive value={timeSource}
              onChange={(_, v: InsightsSource | null) => { if (v && v !== timeSource) onSourceChange(v) }}>
              <ToggleButton value="api" sx={{ textTransform: 'none', px: 1.5, py: 0.25 }}>{t('logAnalyzer.insights.sourceApi')}</ToggleButton>
              <ToggleButton value="screens" sx={{ textTransform: 'none', px: 1.5, py: 0.25 }}>{t('logAnalyzer.insights.sourceScreens')}</ToggleButton>
            </ToggleButtonGroup>
          )}
        </Stack>
      )}

      {hasData && tab === 'endpoints' && failedScreens.length > 0 && (
        <Alert severity="error" action={
          <Button color="inherit" size="small" onClick={retryScreens}>{t('containers.loadFailedRetry')}</Button>
        }>{t('logAnalyzer.compare.loadAnalysisFailed')}</Alert>
      )}
      {hasData && tab === 'endpoints' && failedScreens.length === 0 && (!shownA || !shownB) && <LinearProgress />}
      {hasData && tab === 'endpoints' && shownA && shownB && rows.length === 0 && (
        <Alert severity="info">{t('logAnalyzer.compare.noScreens')}</Alert>
      )}

      {hasData && tab !== 'endpoints' && (
        !idA || !idB ? <Alert severity="info">{t('logAnalyzer.compare.timeNeedsAnalyses')}</Alert>
        : profiles.error ? (
          <Alert severity="error" action={
            <Button color="inherit" size="small" onClick={profiles.retry}>{t('containers.loadFailedRetry')}</Button>
          }>{t('logAnalyzer.compare.timeError')}</Alert>
        )
        : !profileA || !profileB ? (
          <Box>
            <LinearProgress />
            <Typography variant="caption" color="text.secondary">{t('logAnalyzer.compare.timeLoading')}</Typography>
          </Box>
        ) : (
          <Box sx={{ opacity: profiles.loading ? 0.5 : 1, transition: 'opacity 0.15s' }}>
            {noOverlap && <Alert severity="warning" sx={{ mb: 2 }}>{t('logAnalyzer.compare.noOverlap', noOverlap)}</Alert>}
            <ComparisonInsights a={profileA} b={profileB} labelA={labelA} labelB={labelB} range={range} source={timeSource} />
            {tab === 'timeline' ? (
              <TimelineComparisonTab a={profileA} b={profileB} labelA={labelA} labelB={labelB}
                controls={timeControls} range={range}
                // The rows on screen belong to the loaded profiles, which lag behind a bucket width just changed.
                onSelectBucket={(minute) => {
                  setRange(snapRange({ from: minute, to: minute + profileA.bucketMinutes }, bucketMinutes))
                  setTab('usageMix')
                }} />
            ) : (
              <UsageMixTab a={profileA} b={profileB} labelA={labelA} labelB={labelB}
                controls={timeControls} range={range} />
            )}
          </Box>
        )
      )}

      {tab === 'endpoints' && (<>
      {/* Insights */}
      {hasData && insights && rows.length > 0 && (() => {
        const pctDiff = (a: number, b: number) => {
          if (a === 0 && b === 0) return null
          if (a === 0) return null
          const pct = Math.abs(((b - a) / a) * 100)
          const who = b > a ? 'B' : 'A'
          return { pct, who }
        }
        const callsDiff = pctDiff(insights.totalCallsA, insights.totalCallsB)
        const avgDiff = pctDiff(insights.weightedAvgA, insights.weightedAvgB)
        const slowDiff = pctDiff(insights.totalSlowA, insights.totalSlowB)

        return (
        <Stack direction="row" spacing={2} mb={3} flexWrap="wrap" useFlexGap>
          <InsightCard label={t('logAnalyzer.compare.totalCalls')}
            valueA={insights.totalCallsA.toLocaleString()} valueB={insights.totalCallsB.toLocaleString()}
            winner={insights.totalCallsB > insights.totalCallsA ? 'B' : insights.totalCallsA > insights.totalCallsB ? 'A' : null}
            detail={callsDiff ? t('logAnalyzer.compare.detailMoreCalls', { who: callsDiff.who, pct: callsDiff.pct.toFixed(1) }) : undefined}
            detailColor="text.secondary" />
          <InsightCard label={t('logAnalyzer.compare.weightedAvg')}
            valueA={formatDuration(Math.round(insights.weightedAvgA))} valueB={formatDuration(Math.round(insights.weightedAvgB))}
            winner={insights.weightedAvgB < insights.weightedAvgA ? 'B' : insights.weightedAvgA < insights.weightedAvgB ? 'A' : null}
            detail={avgDiff ? t('logAnalyzer.compare.detailFaster', { who: avgDiff.who === 'B' ? 'A' : 'B', pct: avgDiff.pct.toFixed(1) }) : undefined}
            detailColor="success.main" />
          <InsightCard label={t('logAnalyzer.compare.totalSlow')}
            valueA={insights.totalSlowA.toLocaleString()} valueB={insights.totalSlowB.toLocaleString()}
            winner={insights.totalSlowB < insights.totalSlowA ? 'B' : insights.totalSlowA < insights.totalSlowB ? 'A' : null}
            detail={slowDiff ? t('logAnalyzer.compare.detailMoreSlowCalls', { who: slowDiff.who, pct: slowDiff.pct.toFixed(1) }) : undefined}
            detailColor="error.main" />
          <InsightCard label={itemsLabel}
            valueA={String(insights.endpointsA)} valueB={String(insights.endpointsB)}
            winner={null} />
          <Paper elevation={0} sx={{ px: 2, py: 1.5, border: '1px solid', borderColor: 'divider', flex: '2 1 0', minWidth: 300 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ textTransform: 'uppercase', fontSize: '0.6rem', letterSpacing: '0.05em' }}>
              {screens ? t('logAnalyzer.compare.slowestScreen') : t('logAnalyzer.compare.slowestEndpoint')}
            </Typography>
            <Stack spacing={0.5} mt={0.5}>
              {[{ side: 'A', ep: insights.maxAvgA }, { side: 'B', ep: insights.maxAvgB }].map(({ side, ep }) => (
                <Stack key={side} direction="row" spacing={1} alignItems="baseline">
                  <Typography variant="caption" color="text.disabled" fontSize="0.6rem" sx={{ minWidth: 10 }}>{side}</Typography>
                  <Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.75rem" fontWeight={600} noWrap sx={{ flex: 1 }}>
                    {ep?.endpoint ?? '-'}
                  </Typography>
                  <Typography variant="body2" color="error.main" fontWeight={700} fontSize="0.8rem">
                    {ep ? formatDuration(Math.round(ep.avgDurationMs)) : '-'}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>
        </Stack>
        )
      })()}

      {/* Charts */}
      {hasData && chartData.length > 0 && (
        <>
        <Button size="small" onClick={() => setShowCharts(!showCharts)} sx={{ mb: 1, textTransform: 'none', color: 'text.secondary' }}>
          {showCharts ? t('logAnalyzer.compare.hideCharts') : t('logAnalyzer.compare.showCharts')}
        </Button>
        {showCharts && (
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} mb={3}>
          <Paper elevation={0} sx={{ flex: 1, p: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle2" fontWeight={600} mb={1}>{t('logAnalyzer.compare.avgDurationChart')}</Typography>
            <ResponsiveContainer width="100%" height={350}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#333' : '#eee'} />
                <XAxis type="number" tick={{ fontSize: 11, fill: isDark ? '#999' : '#666' }} tickFormatter={(v) => `${v}ms`} />
                <YAxis type="category" dataKey="endpoint" tick={{ fontSize: 10, fill: isDark ? '#999' : '#666' }} width={180} />
                <RechartsTooltip contentStyle={{ backgroundColor: isDark ? '#1e1e2e' : '#fff', border: 'none', fontSize: 12 }} />
                <Legend />
                <Bar dataKey="A Avg (ms)" fill="#FF6D00" radius={[0, 3, 3, 0]} />
                <Bar dataKey="B Avg (ms)" fill="#00BCD4" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Paper>
          <Paper elevation={0} sx={{ flex: 1, p: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle2" fontWeight={600} mb={1}>{t('logAnalyzer.compare.p95DurationChart')}</Typography>
            <ResponsiveContainer width="100%" height={350}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#333' : '#eee'} />
                <XAxis type="number" tick={{ fontSize: 11, fill: isDark ? '#999' : '#666' }} tickFormatter={(v) => `${v}ms`} />
                <YAxis type="category" dataKey="endpoint" tick={{ fontSize: 10, fill: isDark ? '#999' : '#666' }} width={180} />
                <RechartsTooltip contentStyle={{ backgroundColor: isDark ? '#1e1e2e' : '#fff', border: 'none', fontSize: 12 }} />
                <Legend />
                <Bar dataKey="A P95 (ms)" fill="#FF6D00" radius={[0, 3, 3, 0]} />
                <Bar dataKey="B P95 (ms)" fill="#00BCD4" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Paper>
        </Stack>
        )}
        </>
      )}

      {/* Filters + summary */}
      {hasData && rows.length > 0 && (
        <Stack direction="row" spacing={2} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
          <Autocomplete
            size="small"
            sx={{ minWidth: 280 }}
            options={endpointOptions}
            value={filterEndpoint || null}
            onChange={(_, v) => setFilterEndpoint(v ?? '')}
            renderInput={(params) => <TextField {...params} label={itemLabel} />}
          />
          <Chip label={`${summary.total} ${itemsLabel.toLowerCase()}`} variant="outlined" />
          <Chip label={`${summary.faster} B ${t('logAnalyzer.compare.faster')}`} color="success" size="small"
            onClick={() => setHideFaster(!hideFaster)} sx={{ cursor: 'pointer', textDecoration: hideFaster ? 'line-through' : 'none' }} />
          <Chip label={`${summary.slower} B ${t('logAnalyzer.compare.slower')}`} color="error" size="small"
            onClick={() => setHideSlower(!hideSlower)} sx={{ cursor: 'pointer', textDecoration: hideSlower ? 'line-through' : 'none' }} />
          <Chip label={`${summary.similar} ${t('logAnalyzer.compare.similar')}`} variant="outlined" size="small"
            onClick={() => setHideSimilar(!hideSimilar)} sx={{ cursor: 'pointer', textDecoration: hideSimilar ? 'line-through' : 'none' }} />
          {summary.newCount > 0 && (
            <Chip label={`${summary.newCount} New`} color="info" size="small"
              onClick={() => setHideNew(!hideNew)} sx={{ cursor: 'pointer', textDecoration: hideNew ? 'line-through' : 'none' }} />
          )}
          {summary.removedCount > 0 && (
            <Chip label={`${summary.removedCount} Removed`} color="warning" size="small"
              onClick={() => setHideRemoved(!hideRemoved)} sx={{ cursor: 'pointer', textDecoration: hideRemoved ? 'line-through' : 'none' }} />
          )}
          <Box sx={{ flex: 1 }} />
          <Button startIcon={<Download />} onClick={handleDownloadReport}>
            {t('logAnalyzer.compare.downloadReport')}
          </Button>
        </Stack>
      )}

      {/* Comparison table */}
      {hasData && rows.length > 0 && (
        <TableContainer sx={stickyTableContainerSx}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={{ '& th': { bgcolor: theadBg, color: theadColor } }}>
                <TableCell><TableSortLabel active={sort === 'endpoint'} direction={sort === 'endpoint' ? sortDir : 'asc'} onClick={() => handleSort('endpoint')} sx={theadSortSx}>{itemLabel}</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'aCalls'} direction={sort === 'aCalls' ? sortDir : 'desc'} onClick={() => handleSort('aCalls', 'desc')} sx={theadSortSx}>A Calls</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'bCalls'} direction={sort === 'bCalls' ? sortDir : 'desc'} onClick={() => handleSort('bCalls', 'desc')} sx={theadSortSx}>B Calls</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'aAvg'} direction={sort === 'aAvg' ? sortDir : 'desc'} onClick={() => handleSort('aAvg', 'desc')} sx={theadSortSx}>A Avg</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'bAvg'} direction={sort === 'bAvg' ? sortDir : 'desc'} onClick={() => handleSort('bAvg', 'desc')} sx={theadSortSx}>B Avg</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'deltaAvg'} direction={sort === 'deltaAvg' ? sortDir : 'asc'} onClick={() => handleSort('deltaAvg')} sx={theadSortSx}>Δ Avg</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'deltaPct'} direction={sort === 'deltaPct' ? sortDir : 'asc'} onClick={() => handleSort('deltaPct')} sx={theadSortSx}>%</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'aP95'} direction={sort === 'aP95' ? sortDir : 'desc'} onClick={() => handleSort('aP95', 'desc')} sx={theadSortSx}>A P95</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'bP95'} direction={sort === 'bP95' ? sortDir : 'desc'} onClick={() => handleSort('bP95', 'desc')} sx={theadSortSx}>B P95</TableSortLabel></TableCell>
                <TableCell align="right"><TableSortLabel active={sort === 'deltaP95'} direction={sort === 'deltaP95' ? sortDir : 'asc'} onClick={() => handleSort('deltaP95')} sx={theadSortSx}>Δ P95</TableSortLabel></TableCell>
                <TableCell>Verdict</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredRows.map(r => (
                <TableRow key={r.endpoint} hover>
                  <TableCell><Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.78rem">{r.endpoint}</Typography></TableCell>
                  <TableCell align="right">{r.a?.callCount ?? '-'}</TableCell>
                  <TableCell align="right">{r.b?.callCount ?? '-'}</TableCell>
                  <TableCell align="right">{r.a ? formatDuration(Math.round(r.a.avgDurationMs)) : '-'}</TableCell>
                  <TableCell align="right">{r.b ? formatDuration(Math.round(r.b.avgDurationMs)) : '-'}</TableCell>
                  <TableCell align="right"><Typography variant="body2" color={deltaColor(r.deltaPct)} fontSize="0.8rem">{r.a && r.b ? formatDuration(Math.round(r.deltaAvg)) : ''}</Typography></TableCell>
                  <TableCell align="right"><Typography variant="body2" color={deltaColor(r.deltaPct)} fontWeight={600} fontSize="0.8rem">{r.a && r.b ? `${r.deltaPct > 0 ? '+' : ''}${r.deltaPct.toFixed(1)}%` : ''}</Typography></TableCell>
                  <TableCell align="right">{r.a ? formatDuration(r.a.p95DurationMs) : '-'}</TableCell>
                  <TableCell align="right">{r.b ? formatDuration(r.b.p95DurationMs) : '-'}</TableCell>
                  <TableCell align="right"><Typography variant="body2" color={deltaMsColor(r.deltaP95)} fontSize="0.8rem">{r.a && r.b ? formatDuration(r.deltaP95) : ''}</Typography></TableCell>
                  <TableCell>{verdict(r)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      </>)}
    </Box>
  )
}

function InsightCard({ label, valueA, valueB, winner, detail, detailColor, mono }: {
  label: string; valueA: string; valueB: string; winner: 'A' | 'B' | null; detail?: string; detailColor?: string; mono?: boolean
}) {
  const winColor = 'success.main'
  const loseColor = 'error.main'
  const colorA = winner === 'A' ? winColor : winner === 'B' ? loseColor : 'text.primary'
  const colorB = winner === 'B' ? winColor : winner === 'A' ? loseColor : 'text.primary'
  const fontProps = mono ? { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.75rem' } : {}

  return (
    <Paper elevation={0} sx={{ px: 2, py: 1.5, border: '1px solid', borderColor: 'divider', minWidth: 180, flex: '1 1 0' }}>
      <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ textTransform: 'uppercase', fontSize: '0.6rem', letterSpacing: '0.05em' }}>
        {label}
      </Typography>
      <Stack direction="row" spacing={2} mt={0.5}>
        <Box>
          <Typography variant="caption" color="text.disabled" fontSize="0.6rem">A</Typography>
          <Typography variant="body2" fontWeight={700} color={colorA} {...fontProps}>{valueA}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.disabled" fontSize="0.6rem">B</Typography>
          <Typography variant="body2" fontWeight={700} color={colorB} {...fontProps}>{valueB}</Typography>
        </Box>
      </Stack>
      {detail && (
        <Typography variant="caption" color={detailColor ?? 'text.secondary'} sx={{ mt: 0.5, display: 'block', fontSize: '0.7rem' }}>
          {detail}
        </Typography>
      )}
    </Paper>
  )
}
