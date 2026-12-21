import { describe, it, expect } from 'vitest'
import type { TimeProfile, TimeProfileBucket } from '../services/logAnalyzerService'
import { buildInsights, volumeVerdict, type Insight } from '../utils/comparisonInsights'

type Slices = Record<string, [calls: number, totalMs: number]>

function bucket(minuteOfDay: number, slices: Slices, slowCalls = 0): TimeProfileBucket {
  const endpoints = Object.entries(slices).map(([endpoint, [calls, totalDurationMs]]) =>
    ({ endpoint, calls, totalDurationMs, slowCalls: 0 }))
  return {
    minuteOfDay, endpoints, slowCalls, p50DurationMs: 0, p95DurationMs: 0, maxDurationMs: 0,
    calls: endpoints.reduce((s, e) => s + e.calls, 0),
    totalDurationMs: endpoints.reduce((s, e) => s + e.totalDurationMs, 0),
  }
}

const profile = (buckets: TimeProfileBucket[]): TimeProfile =>
  ({ version: 1, bucketMinutes: 60, from: null, to: null, days: [], buckets, callsWithoutTimestamp: 0 })

const H = (h: number) => h * 60

function find<K extends Insight['kind']>(insights: Insight[], kind: K) {
  return insights.find(i => i.kind === kind) as Extract<Insight, { kind: K }> | undefined
}

describe('buildInsights', () => {
  it('finds nothing when neither side has calls', () => {
    expect(buildInsights(profile([]), profile([]))).toEqual([])
  })

  it('reports only volume when one side is empty', () => {
    const insights = buildInsights(profile([]), profile([bucket(0, { x: [10, 100] })]))
    expect(insights).toEqual([{ kind: 'volume', tone: 'neutral', aCalls: 0, bCalls: 10, delta: 10, pct: null }])
  })

  it('reports volume and overall speed', () => {
    const insights = buildInsights(
      profile([bucket(0, { x: [100, 10_000] })]),
      profile([bucket(0, { x: [150, 30_000] })]))
    expect(find(insights, 'volume')).toMatchObject({ aCalls: 100, bCalls: 150, delta: 50, pct: 50 })
    expect(find(insights, 'speed')).toMatchObject({ aAvg: 100, bAvg: 200, pct: 100, tone: 'bad' })
  })

  it('attributes a slowdown to the endpoints when the mix did not change', () => {
    const speed = find(buildInsights(
      profile([bucket(0, { fast: [50, 500], heavy: [50, 5000] })]),
      profile([bucket(0, { fast: [50, 1000], heavy: [50, 10_000] })])), 'speed')!
    expect(speed.rateEffect).toBeCloseTo(55)
    expect(speed.mixEffect).toBeCloseTo(0)
  })

  it('attributes a slowdown to the mix when every endpoint kept its speed', () => {
    // Same per-endpoint speed (10ms and 100ms); B just calls the heavy one far more.
    const speed = find(buildInsights(
      profile([bucket(0, { fast: [90, 900], heavy: [10, 1000] })]),
      profile([bucket(0, { fast: [10, 100], heavy: [90, 9000] })])), 'speed')!
    expect(speed.aAvg).toBeCloseTo(19)
    expect(speed.bAvg).toBeCloseTo(91)
    expect(speed.rateEffect).toBeCloseTo(0)
    expect(speed.mixEffect).toBeCloseTo(72)
    expect(speed.tone).toBe('bad')
  })

  it('splits a difference so the two parts always add up to it, new endpoints included', () => {
    const speed = find(buildInsights(
      profile([bucket(0, { x: [80, 8000], y: [20, 4000] })]),
      profile([bucket(0, { x: [40, 6000], y: [40, 4000], brandNew: [20, 20_000] })])), 'speed')!
    expect(speed.rateEffect + speed.mixEffect).toBeCloseTo(speed.bAvg - speed.aAvg)
  })

  it('names the busiest time of each side', () => {
    const peak = find(buildInsights(
      profile([bucket(H(9), { x: [500, 5000] }), bucket(H(13), { x: [100, 1000] })]),
      profile([bucket(H(9), { x: [100, 1000] }), bucket(H(13), { x: [900, 9000] })])), 'peak')
    expect(peak).toMatchObject({ aLabel: '09:00', aCalls: 500, bLabel: '13:00', bCalls: 900 })
  })

  it('counts buckets slower without more load and names the worst', () => {
    const insights = buildInsights(
      profile([bucket(H(9), { x: [100, 10_000] }), bucket(H(10), { x: [100, 10_000] }), bucket(H(11), { x: [100, 10_000] })]),
      profile([bucket(H(9), { x: [100, 15_000] }), bucket(H(10), { x: [100, 30_000] }), bucket(H(11), { x: [300, 90_000] })]))
    expect(find(insights, 'unexplained')).toMatchObject({ count: 2, label: '10:00', pct: 200 })
    // 11:00 is equally slow but had three times the load: not "unexplained".
    expect(find(insights, 'worstBucket')).toBeUndefined()
  })

  it('names the worst bucket with its load when load does explain it', () => {
    const insights = buildInsights(
      profile([bucket(H(9), { x: [100, 10_000] }), bucket(H(10), { x: [100, 10_000] })]),
      profile([bucket(H(9), { x: [100, 10_000] }), bucket(H(10), { x: [300, 90_000] })]))
    expect(find(insights, 'unexplained')).toBeUndefined()
    expect(find(insights, 'worstBucket')).toMatchObject({ label: '10:00', pct: 200 })
  })

  it('reports a slowdown from a 0 ms average instead of calling the speed the same', () => {
    const insights = buildInsights(
      profile([bucket(H(9), { x: [100, 0] })]),
      profile([bucket(H(9), { x: [100, 80_000] })]))
    expect(find(insights, 'speed')).toMatchObject({ tone: 'bad', pct: null })
    expect(find(insights, 'unexplained')).toMatchObject({ count: 1, label: '09:00', pct: null, aAvg: 0, bAvg: 800 })
  })

  it('never names the group of rarely called endpoints in a finding', () => {
    const other = '(other endpoints)'
    const insights = buildInsights(
      profile([bucket(0, { x: [100, 10_000], [other]: [100, 10_000] })]),
      profile([bucket(0, { x: [100, 10_000], [other]: [300, 90_000] })]))
    expect(find(insights, 'slowdownDrivers')).toBeUndefined()
    expect(find(insights, 'usageUp')).toBeUndefined()
    expect(find(insights, 'usageDown')!.items.map(i => i.endpoint)).toEqual(['x'])
  })

  it('ignores buckets and endpoints with too few calls to judge speed', () => {
    const insights = buildInsights(
      profile([bucket(H(9), { big: [1000, 100_000] }), bucket(H(10), { rare: [2, 20] })]),
      profile([bucket(H(9), { big: [1000, 100_000] }), bucket(H(10), { rare: [2, 20_000] })]))
    expect(find(insights, 'unexplained')).toBeUndefined()
    expect(find(insights, 'slowdownDrivers')).toBeUndefined()
  })

  it('ranks endpoints by the total time they add or save in B, not by percentage', () => {
    const insights = buildInsights(
      profile([bucket(0, { busy: [1000, 100_000], rare: [10, 1000], better: [100, 50_000] })]),
      profile([bucket(0, { busy: [1000, 150_000], rare: [10, 10_000], better: [100, 10_000] })]))
    const slowdown = find(insights, 'slowdownDrivers')!
    // busy: +50ms over 1000 calls = 50s. rare: +900ms over 10 calls = 9s.
    expect(slowdown.items.map(i => i.endpoint)).toEqual(['busy', 'rare'])
    expect(slowdown.items[0]).toMatchObject({ aAvg: 100, bAvg: 150, bCalls: 1000, extraMs: 50_000 })
    expect(find(insights, 'speedupDrivers')!.items).toEqual([
      { endpoint: 'better', aAvg: 500, bAvg: 100, bCalls: 100, extraMs: -40_000 }])
  })

  it('lists at most three endpoints per ranking', () => {
    const slices = (ms: number): Slices =>
      Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((n, i) => [n, [100, 100 * ms * (i + 1)]]))
    const slowdown = find(buildInsights(profile([bucket(0, slices(10))]), profile([bucket(0, slices(20))])), 'slowdownDrivers')!
    expect(slowdown.items.map(i => i.endpoint)).toEqual(['e', 'd', 'c'])
  })

  it('names the endpoints used more and less, new and gone included', () => {
    const insights = buildInsights(
      profile([bucket(0, { stock: [90, 900], order: [9, 90], legacy: [1, 10] })]),
      profile([bucket(0, { stock: [40, 400], order: [40, 400], report: [20, 200] })]))
    expect(find(insights, 'usageUp')!.items.map(i => i.endpoint)).toEqual(['order', 'report'])
    expect(find(insights, 'usageUp')!.items[1]).toEqual({ endpoint: 'report', aShare: 0, bShare: 20 })
    expect(find(insights, 'usageDown')!.items.map(i => i.endpoint)).toEqual(['stock', 'legacy'])
  })

  it('reports slow calls only when there are any', () => {
    const quiet = buildInsights(profile([bucket(0, { x: [10, 100] })]), profile([bucket(0, { x: [10, 100] })]))
    expect(find(quiet, 'slowCalls')).toBeUndefined()
    const slow = buildInsights(profile([bucket(0, { x: [10, 100] }, 2)]), profile([bucket(0, { x: [10, 100] }, 7)]))
    expect(find(slow, 'slowCalls')).toEqual({ kind: 'slowCalls', a: 2, b: 7, tone: 'bad' })
  })

  it('restricts every finding to the window', () => {
    const a = profile([bucket(H(9), { x: [100, 10_000] }), bucket(H(13), { x: [100, 10_000] }), bucket(H(14), { x: [50, 5000] })])
    const b = profile([bucket(H(9), { x: [900, 900_000] }), bucket(H(13), { x: [100, 10_000] }), bucket(H(14), { x: [80, 8000] })])
    const insights = buildInsights(a, b, { from: H(13), to: H(15) })
    expect(find(insights, 'volume')).toMatchObject({ aCalls: 150, bCalls: 180 })
    expect(find(insights, 'speed')).toMatchObject({ aAvg: 100, bAvg: 100, tone: 'neutral' })
    expect(find(insights, 'peak')).toMatchObject({ aLabel: '13:00', bLabel: '13:00' })
    expect(find(insights, 'unexplained')).toBeUndefined()
  })

  it('reads in a fixed order: how much, how fast, when, which endpoints', () => {
    const kinds = buildInsights(
      profile([bucket(H(9), { x: [100, 10_000], y: [100, 10_000] }, 1), bucket(H(10), { x: [100, 10_000] })]),
      profile([bucket(H(9), { x: [150, 45_000], y: [20, 1000] }, 3), bucket(H(10), { x: [100, 30_000] })]),
    ).map(i => i.kind)
    expect(kinds).toEqual(['volume', 'speed', 'slowCalls', 'peak', 'unexplained', 'slowdownDrivers', 'speedupDrivers', 'usageUp', 'usageDown'])
  })
})

describe('volumeVerdict', () => {
  it('uses the 10% load threshold and falls back to the sign without a base', () => {
    expect(volumeVerdict(10, 10)).toBe('same')
    expect(volumeVerdict(10.1, 10)).toBe('more')
    expect(volumeVerdict(-11, -11)).toBe('less')
    expect(volumeVerdict(null, 5)).toBe('more')
    expect(volumeVerdict(null, 0)).toBe('same')
  })
})
