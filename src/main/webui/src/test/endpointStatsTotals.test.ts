import { describe, it, expect } from 'vitest'
import { formatRate, formatShare, formatTotalTime, rateSeverity, totalTimeMs } from '../components/log-analyzer/EndpointStatsTab'

describe('endpoint total time', () => {
  it('is calls times average', () => {
    expect(totalTimeMs({ callCount: 8243, avgDurationMs: 391 })).toBe(3_223_013)
    expect(totalTimeMs({ callCount: 0, avgDurationMs: 500 })).toBe(0)
  })

  it('is shown in the unit that fits', () => {
    expect(formatTotalTime(850)).toBe('850ms')
    expect(formatTotalTime(42_300)).toBe('42.3s')
    expect(formatTotalTime(3_223_013)).toBe('53.7m')
    expect(formatTotalTime(9_643_000)).toBe('2.7h')
  })

  it('keeps small shares readable', () => {
    expect(formatShare(0.334)).toBe('33%')
    expect(formatShare(0.0797)).toBe('8.0%')
    expect(formatShare(0.0004)).toBe('<0.1%')
    expect(formatShare(0)).toBe('0.0%')
  })

  it('does not round a small rate down to zero', () => {
    expect(formatRate(3, 4574)).toBe('<1%')
    expect(formatRate(322, 8243)).toBe('4%')
    expect(formatRate(209, 773)).toBe('27%')
    expect(formatRate(0, 100)).toBe('0%')
    expect(formatRate(5, 0)).toBe('0%')
  })

  it('is louder the larger the rate', () => {
    expect(rateSeverity(0, 100)).toBe('none')
    expect(rateSeverity(3, 4574)).toBe('low')
    expect(rateSeverity(322, 8243)).toBe('warning')
    expect(rateSeverity(10, 100)).toBe('warning')
    expect(rateSeverity(209, 773)).toBe('error')
  })
})
