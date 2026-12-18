import { describe, it, expect } from 'vitest'
import { durationTicks, peakCap, timeTicks } from '../utils/chartScale'

describe('durationTicks', () => {
  it('ends on a round value at or above the maximum, in round steps', () => {
    expect(durationTicks(34_000)).toEqual([0, 10_000, 20_000, 30_000, 40_000])
    expect(durationTicks(4_500)).toEqual([0, 1000, 2000, 3000, 4000, 5000])
    expect(durationTicks(800)).toEqual([0, 200, 400, 600, 800])
  })

  it('still gives an axis when there is nothing to show', () => {
    expect(durationTicks(0)).toEqual([0, 1])
  })
})

describe('peakCap', () => {
  const normal = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200]

  it('cuts at the outer fence when a peak towers over the rest', () => {
    // q1 = 500, q3 = 1000 -> fence 2500
    expect(peakCap([...normal, 34_000])).toBe(2500)
  })

  it('leaves the scale alone without an extreme peak or with too few values', () => {
    expect(peakCap(normal)).toBeNull()
    expect(peakCap([...normal, 3000])).toBeNull()
    expect(peakCap([100, 200, 90_000])).toBeNull()
    expect(peakCap([0, 0, 0, 0, 0, 0, 0, 0, 50])).toBeNull()
  })
})

describe('timeTicks', () => {
  const every = (step: number, from: number, to: number) => {
    const out: number[] = []
    for (let m = from; m <= to; m += step) out.push(m)
    return out
  }

  it('labels round times at a steady gap', () => {
    // 06:00 to 23:30 in 15 min buckets: 17.5 h, so every 2 h
    expect(timeTicks(every(15, 360, 1410))).toEqual([360, 480, 600, 720, 840, 960, 1080, 1200, 1320])
    expect(timeTicks(every(5, 780, 840))).toEqual(every(5, 780, 840))
  })

  it('always labels something', () => {
    expect(timeTicks([])).toEqual([])
    expect(timeTicks([785])).toEqual([785])
  })
})
