import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, createTheme } from '@mui/material'
import type { ReactNode } from 'react'
import type { TimeProfile, TimeProfileBucket } from '../services/logAnalyzerService'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => {
    const short = key.replace('logAnalyzer.compare.', '')
    return opts ? `${short}(${Object.values(opts).join(',')})` : short
  }}),
}))

type ChartProps = Record<string, unknown> & { children?: ReactNode }
// jsdom cannot measure a chart, so the charts are replaced by recorders of what they were given.
const seen = vi.hoisted(() => ({ charts: {} as Record<string, Record<string, unknown>>, yAxes: [] as Record<string, unknown>[], areas: [] as Record<string, unknown>[] }))
vi.mock('recharts', () => {
  const chart = (name: string) => (props: ChartProps) => { seen.charts[name] = props; return <div data-testid={name}>{props.children}</div> }
  const Nothing = () => null
  return {
    ResponsiveContainer: ({ children }: ChartProps) => <div>{children}</div>,
    BarChart: chart('bar'), LineChart: chart('line'),
    YAxis: (props: Record<string, unknown>) => { seen.yAxes.push(props); return null },
    ReferenceArea: (props: Record<string, unknown>) => { seen.areas.push(props); return null },
    Bar: Nothing, Line: Nothing, XAxis: Nothing, CartesianGrid: Nothing, Tooltip: Nothing, Legend: Nothing,
  }
})

import { TimelineCharts } from '../components/log-analyzer/compare/TimelineCharts'
import { compareTimeline, type MinuteRange } from '../utils/timeProfileComparison'

const bucket = (minuteOfDay: number, calls: number, avgMs: number): TimeProfileBucket => ({
  minuteOfDay, calls, totalDurationMs: calls * avgMs, p50DurationMs: avgMs / 2, p95DurationMs: avgMs * 2, maxDurationMs: avgMs * 3, slowCalls: 0,
  endpoints: [{ endpoint: 'x', calls, totalDurationMs: calls * avgMs, slowCalls: 0 }],
})
const profile = (buckets: TimeProfileBucket[]): TimeProfile =>
  ({ version: 1, bucketMinutes: 15, from: null, to: null, days: [], buckets, callsWithoutTimestamp: 0 })

const START = 13 * 60
/** Ten quarter-hours of steady traffic; `peakMs` turns the last one on side B into a peak. */
const rows = (peakMs?: number) => compareTimeline(
  profile(Array.from({ length: 10 }, (_, i) => bucket(START + i * 15, 10, 100 + i * 10))),
  profile(Array.from({ length: 10 }, (_, i) => bucket(START + i * 15, 10, i === 9 && peakMs ? peakMs : 120 + i * 10))))

const show = (props: { peakMs?: number; highlight?: MinuteRange | null; onSelectRange?: (from: number, last: number) => void } = {}) =>
  render(
    <ThemeProvider theme={createTheme()}>
      <TimelineCharts rows={rows(props.peakMs)} labelA="day 14" labelB="day 15"
        highlight={props.highlight} onSelectRange={props.onSelectRange} />
    </ThemeProvider>)

type Pointer = (e: { activeLabel?: string }) => void
const pointer = (chart: 'bar' | 'line', handler: 'onMouseDown' | 'onMouseMove' | 'onMouseUp' | 'onMouseLeave', label?: string) =>
  act(() => (seen.charts[chart][handler] as Pointer)({ activeLabel: label }))
/** Top of the duration axis as last drawn. */
const durationTop = () => {
  const axis = [...seen.yAxes].reverse().find(a => a.domain)!
  return (axis.domain as number[])[1]
}
const lineData = () => seen.charts.line.data as { label: string; bMs: number; bReal: number }[]

beforeEach(() => {
  seen.charts = {}
  seen.yAxes = []
  seen.areas = []
})

describe('TimelineCharts window selection', () => {
  it('reports the buckets dragged over, on either chart and in either direction', () => {
    const onSelectRange = vi.fn()
    show({ onSelectRange })

    pointer('line', 'onMouseDown', '13:15')
    pointer('line', 'onMouseMove', '13:45')
    pointer('line', 'onMouseUp')
    expect(onSelectRange).toHaveBeenLastCalledWith(START + 15, START + 45)

    pointer('bar', 'onMouseDown', '14:30')
    pointer('bar', 'onMouseMove', '14:00')
    pointer('bar', 'onMouseUp')
    expect(onSelectRange).toHaveBeenLastCalledWith(START + 60, START + 90)
  })

  it('shades the stretch while it is being dragged', () => {
    show({ onSelectRange: vi.fn() })
    pointer('line', 'onMouseDown', '13:15')
    pointer('line', 'onMouseMove', '13:45')
    expect(seen.areas.some(a => a.x1 === '13:15' && a.x2 === '13:45')).toBe(true)
  })

  it('selects nothing on a plain click or when the pointer leaves the chart', () => {
    const onSelectRange = vi.fn()
    show({ onSelectRange })

    pointer('line', 'onMouseDown', '13:15')
    pointer('line', 'onMouseUp')
    pointer('line', 'onMouseDown', '13:15')
    pointer('line', 'onMouseMove', '13:45')
    pointer('line', 'onMouseLeave')
    pointer('line', 'onMouseUp')
    expect(onSelectRange).not.toHaveBeenCalled()
  })

  it('offers no selection, and no hint, when nobody listens for it', () => {
    show()
    expect(seen.charts.line.onMouseDown).toBeUndefined()
    expect(screen.queryByText('chartDragHint')).not.toBeInTheDocument()
  })

  it('shades the window in use from its first to its last bucket', () => {
    show({ highlight: { from: START + 30, to: START + 60 } })
    expect(seen.areas.some(a => a.x1 === '13:30' && a.x2 === '13:45')).toBe(true)
  })
})

describe('TimelineCharts duration scale', () => {
  it('shows the real scale by default, even with an extreme peak', () => {
    show({ peakMs: 34_000 })
    expect(durationTop()).toBe(40_000)
    expect(lineData()[9].bMs).toBe(34_000)
    expect(screen.queryByText(/^clippedHint/)).not.toBeInTheDocument()
  })

  it('cuts the peak on request, keeping its real value for the tooltip', async () => {
    const user = userEvent.setup()
    show({ peakMs: 34_000 })

    await user.click(screen.getByRole('switch', { name: 'clipPeaks' }))
    expect(durationTop()).toBeLessThan(1000)
    expect(lineData()[9].bMs).toBe(durationTop())
    expect(lineData()[9].bReal).toBe(34_000)
    expect(screen.getByText('clippedHint(1)')).toBeInTheDocument()
  })

  it('does not offer to cut when no value towers over the rest', () => {
    show()
    expect(screen.queryByRole('switch', { name: 'clipPeaks' })).not.toBeInTheDocument()
  })

  it('switches the duration chart between the average, the P50 and the P95', async () => {
    const user = userEvent.setup()
    show()
    expect(lineData()[0].bMs).toBe(120)
    await user.click(screen.getByRole('button', { name: 'P50' }))
    expect(lineData()[0].bMs).toBe(60)
    await user.click(screen.getByRole('button', { name: 'P95' }))
    expect(lineData()[0].bMs).toBe(240)
  })
})
