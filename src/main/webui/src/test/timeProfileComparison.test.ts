import { describe, it, expect } from 'vitest'
import type { TimeProfile, TimeProfileBucket } from '../services/logAnalyzerService'
import {
  compareTimeline, usageMix, formatMinuteOfDay, formatRangeEnd, dayWindow, restrictToEndpoint, endpointNames, formatSpan, snapRange, averagePerDay, formatCalls, dragSelection, alignFoldedEndpoints, OTHER_ENDPOINTS,
} from '../utils/timeProfileComparison'

type Slices = Record<string, [calls: number, totalMs: number]>

function bucket(minuteOfDay: number, slices: Slices, p95 = 0): TimeProfileBucket {
  const endpoints = Object.entries(slices).map(([endpoint, [calls, totalDurationMs]]) =>
    ({ endpoint, calls, totalDurationMs, slowCalls: 0 }))
  return {
    minuteOfDay,
    calls: endpoints.reduce((s, e) => s + e.calls, 0),
    totalDurationMs: endpoints.reduce((s, e) => s + e.totalDurationMs, 0),
    p50DurationMs: p95, p95DurationMs: p95, maxDurationMs: p95, slowCalls: 0, endpoints,
  }
}

function profile(buckets: TimeProfileBucket[], bucketMinutes = 60): TimeProfile {
  return { version: 1, bucketMinutes, from: null, to: null, days: [], buckets, callsWithoutTimestamp: 0 }
}

const H = (h: number) => h * 60

describe('formatting helpers', () => {
  it('formats minutes of day', () => {
    expect(formatMinuteOfDay(0)).toBe('00:00')
    expect(formatMinuteOfDay(13 * 60 + 5)).toBe('13:05')
    expect(formatRangeEnd(1440)).toBe('24:00')
    expect(formatRangeEnd(H(15))).toBe('15:00')
  })

  it('builds the window of one day, across month and year ends', () => {
    expect(dayWindow('2026-05-15')).toEqual({ from: '2026-05-15T00:00:00', to: '2026-05-16T00:00:00' })
    expect(dayWindow('2026-12-31')).toEqual({ from: '2026-12-31T00:00:00', to: '2027-01-01T00:00:00' })
    expect(dayWindow('2028-02-28').to).toBe('2028-02-29T00:00:00')
  })
})

describe('compareTimeline', () => {
  it('returns nothing for empty profiles or different bucket widths', () => {
    expect(compareTimeline(profile([]), profile([]))).toEqual([])
    expect(compareTimeline(profile([bucket(0, { x: [1, 1] })], 15), profile([bucket(0, { x: [1, 1] })], 60))).toEqual([])
  })

  it('spans from the earliest to the latest bucket and fills gaps', () => {
    const rows = compareTimeline(
      profile([bucket(H(13), { x: [10, 1000] })]),
      profile([bucket(H(15), { x: [10, 1000] })]))
    expect(rows.map(r => r.label)).toEqual(['13:00', '14:00', '15:00'])
    expect(rows[0].load).toBe('onlyA')
    expect(rows[1]).toMatchObject({ aCalls: 0, bCalls: 0, load: null, speed: null, aAvg: null, callsPct: null })
    expect(rows[2]).toMatchObject({ load: 'onlyB', callsDelta: 10, callsPct: null })
    expect(rows.every(r => !r.unexplained)).toBe(true)
  })

  it('computes averages, P95 and percentage changes', () => {
    const [row] = compareTimeline(
      profile([bucket(H(13), { x: [100, 10_000] }, 250)]),
      profile([bucket(H(13), { x: [150, 30_000] }, 500)]))
    expect(row).toMatchObject({ aAvg: 100, bAvg: 200, aP95: 250, bP95: 500, callsDelta: 50, callsPct: 50, avgPct: 100 })
    expect(row.load).toBe('more')
    expect(row.speed).toBe('slower')
  })

  it('applies the load threshold of 10% and the speed threshold of 5%', () => {
    const cmp = (bCalls: number, bTotal: number) => compareTimeline(
      profile([bucket(0, { x: [100, 10_000] })]),
      profile([bucket(0, { x: [bCalls, bTotal] })]))[0]
    expect(cmp(110, 11_000)).toMatchObject({ load: 'same', speed: 'similar' })
    expect(cmp(111, 11_100)).toMatchObject({ load: 'more' })
    expect(cmp(89, 8_900)).toMatchObject({ load: 'less' })
    expect(cmp(100, 10_500)).toMatchObject({ speed: 'similar' })
    expect(cmp(100, 10_600)).toMatchObject({ speed: 'slower' })
    expect(cmp(100, 9_400)).toMatchObject({ speed: 'faster' })
  })

  it('flags slower buckets that more load does not explain', () => {
    const cmp = (bCalls: number, bAvg: number) => compareTimeline(
      profile([bucket(0, { x: [100, 10_000] })]),
      profile([bucket(0, { x: [bCalls, bCalls * bAvg] })]))[0]
    expect(cmp(100, 200).unexplained).toBe(true)   // same load, slower
    expect(cmp(50, 200).unexplained).toBe(true)    // less load, slower
    expect(cmp(200, 200).unexplained).toBe(false)  // more load explains it
    expect(cmp(100, 50).unexplained).toBe(false)   // faster
  })

  it('calls B slower against a 0 ms average, where there is no percentage', () => {
    const [row] = compareTimeline(
      profile([bucket(0, { x: [10, 0] })]),
      profile([bucket(0, { x: [10, 500] })]))
    expect(row.avgPct).toBeNull()
    expect(row.speed).toBe('slower')
    expect(row.unexplained).toBe(true)
    const [still] = compareTimeline(
      profile([bucket(0, { x: [10, 0] })]),
      profile([bucket(0, { x: [10, 0] })]))
    expect(still.speed).toBe('similar')
  })

  it('does not flag a bucket as unexplained on a handful of calls', () => {
    const [row] = compareTimeline(
      profile([bucket(0, { x: [2, 20] })]),
      profile([bucket(0, { x: [2, 2000] })]))
    expect(row.speed).toBe('slower')
    expect(row.unexplained).toBe(false)
  })
})

describe('averagePerDay', () => {
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ date: `2026-05-1${i}`, calls: 1 }))

  it('leaves a single-day profile untouched', () => {
    const one = { ...profile([bucket(0, { x: [30, 3000] })]), days: days(1) }
    expect(averagePerDay(one)).toBe(one)
  })

  it('divides calls and time by the number of days, keeping the average per call', () => {
    const three = { ...profile([bucket(0, { x: [30, 3000], y: [10, 500] }, 400)]), days: days(3) }
    const [b] = averagePerDay(three).buckets
    expect(b.calls).toBeCloseTo(40 / 3)
    expect(b.totalDurationMs / b.calls).toBeCloseTo(3500 / 40)
    expect(b.p95DurationMs).toBe(400)
    expect(b.endpoints[0]).toMatchObject({ endpoint: 'x', calls: 10, totalDurationMs: 1000 })
    expect(formatCalls(b.calls)).toBe((13.3).toLocaleString())
  })
})

describe('usageMix', () => {
  const a = profile([
    bucket(H(13), { 'Order/verify': [10, 1000], 'Stock/list': [90, 9000] }),
    bucket(H(14), { 'Stock/list': [100, 10_000] }),
  ])
  const b = profile([
    bucket(H(13), { 'Order/verify': [60, 12_000], 'Stock/list': [40, 4000] }),
    bucket(H(14), { 'Stock/list': [50, 5000], 'Report/run': [50, 50_000] }),
  ])

  it('compares shares over the whole profile and orders by biggest change', () => {
    const mix = usageMix(a, b)
    expect(mix.a).toEqual({ calls: 200, avg: 100 })
    expect(mix.b.calls).toBe(200)
    expect(mix.rows.map(r => r.endpoint)).toEqual(['Stock/list', 'Order/verify', 'Report/run'])
    const stock = mix.rows[0]
    expect(stock).toMatchObject({ callsDelta: -100, aCalls: 190, bCalls: 90, aShare: 95, bShare: 45, shareDelta: -50, status: 'less' })
    expect(mix.rows[1]).toMatchObject({ aShare: 5, bShare: 30, status: 'more', aAvg: 100, bAvg: 200, avgPct: 100 })
    expect(mix.rows[2]).toMatchObject({ aCalls: 0, callsDelta: 50, callsPct: null, status: 'new', aAvg: null, avgPct: null })
  })

  it('restricts to a window of the day, end exclusive', () => {
    const mix = usageMix(a, b, { from: H(13), to: H(14) })
    expect(mix.a.calls).toBe(100)
    expect(mix.b.calls).toBe(100)
    expect(mix.rows.map(r => r.endpoint).sort()).toEqual(['Order/verify', 'Stock/list'])
    expect(mix.rows.find(r => r.endpoint === 'Order/verify')).toMatchObject({ aShare: 10, bShare: 60, shareDelta: 50 })
  })

  it('marks endpoints that disappeared and small moves as similar', () => {
    const mix = usageMix(
      profile([bucket(0, { old: [1, 10], x: [500, 5000], y: [499, 4990] })]),
      profile([bucket(0, { x: [503, 5030], y: [497, 4970] })]))
    expect(mix.rows.find(r => r.endpoint === 'old')?.status).toBe('gone')
    expect(mix.rows.find(r => r.endpoint === 'x')?.status).toBe('similar')
  })

  it('does not let a busier day make every endpoint look more used', () => {
    const mix = usageMix(
      profile([bucket(0, { x: [50, 500], y: [50, 500] })]),
      profile([bucket(0, { x: [500, 5000], y: [500, 5000] })]))
    expect(mix.rows.every(r => r.status === 'similar' && r.shareDelta === 0)).toBe(true)
  })

  it('handles an empty window', () => {
    const mix = usageMix(a, b, { from: 0, to: 60 })
    expect(mix).toEqual({ rows: [], a: { calls: 0, avg: null }, b: { calls: 0, avg: null } })
  })
})

describe('restrictToEndpoint', () => {
  const a = profile([
    bucket(H(13), { 'Order/verify': [10, 1000], 'Stock/list': [90, 9000] }, 400),
    bucket(H(14), { 'Stock/list': [100, 10_000] }, 400),
  ])
  const b = profile([bucket(H(13), { 'Order/verify': [60, 12_000] }, 900), bucket(H(15), { 'Report/run': [5, 50] })])

  it('keeps only the buckets and numbers of that endpoint, and drops the P95 it cannot know', () => {
    const only = restrictToEndpoint(a, 'Order/verify')
    expect(only.buckets).toHaveLength(1)
    expect(only.buckets[0]).toMatchObject({ minuteOfDay: H(13), calls: 10, totalDurationMs: 1000, p95DurationMs: 0 })
    expect(only.bucketMinutes).toBe(a.bucketMinutes)
    expect(restrictToEndpoint(a, 'missing').buckets).toEqual([])
  })

  it('lines one endpoint up over the day', () => {
    const rows = compareTimeline(restrictToEndpoint(a, 'Order/verify'), restrictToEndpoint(b, 'Order/verify'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ label: '13:00', aCalls: 10, bCalls: 60, callsDelta: 50, aAvg: 100, bAvg: 200 })
  })

  it('lists the endpoints of both profiles once, sorted', () => {
    expect(endpointNames(a, b)).toEqual(['Order/verify', 'Report/run', 'Stock/list'])
    expect(endpointNames(profile([]), profile([]))).toEqual([])
  })
})

describe('window helpers', () => {
  it('formats the length of a window', () => {
    expect(formatSpan(15)).toBe('15 min')
    expect(formatSpan(60)).toBe('1 h')
    expect(formatSpan(120)).toBe('2 h')
    expect(formatSpan(90)).toBe('1 h 30 min')
  })

  it('widens a window outwards to another bucket width and leaves an aligned one alone', () => {
    expect(snapRange({ from: H(13) + 15, to: H(14) + 15 }, 60)).toEqual({ from: H(13), to: H(15) })
    expect(snapRange({ from: H(13) + 15, to: H(13) + 45 }, 30)).toEqual({ from: H(13), to: H(14) })
    expect(snapRange({ from: H(13), to: H(15) }, 15)).toEqual({ from: H(13), to: H(15) })
    expect(snapRange({ from: H(23), to: 1440 }, 60)).toEqual({ from: H(23), to: 1440 })
  })
})

describe('dragSelection', () => {
  const rows = [780, 795, 810, 825].map(minuteOfDay => ({ minuteOfDay, label: formatMinuteOfDay(minuteOfDay) }))

  it('covers the dragged buckets in either direction', () => {
    expect(dragSelection(rows, '13:00', '13:30')).toEqual({ from: 780, last: 810 })
    expect(dragSelection(rows, '13:45', '13:15')).toEqual({ from: 795, last: 825 })
  })

  it('selects nothing for a plain click or a label outside the chart', () => {
    expect(dragSelection(rows, '13:15', '13:15')).toBeNull()
    expect(dragSelection(rows, '13:15', undefined)).toBeNull()
    expect(dragSelection(rows, '09:00', '13:15')).toBeNull()
  })
})

describe('alignFoldedEndpoints', () => {
  it('groups an endpoint on the side that names it when the other side may have grouped it', () => {
    const a = profile([bucket(0, { busy: [100, 1000], edge: [5, 50] })])
    const b = { ...profile([bucket(0, { busy: [100, 1000], [OTHER_ENDPOINTS]: [9, 90] })]), foldedEndpoints: 4 }
    const [alignedA, alignedB] = alignFoldedEndpoints(a, b)

    expect(alignedA.buckets[0].endpoints).toEqual([
      { endpoint: 'busy', calls: 100, totalDurationMs: 1000, slowCalls: 0 },
      { endpoint: OTHER_ENDPOINTS, calls: 5, totalDurationMs: 50, slowCalls: 0 },
    ])
    expect(alignedA.buckets[0].calls).toBe(105)
    expect(alignedB).toBe(b)
    // "edge" no longer reads as gone in B.
    expect(usageMix(alignedA, alignedB).rows.map(r => r.endpoint).sort()).toEqual([OTHER_ENDPOINTS, 'busy'])
  })

  it('leaves both sides alone when nothing was grouped: an absent endpoint is really absent', () => {
    const a = profile([bucket(0, { busy: [100, 1000], edge: [5, 50] })])
    const b = profile([bucket(0, { busy: [100, 1000] })])
    const [alignedA, alignedB] = alignFoldedEndpoints(a, b)
    expect(alignedA).toBe(a)
    expect(alignedB).toBe(b)
  })
})

describe('evidence on averaged sides', () => {
  it('judges the calls really observed, not the per-day average', () => {
    const days = [1, 2, 3].map(d => ({ date: `2026-05-1${d}`, calls: 1 }))
    // 12 calls over 3 days average 4 a day, below the minimum of 5, but 12 were observed.
    const a = averagePerDay({ ...profile([bucket(0, { x: [12, 1200] })]), days })
    const b = averagePerDay({ ...profile([bucket(0, { x: [12, 6000] })]), days })
    const [row] = compareTimeline(a, b)
    expect(row.aCalls).toBe(4)
    expect(row.enoughCalls).toBe(true)
    expect(row.unexplained).toBe(true)
  })
})
