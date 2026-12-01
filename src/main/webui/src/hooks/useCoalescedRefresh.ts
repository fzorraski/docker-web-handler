// Collapses a burst of update events into one refresh: it waits for a short quiet
// period, but never longer than a ceiling, so a steady stream cannot postpone it for ever.
import { useCallback, useEffect, useRef } from 'react'

const QUIET_MS = 250
const MAX_WAIT_MS = 1000

export function useCoalescedRefresh(refresh: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingSince = useRef<number | null>(null)

  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    pendingSince.current = null
  }, [])

  const schedule = useCallback(() => {
    const now = Date.now()
    pendingSince.current ??= now
    const wait = Math.max(0, Math.min(QUIET_MS, pendingSince.current + MAX_WAIT_MS - now))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      pendingSince.current = null
      refresh()
    }, wait)
  }, [refresh])

  useEffect(() => cancel, [cancel])

  return { schedule, cancel }
}
