import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, createTheme } from '@mui/material'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => {
    const short = key.replace('logAnalyzer.compare.', '')
    return opts ? `${short}(${Object.values(opts).join(',')})` : short
  }}),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

// Charts need a measured container, which jsdom does not have; the tables carry the same data.
vi.mock('recharts', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  const Nothing = () => null
  return {
    ResponsiveContainer: Box, BarChart: Box, LineChart: Box,
    Bar: Nothing, Line: Nothing, ReferenceArea: Nothing, ReferenceLine: Nothing, XAxis: Nothing, YAxis: Nothing, CartesianGrid: Nothing, Tooltip: Nothing, Legend: Nothing,
  }
})

const service = vi.hoisted(() => ({
  listAnalyses: vi.fn(),
  getTimeProfile: vi.fn(),
  getStatsExportUrl: (id: string, source?: string) => `/export/${source === 'screens' ? 'screens/' : ''}${id}`,
  compareStats: vi.fn(),
}))
vi.mock('../services/logAnalyzerService', () => service)

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('../services/fetchWithAuth', () => ({ default: fetchWithAuth }))

const notify = vi.hoisted(() => vi.fn())
vi.mock('../components/NotificationProvider', () => ({ useNotification: () => ({ notify }) }))

import StatsComparisonPage from '../pages/StatsComparisonPage'

const endpointStats = (endpoint: string, avg: number) => ({
  endpoint, callCount: 10, avgDurationMs: avg, p95DurationMs: avg * 2, maxDurationMs: avg * 3,
  minDurationMs: 1, slowCount: 0,
})

const bucket = (minuteOfDay: number, slices: Record<string, [number, number]>) => {
  const endpoints = Object.entries(slices).map(([endpoint, [calls, totalDurationMs]]) =>
    ({ endpoint, calls, totalDurationMs, slowCalls: 0 }))
  return {
    minuteOfDay, endpoints, p50DurationMs: 0, p95DurationMs: 0, maxDurationMs: 0, slowCalls: 0,
    calls: endpoints.reduce((s, e) => s + e.calls, 0),
    totalDurationMs: endpoints.reduce((s, e) => s + e.totalDurationMs, 0),
  }
}

const profile = (id: string, bucketMinutes: number, day?: string) => ({
  version: 1, bucketMinutes, from: null, to: null, callsWithoutTimestamp: 0,
  days: id === 'multi' && !day
    ? [{ date: '2026-05-14', calls: 100 }, { date: '2026-05-15', calls: 100 }]
    : [{ date: day ?? '2026-05-14', calls: 100 }],
  buckets: id === 'day14'
    ? [bucket(780, { 'Order/verify': [10, 1000], 'Stock/list': [90, 9000] }), bucket(840, { 'Stock/list': [100, 10000] })]
    // 13:00: same load, twice as slow. 14:00: half the load.
    : [bucket(780, { 'Order/verify': [60, 12000], 'Stock/list': [40, 8000] }), bucket(840, { 'Stock/list': [50, 5000] })],
})

/** The address the page is at, as a reload or a copied link would see it. */
const address = { search: '' }
function Address() { address.search = useLocation().search; return null }

function renderPage(url = '/compare') {
  render(<MemoryRouter initialEntries={[url]}><ThemeProvider theme={createTheme()}><StatsComparisonPage /><Address /></ThemeProvider></MemoryRouter>)
}

/** The data table; endpoint names also appear in the findings panel above it. */
const table = () => within(screen.getByRole('table'))

async function loadBothSides(user: ReturnType<typeof userEvent.setup>, a = 'Day 14', b = 'Day 15') {
  await user.click((await screen.findAllByText(a))[0])
  // Side A now shows its label; the remaining chip with this text belongs to side B's picker.
  await waitFor(() => expect(screen.getByText('changeFile')).toBeInTheDocument())
  const chips = screen.getAllByText(b).filter(el => el.closest('.MuiChip-root'))
  await user.click(chips[chips.length - 1])
  await screen.findByRole('tab', { name: 'tabTimeline' })
}

beforeEach(() => {
  vi.clearAllMocks()
  service.listAnalyses.mockResolvedValue([
    { id: 'day14', label: 'Day 14', sourceFiles: [] },
    { id: 'day15', label: 'Day 15', sourceFiles: [] },
    { id: 'multi', label: 'Two days', sourceFiles: [] },
  ])
  fetchWithAuth.mockImplementation((url: string) => {
    const id = url.split('/').pop()!
    const label = id === 'day14' ? 'Day 14' : id === 'day15' ? 'Day 15' : 'Two days'
    return Promise.resolve({ json: () => Promise.resolve({
      version: 1, label, exportedAt: '', timeRangeStart: null, timeRangeEnd: null,
      endpoints: [endpointStats('Order/verify', 100), endpointStats('Stock/list', 100)],
    }) })
  })
  service.getTimeProfile.mockImplementation((id: string, bucketMinutes: number, window?: { from?: string }) =>
    Promise.resolve(profile(id, bucketMinutes, window?.from?.slice(0, 10))))
})

describe('StatsComparisonPage time tabs', () => {
  it('does not load time profiles until a time tab is opened', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)

    expect(screen.getByRole('tab', { name: 'tabEndpoints' })).toHaveAttribute('aria-selected', 'true')
    expect(service.getTimeProfile).not.toHaveBeenCalled()
  })

  it('lines the two analyses up by time of day and flags slowness that load does not explain', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    const row13 = (await screen.findByText('13:00', { selector: 'p' })).closest('tr')!
    expect(service.getTimeProfile).toHaveBeenCalledWith('day14', 15, undefined)
    expect(service.getTimeProfile).toHaveBeenCalledWith('day15', 15, undefined)
    expect(within(row13).getByText('loadSame')).toBeInTheDocument()
    expect(within(row13).getByText('unexplained')).toBeInTheDocument()
    expect(within(row13).getByText('+100.0%')).toBeInTheDocument()
    expect(screen.getByText('unexplainedCount(1)')).toBeInTheDocument()

    const row14 = screen.getByText('14:00').closest('tr')!
    expect(within(row14).getByText('loadLess')).toBeInTheDocument()
    expect(within(row14).getByText('-50 (-50.0%)')).toBeInTheDocument()
    // No difference: the bare number, without a percentage.
    expect(within(row13).getAllByText('0').length).toBeGreaterThan(0)
    // 13:15 to 13:45 have no calls on either side: listed, with no verdict.
    expect(screen.getByText('13:30')).toBeInTheDocument()
  })

  it('opens the usage mix of a bucket when its row is clicked, and widens back to the whole day', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await user.click(await screen.findByText('13:00', { selector: 'p' }))

    expect(screen.getByRole('tab', { name: 'tabUsageMix' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('window-chip')).toHaveTextContent('13:00 – 13:15 · 15 min')
    expect(screen.getByText('windowHelpActive')).toBeInTheDocument()
    const order = table().getByText('Order/verify').closest('tr')!
    expect(within(order).getByText('10.0%')).toBeInTheDocument()
    expect(within(order).getByText('60.0%')).toBeInTheDocument()
    expect(within(order).getByText('+50.0 pp')).toBeInTheDocument()
    expect(within(order).getByText('+50 (+500.0%)')).toBeInTheDocument()
    expect(within(order).getByText('mixMore')).toBeInTheDocument()
    expect(screen.getByText('windowSummary(A,100,100ms)')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'clearWindow' }))
    expect(screen.getByTestId('window-chip')).toHaveTextContent('wholeDay')
    expect(screen.getByText('windowHelpIdle')).toBeInTheDocument()
    expect(screen.getByText('windowSummary(A,200,100ms)')).toBeInTheDocument()
    expect(within(table().getByText('Order/verify').closest('tr')!).getByText('5.0%')).toBeInTheDocument()
  })

  it('states the findings for the whole day, then for the window of a clicked bucket', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    const findings = within(await screen.findByTestId('comparison-insights'))
    expect(findings.getByText('insightsTitle(wholeDay)')).toBeInTheDocument()
    // 200 calls in A against 150 in B over the day.
    expect(findings.getByText('insVolumeLess(200,150,50,-25.0%)')).toBeInTheDocument()
    // A: 20s over 200 calls. B: 25s over 150. The mix alone would not have changed the average.
    expect(findings.getByText('insSpeedSlower(100ms,167ms,+66.7%) insSpeedBreakdown(+67ms,+0ms)')).toBeInTheDocument()
    expect(findings.getByText('insPeak(13:00,100,13:00,100)')).toBeInTheDocument()
    expect(findings.getByText('insUnexplained(1,13:00,+100.0%)')).toBeInTheDocument()
    expect(findings.getByText('insSlowdownDrivers')).toBeInTheDocument()
    expect(findings.getByText('insUsageUp')).toBeInTheDocument()
    expect(findings.getByText(/insUsageItem\(5\.0%,40\.0%\)/)).toBeInTheDocument()

    await user.click(screen.getByText('13:00', { selector: 'p' }))
    const windowed = within(screen.getByTestId('comparison-insights'))
    expect(windowed.getByText('insightsTitle(13:00 – 13:15)')).toBeInTheDocument()
    expect(windowed.getByText('insVolumeSame(100,100,0,0.0%)')).toBeInTheDocument()
  })

  it('filters the usage mix by an endpoint picked from the list', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))
    await screen.findByText('mixTimelineAll')
    expect(table().getByText('Stock/list')).toBeInTheDocument()

    await user.click(screen.getByLabelText('Endpoint'))
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Order/verify', 'Stock/list'])
    await user.click(screen.getByRole('option', { name: 'Order/verify' }))

    expect(screen.getByText('mixTimelineEndpoint(Order/verify)')).toBeInTheDocument()
    expect(table().queryByText('Stock/list')).not.toBeInTheDocument()
    expect(table().getByText('mixMore')).toBeInTheDocument()
  })

  it('sets a window from the selectors on the timeline tab and keeps it when the bucket width changes', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await screen.findByTestId('comparison-insights')
    expect(screen.getByTestId('window-chip')).toHaveTextContent('wholeDay')

    // Data runs 13:00 to 14:15; moving the start to 13:15 leaves the 13:00 bucket out.
    await user.click(screen.getByLabelText('windowFrom'))
    await user.click(screen.getByRole('option', { name: '13:15' }))
    expect(screen.getByTestId('window-chip')).toHaveTextContent('13:15 – 14:15 · 1 h')
    // The table lists the window only: the 13:00 row is gone, 14:00 stays.
    expect(table().queryByText('13:00')).not.toBeInTheDocument()
    expect(table().getByText('14:00')).toBeInTheDocument()
    expect(within(screen.getByTestId('comparison-insights')).getByText('insVolumeLess(100,50,50,-50.0%)')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'bucketHour' }))
    await waitFor(() => expect(service.getTimeProfile).toHaveBeenCalledWith('day14', 60, undefined))
    // Widened outwards to whole hours instead of being dropped.
    expect(screen.getByTestId('window-chip')).toHaveTextContent('13:00 – 15:00 · 2 h')
  })

  it('reloads with the chosen bucket width', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await screen.findByText('13:00', { selector: 'p' })
    await user.click(screen.getByRole('button', { name: 'bucketHour' }))

    await waitFor(() => expect(service.getTimeProfile).toHaveBeenCalledWith('day14', 60, undefined))
  })

  it('offers a day per side only for a multi-day analysis and narrows that side to it', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user, 'Day 14', 'Two days')
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    await screen.findByText('multiDayNote(B,2)')
    expect(screen.queryByLabelText('day(A)')).not.toBeInTheDocument()
    await user.click(screen.getByLabelText('day(B)'))
    await user.click(await screen.findByRole('option', { name: 'dayOption(2026-05-15,100)' }))

    await waitFor(() => expect(service.getTimeProfile).toHaveBeenCalledWith(
      'multi', 15, { from: '2026-05-15T00:00:00', to: '2026-05-16T00:00:00' }))
    // The other day stays selectable although the narrowed profile lists one day only.
    await waitFor(() => expect(screen.queryByText('multiDayNote(B,2)')).not.toBeInTheDocument())
    expect(screen.getByLabelText('day(B)')).toBeInTheDocument()
  })

  it('reports a failed load', async () => {
    service.getTimeProfile.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))

    expect(await screen.findByText('timeError')).toBeInTheDocument()

    service.getTimeProfile.mockImplementation((id: string, bucketMinutes: number) =>
      Promise.resolve(profile(id, bucketMinutes)))
    await user.click(screen.getByRole('button', { name: 'containers.loadFailedRetry' }))
    expect(await screen.findByTestId('comparison-insights')).toBeInTheDocument()
    expect(screen.queryByText('timeError')).not.toBeInTheDocument()
  })

  it('offers screen metrics as a source only when a loaded analysis has them', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))
    await screen.findByTestId('comparison-insights')
    expect(screen.queryByRole('button', { name: 'logAnalyzer.insights.sourceScreens' })).not.toBeInTheDocument()
  })

  it('compares the screen metrics when that source is chosen', async () => {
    service.listAnalyses.mockResolvedValue([
      { id: 'day14', label: 'Day 14', sourceFiles: [], screenMetricCount: 4 },
      { id: 'day15', label: 'Day 15', sourceFiles: [], screenMetricCount: 0 },
    ])
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))
    await screen.findByTestId('comparison-insights')
    expect(screen.getByLabelText('Endpoint')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceScreens' }))

    await waitFor(() => expect(service.getTimeProfile).toHaveBeenCalledWith('day14', 15, undefined, 'screens'))
    expect(service.getTimeProfile).toHaveBeenCalledWith('day15', 15, undefined, 'screens')
    expect(await screen.findByLabelText('colScreen')).toBeInTheDocument()
  })

  it('opens a chart in full screen and closes it again', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await screen.findByTestId('comparison-insights')

    await user.click(screen.getAllByRole('button', { name: 'chartFullScreen' })[1])
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('durationChart')).toBeInTheDocument()
    expect(dialog.queryByText('requestsChart')).not.toBeInTheDocument()

    await user.click(dialog.getByRole('button', { name: 'chartExitFullScreen' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('sorts the timeline table by a clicked column', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await screen.findByTestId('comparison-insights')
    const times = () => table().getAllByText(/^1[34]:00$/).map(el => el.textContent)
    expect(times()).toEqual(['13:00', '14:00'])

    // B has 100 calls at 13:00 and 50 at 14:00: largest first, then reversed.
    await user.click(table().getByText('colCalls(B)'))
    expect(times()).toEqual(['13:00', '14:00'])
    await user.click(table().getByText('colCalls(B)'))
    expect(times()).toEqual(['14:00', '13:00'])
  })

  it('explains the share chart in a tooltip', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))

    await user.hover(await screen.findByRole('button', { name: 'mixHelpTitle' }))
    expect(await screen.findByText('mixHelpTop(12)')).toBeInTheDocument()
    expect(screen.getByText('mixHelpCaution')).toBeInTheDocument()
  })

  it('switches the ranking chart to the differences in the number of calls, with its own explanation', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabUsageMix' }))

    // one ranking at a time: the share chart until the other is asked for
    expect(await screen.findByText('mixChart')).toBeInTheDocument()
    expect(screen.queryByText('deltaChart')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'rankCalls' }))

    expect(await screen.findByText('deltaChart')).toBeInTheDocument()
    expect(screen.queryByText('mixChart')).not.toBeInTheDocument()
    await user.hover(screen.getByRole('button', { name: 'deltaHelpTitle' }))
    expect(await screen.findByText('deltaHelpTop(12)')).toBeInTheDocument()
  })

  it('loads both sides named in the link from the Log Analyzer', async () => {
    renderPage('/compare?a=day15&b=day14')

    await screen.findByRole('tab', { name: 'tabTimeline' })
    expect(fetchWithAuth).toHaveBeenCalledWith('/export/day15')
    expect(fetchWithAuth).toHaveBeenCalledWith('/export/day14')
    // a is side A: its card comes first
    const text = document.body.textContent ?? ''
    expect(text.indexOf('Day 15')).toBeLessThan(text.indexOf('Day 14'))
  })

  it('explains itself when no log has been analyzed, and points to the analyzer', async () => {
    service.listAnalyses.mockResolvedValue([])
    renderPage()

    expect(await screen.findByText('noAnalysesTitle')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'goToAnalyzer' })).toHaveAttribute('href', '/logs')
    expect(screen.getAllByText('importFileHelp')).toHaveLength(2)
  })

  it('does not claim there are no analyses when there are', async () => {
    renderPage()

    await screen.findAllByText('Day 14')
    expect(screen.queryByText('noAnalysesTitle')).not.toBeInTheDocument()
  })

  it('swaps the two sides', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    const before = document.body.textContent ?? ''
    expect(before.indexOf('Day 14')).toBeLessThan(before.indexOf('Day 15'))

    await user.click(screen.getByRole('button', { name: 'swapSides' }))

    const after = document.body.textContent ?? ''
    expect(after.indexOf('Day 15')).toBeLessThan(after.indexOf('Day 14'))
  })

  it('keeps the address in step with the two sides, so a reload shows the same comparison', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await waitFor(() => expect(address.search).toBe('?a=day14&b=day15'))

    await user.click(screen.getByRole('button', { name: 'swapSides' }))
    await waitFor(() => expect(address.search).toBe('?a=day15&b=day14'))
    // exchanging the sides is not a reason to load either of them again
    expect(fetchWithAuth).toHaveBeenCalledTimes(2)

    await user.click(screen.getAllByText('changeFile')[0])
    await waitFor(() => expect(address.search).toBe('?b=day14'))
  })

  it('requests nothing for an address that does not carry an analysis id', async () => {
    renderPage('/compare?a=..%2F..%2Fcontainers%2Fabc%3Fx%3D&b=day15')

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/export/day15'))
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('drops from the address an analysis that no longer loads', async () => {
    fetchWithAuth.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: 'gone' }) })
    renderPage('/compare?a=deleted')

    await waitFor(() => expect(notify).toHaveBeenCalledWith('loadAnalysisFailed', 'error'))
    await waitFor(() => expect(address.search).toBe(''))
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('reports a list of analyses that could not be read, and tries again on request', async () => {
    service.listAnalyses.mockRejectedValueOnce(new Error('down'))
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByText('analysesFailed')).toBeInTheDocument()
    expect(screen.queryByText('noAnalysesTitle')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'containers.loadFailedRetry' }))
    expect((await screen.findAllByText('Day 14')).length).toBeGreaterThan(0)
    expect(screen.queryByText('analysesFailed')).not.toBeInTheDocument()
  })

  it('says so when a source cannot be loaded', async () => {
    fetchWithAuth.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: 'gone' }) })
    const user = userEvent.setup()
    renderPage()
    await user.click((await screen.findAllByText('Day 14'))[0])

    await waitFor(() => expect(notify).toHaveBeenCalledWith('loadAnalysisFailed', 'error'))
    expect(screen.queryByText('changeFile')).not.toBeInTheDocument()
  })

  it('filters the timeline table to the buckets that are slower without more load', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await screen.findByTestId('comparison-insights')
    expect(table().getByText('14:00')).toBeInTheDocument()

    await user.click(screen.getByText('unexplainedCount(1)'))
    expect(table().getByText('13:00')).toBeInTheDocument()
    expect(table().queryByText('14:00')).not.toBeInTheDocument()

    await user.click(screen.getByText('unexplainedCount(1)'))
    expect(table().getByText('14:00')).toBeInTheDocument()
  })

  it('warns when the two sides share no time of day', async () => {
    service.getTimeProfile.mockImplementation((id: string, bucketMinutes: number) => Promise.resolve({
      ...profile(id, bucketMinutes),
      buckets: id === 'day14' ? [bucket(480, { x: [10, 100] }), bucket(495, { x: [10, 100] })] : [bucket(900, { x: [10, 100] })],
    }))
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    expect(await screen.findByText('noOverlap(08:00 – 08:30,15:00 – 15:15)')).toBeInTheDocument()
  })

  it('shows a multi-day side as calls per day, and says so in the findings', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user, 'Day 14', 'Two days')
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    expect(await table().findByText('colCallsPerDay(B)')).toBeInTheDocument()
    expect(table().getByText('colCalls(A)')).toBeInTheDocument()
    expect(within(screen.getByTestId('comparison-insights')).getByText('insPerDay(B)')).toBeInTheDocument()
    // 100 calls over two days at 13:00.
    expect(within(table().getByText('13:00').closest('tr')!).getByText('50')).toBeInTheDocument()
  })

  it('names the two files behind A and B in the findings', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    const panel = within(await screen.findByTestId('comparison-insights'))
    expect(panel.getByText('A = Day 14 · B = Day 15')).toBeInTheDocument()
  })

  it('acknowledges the click while an analysis is being loaded', async () => {
    let finish: () => void = () => {}
    fetchWithAuth.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ json: () => Promise.resolve({ label: 'Day 14', endpoints: [endpointStats('Order/verify', 100)] }) })
    }))
    const user = userEvent.setup()
    renderPage()
    await user.click((await screen.findAllByText('Day 14'))[0])

    expect(await screen.findByRole('progressbar', { name: 'loadingSource' })).toBeInTheDocument()
    finish()
    await waitFor(() => expect(screen.queryByRole('progressbar', { name: 'loadingSource' })).not.toBeInTheDocument())
    expect(screen.getByText('changeFile')).toBeInTheDocument()
  })

  it('translates the totals of the endpoints tab', async () => {
    fetchWithAuth.mockImplementation((url: string) => {
      const b = url.endsWith('day15')
      return Promise.resolve({ json: () => Promise.resolve({
        label: b ? 'Day 15' : 'Day 14',
        // B: one endpoint more, and twice as fast.
        endpoints: b
          ? [endpointStats('Order/verify', 50), endpointStats('Stock/list', 50), endpointStats('Report/run', 50)]
          : [endpointStats('Order/verify', 100), endpointStats('Stock/list', 100)],
      }) })
    })
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)

    expect(screen.getByText('detailMoreCalls(B,50.0)')).toBeInTheDocument()
    expect(screen.getByText('detailFaster(B,50.0)')).toBeInTheDocument()
  })

  describe('imported files', () => {
    type Picked = { name: string; text: () => Promise<string> }
    /** Clicks "import" for the next free side and feeds the hidden file input the given file. */
    async function importFile(user: ReturnType<typeof userEvent.setup>, file: Picked) {
      const inputs: HTMLInputElement[] = []
      const create = document.createElement.bind(document)
      const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
        const el = create(tag, options)
        if (tag === 'input') { inputs.push(el as HTMLInputElement); (el as HTMLInputElement).click = () => {} }
        return el
      })
      await user.click((await screen.findAllByText('importFile'))[0])
      spy.mockRestore()
      const input = inputs.find(i => i.type === 'file')!
      Object.defineProperty(input, 'files', { value: [file] })
      await act(async () => { await (input.onchange as unknown as () => Promise<void>)() })
    }

    it('rejects a file that is not a stats export, with a message', async () => {
      const user = userEvent.setup()
      renderPage()
      await importFile(user, { name: 'notes.json', text: () => Promise.resolve('{"hello": 1}') })

      expect(notify).toHaveBeenCalledWith('invalidFile(notes.json)', 'error')
      expect(screen.queryByText('changeFile')).not.toBeInTheDocument()
    })

    it('explains that the time tabs need analyses when a side came from a file', async () => {
      const user = userEvent.setup()
      renderPage()
      await importFile(user, { name: 'a.json', text: () => Promise.resolve(JSON.stringify({
        label: 'From file', endpoints: [endpointStats('Order/verify', 100)] })) })
      await screen.findByText('From file')
      const chips = screen.getAllByText('Day 15').filter(el => el.closest('.MuiChip-root'))
      await user.click(chips[chips.length - 1])
      await user.click(await screen.findByRole('tab', { name: 'tabTimeline' }))

      expect(screen.getByText('timeNeedsAnalyses')).toBeInTheDocument()
      expect(service.getTimeProfile).not.toHaveBeenCalled()
    })
  })

  it('compares the screens on the first tab too, and goes back to the API calls', async () => {
    service.listAnalyses.mockResolvedValue([
      { id: 'day14', label: 'Day 14', sourceFiles: [], screenMetricCount: 4 },
      { id: 'day15', label: 'Day 15', sourceFiles: [], screenMetricCount: 2 },
    ])
    fetchWithAuth.mockImplementation((url: string) => {
      const id = url.split('/').pop()!
      const endpoints = url.includes('/screens/')
        ? [endpointStats('CustomerOrder', id === 'day14' ? 400 : 800)]
        : [endpointStats('Order/verify', 100), endpointStats('Stock/list', 100)]
      return Promise.resolve({ json: () => Promise.resolve({ label: id === 'day14' ? 'Day 14' : 'Day 15', endpoints }) })
    })
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    expect(table().getByText('Order/verify')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceScreens' }))
    const row = (await table().findByText('CustomerOrder')).closest('tr')!
    // 400 ms in A against 800 ms in B; other columns of the row repeat those values.
    expect(within(row).getAllByText('400ms').length).toBeGreaterThan(0)
    expect(within(row).getAllByText('800ms').length).toBeGreaterThan(0)
    expect(within(row).getByText('+100.0%')).toBeInTheDocument()
    expect(table().queryByText('Order/verify')).not.toBeInTheDocument()
    expect(table().getByText('colScreen')).toBeInTheDocument()
    expect(screen.getByText('slowestScreen')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceApi' }))
    expect(await table().findByText('Order/verify')).toBeInTheDocument()
  })

  it('asks for each side\'s screens once, and offers a retry when that fails', async () => {
    service.listAnalyses.mockResolvedValue([
      { id: 'day14', label: 'Day 14', sourceFiles: [], screenMetricCount: 4 },
      { id: 'day15', label: 'Day 15', sourceFiles: [], screenMetricCount: 2 },
    ])
    let failScreens = true
    fetchWithAuth.mockImplementation((url: string) => {
      const screens = url.includes('/screens/')
      if (screens && failScreens && url.endsWith('day15')) return Promise.reject(new Error('boom'))
      return Promise.resolve({ json: () => Promise.resolve({
        label: url.endsWith('day14') ? 'Day 14' : 'Day 15',
        endpoints: [endpointStats(screens ? 'CustomerOrder' : 'Order/verify', 100)] }) })
    })
    const screenRequests = () => fetchWithAuth.mock.calls.map(c => String(c[0])).filter(u => u.includes('/screens/'))
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)

    await user.click(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceScreens' }))
    const retry = await screen.findByRole('button', { name: 'containers.loadFailedRetry' })
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screenRequests()).toEqual(['/export/screens/day14', '/export/screens/day15'])

    failScreens = false
    await user.click(retry)
    expect(await table().findByText('CustomerOrder')).toBeInTheDocument()
    // Only the side that failed is asked again.
    expect(screenRequests()).toEqual(['/export/screens/day14', '/export/screens/day15', '/export/screens/day15'])
  })

  it('says so when Screens is chosen and no screen was recorded', async () => {
    service.listAnalyses.mockResolvedValue([
      { id: 'day14', label: 'Day 14', sourceFiles: [], screenMetricCount: 4 },
      { id: 'day15', label: 'Day 15', sourceFiles: [], screenMetricCount: 0 },
    ])
    fetchWithAuth.mockImplementation((url: string) => Promise.resolve({ json: () => Promise.resolve({
      label: 'x', endpoints: url.includes('/screens/') ? [] : [endpointStats('Order/verify', 100)] }) }))
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user, 'Day 14', 'Day 15')

    await user.click(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceScreens' }))
    expect(await screen.findByText('noScreens')).toBeInTheDocument()
    // The way back stays on screen.
    expect(screen.getByRole('button', { name: 'logAnalyzer.insights.sourceApi' })).toBeInTheDocument()
  })

  it('collapses the findings and expands them again', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user)
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))

    const panel = within(await screen.findByTestId('comparison-insights'))
    const toggle = panel.getByRole('button')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(panel.getByText(/^insVolume/)).toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // Collapsed, the two headline numbers stay: 150 calls against 200, 100 ms against 167 ms.
    expect(panel.getByTestId('insights-headline')).toHaveTextContent('B: insHeadlineCalls(-25.0%) · insHeadlineSlower(66.7%)')
    await waitFor(() => expect(panel.queryByText(/^insVolume/)).not.toBeInTheDocument())

    await user.click(toggle)
    expect(await panel.findByText(/^insVolume/)).toBeInTheDocument()
  })

  it('drops the window and keeps the other side\'s day when a source is replaced', async () => {
    const user = userEvent.setup()
    renderPage()
    await loadBothSides(user, 'Day 14', 'Two days')
    await user.click(screen.getByRole('tab', { name: 'tabTimeline' }))
    await user.click(await screen.findByLabelText('day(B)'))
    await user.click(await screen.findByRole('option', { name: 'dayOption(2026-05-15,100)' }))
    await user.click(await screen.findByText('13:00', { selector: 'p' }))
    await waitFor(() => expect(screen.getByTestId('window-chip')).not.toHaveTextContent('wholeDay'))

    // Replace side A: its "change" button is the first of the two.
    await user.click(screen.getAllByText('changeFile')[0])
    await user.click((await screen.findAllByText('Day 15'))[0])

    await waitFor(() => expect(screen.getByTestId('window-chip')).toHaveTextContent('wholeDay'))
    expect(notify).toHaveBeenCalledWith('windowCleared', 'info')
    expect(screen.getByLabelText('day(B)')).toBeInTheDocument()
    expect(service.getTimeProfile).toHaveBeenLastCalledWith(
      'multi', 15, { from: '2026-05-15T00:00:00', to: '2026-05-16T00:00:00' })
  })
})
