import type { TimeProfile } from '../services/logAnalyzerService'
import {
  LOAD_THRESHOLD_PCT, MIN_CALLS_FOR_SPEED, OTHER_ENDPOINTS, SPEED_THRESHOLD_PCT, collect, compareTimeline, observedDays,
  speedVerdict, usageMix,
  type MinuteRange,
} from './timeProfileComparison'

export { MIN_CALLS_FOR_SPEED }
/** How many endpoints each ranked finding names. */
export const TOP_ENDPOINTS = 3

/** Whether the finding is good or bad news for side B, or neither. */
export type Tone = 'good' | 'bad' | 'neutral'

export interface EndpointDriver {
  endpoint: string
  aAvg: number
  bAvg: number
  bCalls: number
  /** time B spent on this endpoint beyond (or, negative, below) what A's speed would have cost */
  extraMs: number
}

export interface UsageShift {
  endpoint: string
  aShare: number
  bShare: number
}

export type Insight =
  | { kind: 'volume'; tone: Tone; aCalls: number; bCalls: number; delta: number; pct: number | null }
  | {
      kind: 'speed'; tone: Tone; aAvg: number; bAvg: number; pct: number | null
      /** part of (bAvg - aAvg) that comes from endpoints responding slower or faster */
      rateEffect: number
      /** part that comes from calling a different mix of endpoints */
      mixEffect: number
    }
  | { kind: 'peak'; tone: Tone; aLabel: string; aCalls: number; bLabel: string; bCalls: number }
  | { kind: 'slowCalls'; tone: Tone; a: number; b: number }
  /** pct is null when A averaged 0 ms in that bucket; aAvg and bAvg then tell the size */
  | { kind: 'unexplained'; tone: Tone; count: number; label: string; aAvg: number; bAvg: number; pct: number | null }
  | { kind: 'worstBucket'; tone: Tone; label: string; aAvg: number; bAvg: number; pct: number | null }
  | { kind: 'slowdownDrivers'; tone: Tone; items: EndpointDriver[] }
  | { kind: 'speedupDrivers'; tone: Tone; items: EndpointDriver[] }
  | { kind: 'usageUp'; tone: Tone; items: UsageShift[] }
  | { kind: 'usageDown'; tone: Tone; items: UsageShift[] }

function speedTone(aAvg: number, bAvg: number): Tone {
  const verdict = speedVerdict(aAvg, bAvg)
  return verdict === 'slower' ? 'bad' : verdict === 'faster' ? 'good' : 'neutral'
}

/**
 * Conclusions drawn from two profiles, over the whole day or one window of it, in the
 * order they should be read. Nothing here is a new measurement: each finding restates the
 * tables as an answer (how much, when, which endpoints, and why).
 */
export function buildInsights(a: TimeProfile, b: TimeProfile, range: MinuteRange | null = null): Insight[] {
  const ca = collect(a, range)
  const cb = collect(b, range)
  if (ca.calls === 0 && cb.calls === 0) return []

  const insights: Insight[] = []
  const delta = cb.calls - ca.calls
  const volumePct = ca.calls > 0 ? (delta / ca.calls) * 100 : null
  insights.push({ kind: 'volume', tone: 'neutral', aCalls: ca.calls, bCalls: cb.calls, delta, pct: volumePct })
  // With one side empty there is nothing to compare speed, timing or usage against.
  if (ca.calls === 0 || cb.calls === 0) return insights

  // Overall speed, split into "endpoints responding differently" and "a different mix of
  // endpoints". expectedB is what B's mix would have averaged at A's per-endpoint speed;
  // an endpoint A never called has no A speed, so it counts as mix only.
  const aAvg = ca.totalDurationMs / ca.calls
  const bAvg = cb.totalDurationMs / cb.calls
  let expectedB = 0
  for (const [endpoint, eb] of cb.endpoints) {
    const ea = ca.endpoints.get(endpoint)
    const reference = ea && ea.calls > 0 ? ea.totalDurationMs / ea.calls : eb.totalDurationMs / eb.calls
    expectedB += (eb.calls / cb.calls) * reference
  }
  const speedPct = aAvg > 0 ? ((bAvg - aAvg) / aAvg) * 100 : null
  insights.push({
    kind: 'speed', tone: speedTone(aAvg, bAvg), aAvg, bAvg, pct: speedPct,
    rateEffect: bAvg - expectedB, mixEffect: expectedB - aAvg,
  })

  if (ca.slowCalls > 0 || cb.slowCalls > 0) {
    insights.push({
      kind: 'slowCalls', a: ca.slowCalls, b: cb.slowCalls,
      tone: cb.slowCalls > ca.slowCalls ? 'bad' : cb.slowCalls < ca.slowCalls ? 'good' : 'neutral',
    })
  }

  const rows = compareTimeline(a, b)
    .filter(r => !range || (r.minuteOfDay >= range.from && r.minuteOfDay < range.to))
  if (rows.length > 1) {
    const peakA = rows.reduce((m, r) => r.aCalls > m.aCalls ? r : m)
    const peakB = rows.reduce((m, r) => r.bCalls > m.bCalls ? r : m)
    insights.push({
      kind: 'peak', tone: 'neutral',
      aLabel: peakA.label, aCalls: peakA.aCalls, bLabel: peakB.label, bCalls: peakB.bCalls,
    })
  }

  const slower = rows
    .filter(r => r.speed === 'slower' && r.enoughCalls)
    // A slowdown from 0 ms has no percentage and ranks above any that has one.
    .sort((x, y) => (y.avgPct ?? Infinity) - (x.avgPct ?? Infinity) || (y.bAvg! - y.aAvg!) - (x.bAvg! - x.aAvg!))
  const unexplained = slower.filter(r => r.unexplained)
  if (unexplained.length > 0) {
    insights.push({
      kind: 'unexplained', tone: 'bad', count: unexplained.length,
      label: unexplained[0].label, aAvg: unexplained[0].aAvg!, bAvg: unexplained[0].bAvg!, pct: unexplained[0].avgPct,
    })
  }
  // The single worst bucket, unless the finding above already names it.
  if (slower.length > 0 && !slower[0].unexplained) {
    const worst = slower[0]
    insights.push({
      kind: 'worstBucket', tone: 'bad', label: worst.label,
      aAvg: worst.aAvg!, bAvg: worst.bAvg!, pct: worst.avgPct,
    })
  }

  const mix = usageMix(a, b, range)
  // The group of rarely called endpoints is not one endpoint: naming it in a finding says nothing.
  const named = mix.rows.filter(r => r.endpoint !== OTHER_ENDPOINTS)
  const drivers: EndpointDriver[] = named
    .filter(r => r.aCalls * observedDays(a) >= MIN_CALLS_FOR_SPEED && r.bCalls * observedDays(b) >= MIN_CALLS_FOR_SPEED
      && r.aAvg !== null && r.bAvg !== null && r.avgPct !== null && Math.abs(r.avgPct) > SPEED_THRESHOLD_PCT)
    .map(r => ({
      endpoint: r.endpoint, aAvg: r.aAvg!, bAvg: r.bAvg!, bCalls: r.bCalls,
      extraMs: r.bCalls * (r.bAvg! - r.aAvg!),
    }))
  const slowdown = drivers.filter(d => d.extraMs > 0).sort((x, y) => y.extraMs - x.extraMs).slice(0, TOP_ENDPOINTS)
  const speedup = drivers.filter(d => d.extraMs < 0).sort((x, y) => x.extraMs - y.extraMs).slice(0, TOP_ENDPOINTS)
  if (slowdown.length > 0) insights.push({ kind: 'slowdownDrivers', tone: 'bad', items: slowdown })
  if (speedup.length > 0) insights.push({ kind: 'speedupDrivers', tone: 'good', items: speedup })

  const shift = (r: { endpoint: string; aShare: number; bShare: number }): UsageShift =>
    ({ endpoint: r.endpoint, aShare: r.aShare, bShare: r.bShare })
  // usageMix orders by the size of the move, so the first of each direction are the biggest.
  const up = named.filter(r => r.status === 'more' || r.status === 'new').slice(0, TOP_ENDPOINTS).map(shift)
  const down = named.filter(r => r.status === 'less' || r.status === 'gone').slice(0, TOP_ENDPOINTS).map(shift)
  if (up.length > 0) insights.push({ kind: 'usageUp', tone: 'neutral', items: up })
  if (down.length > 0) insights.push({ kind: 'usageDown', tone: 'neutral', items: down })

  return insights
}

/** Whether B's volume counts as more, less or the same, by the load threshold. */
export function volumeVerdict(pct: number | null, delta: number): 'more' | 'less' | 'same' {
  if (pct === null) return delta > 0 ? 'more' : delta < 0 ? 'less' : 'same'
  return pct > LOAD_THRESHOLD_PCT ? 'more' : pct < -LOAD_THRESHOLD_PCT ? 'less' : 'same'
}
