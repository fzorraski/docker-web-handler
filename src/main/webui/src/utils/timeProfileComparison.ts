import type { TimeProfile, TimeProfileBucket, TimeWindow } from '../services/logAnalyzerService'

/** B has more (or less) load than A when its calls differ by more than this. */
export const LOAD_THRESHOLD_PCT = 10
/** Same threshold the endpoint comparison uses for faster/slower. */
export const SPEED_THRESHOLD_PCT = 5
/** An endpoint is used more (or less) when its share of calls moves by at least this many points. */
export const SHARE_THRESHOLD_POINTS = 1
/** Fewer calls than this on a side say too little about its speed to draw a conclusion. */
export const MIN_CALLS_FOR_SPEED = 5
/** Against a 0 ms average there is no percentage: B counts as slower from this many ms on. */
export const ZERO_BASELINE_SLOW_MS = 1
/** Name of the slice the server groups rarely called endpoints into. Mirrors TimeProfile.OTHER_ENDPOINTS. */
export const OTHER_ENDPOINTS = '(other endpoints)'

export type LoadVerdict = 'more' | 'less' | 'same' | 'onlyA' | 'onlyB'
export type SpeedVerdict = 'slower' | 'faster' | 'similar'

export interface TimelineRow {
  minuteOfDay: number
  label: string
  aCalls: number
  bCalls: number
  aAvg: number | null
  bAvg: number | null
  aP50: number | null
  bP50: number | null
  aP95: number | null
  bP95: number | null
  /** bCalls - aCalls */
  callsDelta: number
  /** change of B against A, in percent; null when A has no calls */
  callsPct: number | null
  avgPct: number | null
  /** null when both sides are empty */
  load: LoadVerdict | null
  /** null unless both sides have calls */
  speed: SpeedVerdict | null
  /**
   * B is slower although it did not get more load, so volume does not explain it. Only set
   * when both sides have enough calls (MIN_CALLS_FOR_SPEED) for the averages to mean something.
   */
  unexplained: boolean
  /** both sides really observed at least MIN_CALLS_FOR_SPEED calls here, whatever was averaged */
  enoughCalls: boolean
}

/** Minutes of day, `to` exclusive. */
export interface MinuteRange {
  from: number
  to: number
}

export type MixStatus = 'new' | 'gone' | 'more' | 'less' | 'similar'

export interface MixRow {
  endpoint: string
  aCalls: number
  bCalls: number
  /** bCalls - aCalls */
  callsDelta: number
  /** change of B against A, in percent; null when A has no calls */
  callsPct: number | null
  /** percent of the side's calls in the window */
  aShare: number
  bShare: number
  /** bShare - aShare, in percentage points */
  shareDelta: number
  aAvg: number | null
  bAvg: number | null
  avgPct: number | null
  status: MixStatus
}

export interface WindowTotals {
  calls: number
  avg: number | null
}

export interface UsageMix {
  rows: MixRow[]
  a: WindowTotals
  b: WindowTotals
}

export function formatMinuteOfDay(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60) % 24
  const m = minuteOfDay % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** End of a range, where 1440 reads as 24:00 instead of wrapping to 00:00. */
export function formatRangeEnd(minuteOfDay: number): string {
  return minuteOfDay >= 1440 ? '24:00' : formatMinuteOfDay(minuteOfDay)
}

/** The window that covers one calendar day (`date` as yyyy-MM-dd). */
export function dayWindow(date: string): TimeWindow {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return { from: `${date}T00:00:00`, to: `${next.toISOString().slice(0, 10)}T00:00:00` }
}

function pctChange(a: number | null, b: number | null): number | null {
  if (a === null || b === null || a === 0) return null
  return ((b - a) / a) * 100
}

function avgOf(calls: number, totalDurationMs: number): number | null {
  return calls > 0 ? totalDurationMs / calls : null
}

function loadVerdict(aCalls: number, bCalls: number): LoadVerdict | null {
  if (aCalls === 0 && bCalls === 0) return null
  if (aCalls === 0) return 'onlyB'
  if (bCalls === 0) return 'onlyA'
  const pct = ((bCalls - aCalls) / aCalls) * 100
  if (pct > LOAD_THRESHOLD_PCT) return 'more'
  if (pct < -LOAD_THRESHOLD_PCT) return 'less'
  return 'same'
}

/** Speed of B against A. A 0 ms average has no percentage to go by, so the absolute gap decides. */
export function speedVerdict(aAvg: number, bAvg: number): SpeedVerdict {
  if (aAvg === 0) return bAvg >= ZERO_BASELINE_SLOW_MS ? 'slower' : 'similar'
  const pct = ((bAvg - aAvg) / aAvg) * 100
  if (pct > SPEED_THRESHOLD_PCT) return 'slower'
  if (pct < -SPEED_THRESHOLD_PCT) return 'faster'
  return 'similar'
}

/** Calls as shown to the user: per-day averages are fractional, so one decimal is kept. */
export function formatCalls(calls: number): string {
  return calls.toLocaleString(undefined, { maximumFractionDigits: 1 })
}

/**
 * A profile that adds several days together, turned into the average day: calls, time and
 * slow calls divided by the number of days. Averages per call do not change; P50, P95 and max
 * stay those of all the days. A single-day profile comes back as it is.
 */
export function averagePerDay(profile: TimeProfile): TimeProfile {
  const days = profile.days.length
  if (days <= 1) return profile
  return {
    ...profile,
    averagedDays: days,
    buckets: profile.buckets.map(bucket => ({
      ...bucket,
      calls: bucket.calls / days,
      totalDurationMs: bucket.totalDurationMs / days,
      slowCalls: bucket.slowCalls / days,
      endpoints: bucket.endpoints.map(slice => ({
        ...slice,
        calls: slice.calls / days,
        totalDurationMs: slice.totalDurationMs / days,
        slowCalls: slice.slowCalls / days,
      })),
    })),
  }
}

/**
 * How many days the calls of a profile were divided by. Evidence is judged on the calls
 * really observed (the average times this), not on the average: 12 calls over 3 days are 12.
 */
export function observedDays(profile: TimeProfile): number {
  return profile.averagedDays ?? 1
}

/**
 * Makes the two sides name the same endpoints. Each profile keeps only its own most-called
 * endpoints by name and groups the rest, so an endpoint can be named on one side and grouped
 * on the other, where it would read as "gone" or "new". Such an endpoint is moved into the
 * group on the side that names it. A side that grouped nothing is complete: what it does not
 * name it really never called, and nothing is moved on its account.
 */
export function alignFoldedEndpoints(a: TimeProfile, b: TimeProfile): [TimeProfile, TimeProfile] {
  const named = (p: TimeProfile) => {
    const names = new Set<string>()
    for (const bucket of p.buckets) for (const slice of bucket.endpoints) names.add(slice.endpoint)
    return names
  }
  const fold = (p: TimeProfile, other: TimeProfile): TimeProfile => {
    if (!other.foldedEndpoints) return p
    const otherNames = named(other)
    let moved = false
    const buckets = p.buckets.map(bucket => {
      if (bucket.endpoints.every(e => e.endpoint === OTHER_ENDPOINTS || otherNames.has(e.endpoint))) return bucket
      moved = true
      const group = { endpoint: OTHER_ENDPOINTS, calls: 0, totalDurationMs: 0, slowCalls: 0 }
      const kept = bucket.endpoints.filter(e => {
        if (e.endpoint !== OTHER_ENDPOINTS && otherNames.has(e.endpoint)) return true
        group.calls += e.calls
        group.totalDurationMs += e.totalDurationMs
        group.slowCalls += e.slowCalls
        return false
      })
      return { ...bucket, endpoints: [...kept, group] }
    })
    return moved ? { ...p, buckets } : p
  }
  return [fold(a, b), fold(b, a)]
}

/**
 * Lines two profiles up bucket by bucket, from the earliest to the latest bucket either
 * side has, filling the gaps. Profiles with different bucket widths cannot be lined up.
 */
export function compareTimeline(a: TimeProfile, b: TimeProfile): TimelineRow[] {
  if (a.bucketMinutes !== b.bucketMinutes) return []
  const all = [...a.buckets, ...b.buckets]
  if (all.length === 0) return []
  const step = a.bucketMinutes
  const first = Math.min(...all.map(x => x.minuteOfDay))
  const last = Math.max(...all.map(x => x.minuteOfDay))
  const mapA = new Map(a.buckets.map(x => [x.minuteOfDay, x]))
  const mapB = new Map(b.buckets.map(x => [x.minuteOfDay, x]))

  const rows: TimelineRow[] = []
  for (let minute = first; minute <= last; minute += step) {
    const ba: TimeProfileBucket | undefined = mapA.get(minute)
    const bb: TimeProfileBucket | undefined = mapB.get(minute)
    const aCalls = ba?.calls ?? 0
    const bCalls = bb?.calls ?? 0
    const aAvg = ba ? avgOf(ba.calls, ba.totalDurationMs) : null
    const bAvg = bb ? avgOf(bb.calls, bb.totalDurationMs) : null
    const avgPct = pctChange(aAvg, bAvg)
    const load = loadVerdict(aCalls, bCalls)
    const speed = aAvg !== null && bAvg !== null ? speedVerdict(aAvg, bAvg) : null
    const enoughCalls = aCalls * observedDays(a) >= MIN_CALLS_FOR_SPEED && bCalls * observedDays(b) >= MIN_CALLS_FOR_SPEED
    rows.push({
      minuteOfDay: minute,
      label: formatMinuteOfDay(minute),
      aCalls, bCalls, aAvg, bAvg,
      aP50: ba && ba.calls > 0 ? ba.p50DurationMs : null,
      bP50: bb && bb.calls > 0 ? bb.p50DurationMs : null,
      aP95: ba && ba.calls > 0 ? ba.p95DurationMs : null,
      bP95: bb && bb.calls > 0 ? bb.p95DurationMs : null,
      callsDelta: bCalls - aCalls,
      callsPct: pctChange(aCalls, bCalls),
      avgPct,
      load, speed,
      unexplained: speed === 'slower' && load !== 'more' && enoughCalls,
      enoughCalls,
    })
  }
  return rows
}

function inRange(bucket: TimeProfileBucket, range: MinuteRange | null): boolean {
  return !range || (bucket.minuteOfDay >= range.from && bucket.minuteOfDay < range.to)
}

/** One side's traffic over a window of the day (or all of it), in total and per endpoint. */
export function collect(profile: TimeProfile, range: MinuteRange | null) {
  const endpoints = new Map<string, { calls: number; totalDurationMs: number }>()
  let calls = 0
  let totalDurationMs = 0
  let slowCalls = 0
  for (const bucket of profile.buckets) {
    if (!inRange(bucket, range)) continue
    calls += bucket.calls
    totalDurationMs += bucket.totalDurationMs
    slowCalls += bucket.slowCalls
    for (const slice of bucket.endpoints) {
      const acc = endpoints.get(slice.endpoint) ?? { calls: 0, totalDurationMs: 0 }
      acc.calls += slice.calls
      acc.totalDurationMs += slice.totalDurationMs
      endpoints.set(slice.endpoint, acc)
    }
  }
  return { endpoints, calls, totalDurationMs, slowCalls }
}

function mixStatus(aCalls: number, bCalls: number, shareDelta: number): MixStatus {
  if (aCalls === 0) return 'new'
  if (bCalls === 0) return 'gone'
  if (shareDelta >= SHARE_THRESHOLD_POINTS) return 'more'
  if (shareDelta <= -SHARE_THRESHOLD_POINTS) return 'less'
  return 'similar'
}

/**
 * How the calls of each side split across endpoints, over the whole profile or one window
 * of the day. Shares (not raw counts) are compared, so a busier day does not make every
 * endpoint look "more used".
 */
export function usageMix(a: TimeProfile, b: TimeProfile, range: MinuteRange | null = null): UsageMix {
  const ca = collect(a, range)
  const cb = collect(b, range)
  const names = new Set([...ca.endpoints.keys(), ...cb.endpoints.keys()])
  const rows: MixRow[] = []
  for (const endpoint of names) {
    const ea = ca.endpoints.get(endpoint)
    const eb = cb.endpoints.get(endpoint)
    const aCalls = ea?.calls ?? 0
    const bCalls = eb?.calls ?? 0
    const aShare = ca.calls > 0 ? (aCalls / ca.calls) * 100 : 0
    const bShare = cb.calls > 0 ? (bCalls / cb.calls) * 100 : 0
    const aAvg = ea ? avgOf(ea.calls, ea.totalDurationMs) : null
    const bAvg = eb ? avgOf(eb.calls, eb.totalDurationMs) : null
    const shareDelta = bShare - aShare
    rows.push({
      endpoint, aCalls, bCalls, aShare, bShare, shareDelta, aAvg, bAvg,
      callsDelta: bCalls - aCalls,
      callsPct: pctChange(aCalls, bCalls),
      avgPct: pctChange(aAvg, bAvg),
      status: mixStatus(aCalls, bCalls, shareDelta),
    })
  }
  rows.sort((x, y) => Math.abs(y.shareDelta) - Math.abs(x.shareDelta) || x.endpoint.localeCompare(y.endpoint))
  return {
    rows,
    a: { calls: ca.calls, avg: avgOf(ca.calls, ca.totalDurationMs) },
    b: { calls: cb.calls, avg: avgOf(cb.calls, cb.totalDurationMs) },
  }
}

/**
 * The part of a profile that belongs to one endpoint, so its traffic can be lined up over
 * the day like the whole profile. P50, P95 and max are per bucket, not per endpoint, and come
 * back as 0: callers must not show them.
 */
export function restrictToEndpoint(profile: TimeProfile, endpoint: string): TimeProfile {
  const buckets: TimeProfileBucket[] = []
  for (const bucket of profile.buckets) {
    const slice = bucket.endpoints.find(e => e.endpoint === endpoint)
    if (!slice) continue
    buckets.push({
      minuteOfDay: bucket.minuteOfDay,
      calls: slice.calls,
      totalDurationMs: slice.totalDurationMs,
      p50DurationMs: 0,
      p95DurationMs: 0,
      maxDurationMs: 0,
      slowCalls: slice.slowCalls,
      endpoints: [slice],
    })
  }
  return { ...profile, buckets }
}

/** Every endpoint either profile holds, sorted. */
export function endpointNames(a: TimeProfile, b: TimeProfile): string[] {
  const names = new Set<string>()
  for (const profile of [a, b]) {
    for (const bucket of profile.buckets) for (const slice of bucket.endpoints) names.add(slice.endpoint)
  }
  return [...names].sort((x, y) => x.localeCompare(y))
}

/** Length of a window, e.g. "45 min", "2 h", "1 h 30 min". */
export function formatSpan(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** Widens a window outwards to the boundaries of another bucket width, so no selected time is lost. */
export function snapRange(range: MinuteRange, bucketMinutes: number): MinuteRange {
  return {
    from: Math.floor(range.from / bucketMinutes) * bucketMinutes,
    to: Math.ceil(range.to / bucketMinutes) * bucketMinutes,
  }
}

/**
 * The buckets a drag across a chart covers, whichever direction it went: first and last
 * bucket start, both included. Null when either end is not a bucket of the chart, or when
 * the drag never left its first bucket (a plain click selects nothing).
 */
export function dragSelection(
  rows: Pick<TimelineRow, 'label' | 'minuteOfDay'>[], startLabel: unknown, endLabel: unknown,
): { from: number; last: number } | null {
  const start = rows.find(r => r.label === startLabel)
  const end = rows.find(r => r.label === endLabel)
  if (!start || !end || start === end) return null
  return {
    from: Math.min(start.minuteOfDay, end.minuteOfDay),
    last: Math.max(start.minuteOfDay, end.minuteOfDay),
  }
}
