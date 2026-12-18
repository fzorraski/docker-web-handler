/** Step sizes, in ms, a duration axis may use: they read as round values (500ms, 2s, 30s, 5m). */
const DURATION_STEPS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000,
  60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000,
]
/** Gaps, in minutes, between the times labelled on a time-of-day axis. */
const TIME_STEPS = [5, 10, 15, 30, 60, 120, 180, 240, 360]

/** Ticks from 0 to a round value at or above `max`, in round steps, at most `maxTicks` above 0. */
export function durationTicks(max: number, maxTicks = 5): number[] {
  const step = DURATION_STEPS.find(s => max / s <= maxTicks) ?? Math.ceil(max / maxTicks)
  const top = Math.max(1, Math.ceil(max / step)) * step
  const ticks: number[] = []
  for (let v = 0; v <= top; v += step) ticks.push(v)
  return ticks
}

/**
 * Where to cut a duration axis so that a few extreme peaks do not flatten everything else:
 * the outer fence (third quartile plus three times the interquartile range). Null when no
 * value is beyond it, or when there are too few values to tell a peak from the norm.
 */
export function peakCap(values: number[]): number | null {
  if (values.length < 8) return null
  const sorted = [...values].sort((x, y) => x - y)
  const quantile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]
  const q1 = quantile(0.25)
  const q3 = quantile(0.75)
  const fence = q3 + 3 * (q3 - q1)
  const max = sorted[sorted.length - 1]
  // Cutting is only worth it when the peak towers over the rest, not when it is slightly above.
  return fence > 0 && max > fence * 2 ? fence : null
}

/** The bucket starts to label on a time-of-day axis: round times, at most `maxTicks` of them. */
export function timeTicks(minutes: number[], maxTicks = 14): number[] {
  if (minutes.length === 0) return []
  const span = minutes[minutes.length - 1] - minutes[0]
  const step = TIME_STEPS.find(s => span / s <= maxTicks) ?? TIME_STEPS[TIME_STEPS.length - 1]
  const ticks = minutes.filter(m => m % step === 0)
  // A profile narrower than one step still gets a label.
  return ticks.length > 0 ? ticks : [minutes[0]]
}
