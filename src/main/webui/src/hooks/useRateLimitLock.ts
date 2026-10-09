// Shared lockout for password-gated dialogs: when the backend answers 429 the
// form stays disabled for the server-given number of seconds, counting down.
import { useState, useEffect, useCallback } from 'react'
import { RateLimitError } from '../services/fetchWithAuth'

export function useRateLimitLock() {
  const [retryAfter, setRetryAfter] = useState(0)
  const locked = retryAfter > 0

  useEffect(() => {
    if (!locked) return
    const timer = setInterval(() => setRetryAfter(prev => (prev <= 1 ? 0 : prev - 1)), 1000)
    return () => clearInterval(timer)
  }, [locked])

  /** Starts the countdown when the error is a RateLimitError; tells whether it was one. */
  const lockIfRateLimited = useCallback((e: unknown): boolean => {
    if (e instanceof RateLimitError) {
      setRetryAfter(e.retryAfter)
      return true
    }
    return false
  }, [])

  const reset = useCallback(() => setRetryAfter(0), [])

  return { retryAfter, locked, lockIfRateLimited, reset }
}
