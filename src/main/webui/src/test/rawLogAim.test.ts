import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { aimAtRow, AIM_MAX_TRIES, AIM_RETRY_MS } from '../components/log-analyzer/rawlog/aim'

describe('aiming at a raw log row', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('scrolls again while a long line above keeps pushing the row off screen', () => {
    // the row is at index 50; the first two scrolls land above it, as when rows are measured late
    const ranges = [{ startIndex: 0, stopIndex: 10 }, { startIndex: 15, stopIndex: 25 }, { startIndex: 20, stopIndex: 30 }]
    const scrollTo = vi.fn()
    let check = 0
    aimAtRow({ indexOf: () => 50, visibleRange: () => ranges[check++] ?? { startIndex: 45, stopIndex: 55 }, scrollTo })
    vi.advanceTimersByTime(AIM_RETRY_MS * 20)
    // 3 misses, then one more scroll after the first check that found it on screen
    expect(scrollTo).toHaveBeenCalledTimes(4)
    expect(scrollTo).toHaveBeenLastCalledWith(50)
  })

  it('stops quickly when the first scroll lands', () => {
    const scrollTo = vi.fn()
    aimAtRow({ indexOf: () => 5, visibleRange: () => ({ startIndex: 0, stopIndex: 10 }), scrollTo })
    vi.advanceTimersByTime(AIM_RETRY_MS * 20)
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('follows the row when lines loaded above move its index', () => {
    const scrollTo = vi.fn()
    let index = 50
    aimAtRow({ indexOf: () => index, visibleRange: () => ({ startIndex: 0, stopIndex: 10 }), scrollTo })
    index = 1050
    vi.advanceTimersByTime(AIM_RETRY_MS)
    expect(scrollTo.mock.calls.map(c => c[0])).toEqual([50, 1050])
  })

  it('gives up when the row never stays on screen', () => {
    const scrollTo = vi.fn()
    aimAtRow({ indexOf: () => 50, visibleRange: () => ({ startIndex: 0, stopIndex: 10 }), scrollTo })
    vi.advanceTimersByTime(AIM_RETRY_MS * 100)
    expect(scrollTo).toHaveBeenCalledTimes(AIM_MAX_TRIES)
  })

  it('stops when cancelled, and when the row is gone', () => {
    const scrollTo = vi.fn()
    const cancel = aimAtRow({ indexOf: () => 50, visibleRange: () => ({ startIndex: 0, stopIndex: 10 }), scrollTo })
    cancel()
    vi.advanceTimersByTime(AIM_RETRY_MS * 20)
    expect(scrollTo).toHaveBeenCalledTimes(1)

    const gone = vi.fn()
    aimAtRow({ indexOf: () => -1, visibleRange: () => ({ startIndex: 0, stopIndex: 10 }), scrollTo: gone })
    vi.advanceTimersByTime(AIM_RETRY_MS * 20)
    expect(gone).not.toHaveBeenCalled()
  })
})
