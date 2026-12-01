import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('useCoalescedRefresh', () => {
  it('turns a burst into one refresh after a quiet moment', () => {
    const refresh = vi.fn()
    const { result } = renderHook(() => useCoalescedRefresh(refresh))
    result.current.schedule()
    vi.advanceTimersByTime(100)
    result.current.schedule()
    vi.advanceTimersByTime(249)
    expect(refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('refreshes within a second even when events never stop', () => {
    const refresh = vi.fn()
    const { result } = renderHook(() => useCoalescedRefresh(refresh))
    for (let elapsed = 0; elapsed < 1000; elapsed += 100) {
      result.current.schedule()
      vi.advanceTimersByTime(100)
    }
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('drops a pending refresh on cancel and on unmount', () => {
    const refresh = vi.fn()
    const { result, unmount } = renderHook(() => useCoalescedRefresh(refresh))
    result.current.schedule()
    result.current.cancel()
    result.current.schedule()
    unmount()
    vi.advanceTimersByTime(2000)
    expect(refresh).not.toHaveBeenCalled()
  })
})
