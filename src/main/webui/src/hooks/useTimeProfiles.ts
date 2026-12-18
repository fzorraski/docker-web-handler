import { useCallback, useEffect, useState } from 'react'
import { getTimeProfile, type InsightsSource, type TimeProfile, type TimeWindow } from '../services/logAnalyzerService'
import { dayWindow } from '../utils/timeProfileComparison'

type Days = TimeProfile['days']

export interface TimeProfiles {
  a: TimeProfile | null
  b: TimeProfile | null
  /** every day each side holds, kept while a single day is selected */
  daysA: Days
  daysB: Days
  loading: boolean
  error: boolean
  /** Loads again after a failure. */
  retry: () => void
}

/** What was loaded, tagged with the analysis it was loaded for. */
interface Loaded {
  idA: string | null
  idB: string | null
  source: InsightsSource
  a: TimeProfile | null
  b: TimeProfile | null
  daysA: { id: string; days: Days } | null
  daysB: { id: string; days: Days } | null
  loading: boolean
  error: boolean
}

const EMPTY: Days = []
const NOTHING: Loaded = {
  idA: null, idB: null, source: 'api', a: null, b: null, daysA: null, daysB: null, loading: false, error: false,
}

/**
 * The one place that knows where the two time profiles come from. Today that is the
 * time-profile endpoint of a loaded analysis; the tabs only ever see TimeProfile objects,
 * so another source (a profile carried by an exported file) can be added here alone.
 *
 * Everything loaded is tagged with its analysis id and handed out only while that id is
 * still the selected one, so replacing one side never shows (or drops) the other side's data.
 *
 * @param dayA a yyyy-MM-dd date to narrow side A to, or null for everything it holds
 * @param source what is profiled: the API calls or the screen metrics
 */
export function useTimeProfiles(
  idA: string | null, idB: string | null, bucketMinutes: number,
  dayA: string | null, dayB: string | null, enabled: boolean, source: InsightsSource = 'api',
): TimeProfiles {
  const [state, setState] = useState<Loaded>(NOTHING)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(n => n + 1), [])

  useEffect(() => {
    // Not shown yet, or nothing to compare: keep what is loaded (the day lists above all).
    if (!idA || !idB || !enabled) return
    let cancelled = false
    const keyA = `${source}:${idA}`
    const keyB = `${source}:${idB}`
    setState(s => ({ ...s, loading: true, error: false }))
    const load = (id: string, window?: TimeWindow) =>
      source === 'api' ? getTimeProfile(id, bucketMinutes, window) : getTimeProfile(id, bucketMinutes, window, source)
    Promise.all([
      load(idA, dayA ? dayWindow(dayA) : undefined),
      load(idB, dayB ? dayWindow(dayB) : undefined),
    ]).then(([a, b]) => {
      if (cancelled) return
      setState(s => ({
        idA, idB, source, a, b,
        // An unfiltered profile lists every day; a filtered one only the chosen day.
        daysA: dayA && s.daysA?.id === keyA ? s.daysA : { id: keyA, days: a.days },
        daysB: dayB && s.daysB?.id === keyB ? s.daysB : { id: keyB, days: b.days },
        loading: false, error: false,
      }))
    }).catch(() => {
      if (!cancelled) setState(s => ({ ...s, idA, idB, source, a: null, b: null, loading: false, error: true }))
    })
    return () => { cancelled = true }
  }, [idA, idB, bucketMinutes, dayA, dayB, enabled, source, attempt])

  const selected = !!idA && !!idB
  const current = selected && state.idA === idA && state.idB === idB && state.source === source
  return {
    a: current ? state.a : null,
    b: current ? state.b : null,
    daysA: state.daysA?.id === `${source}:${idA}` ? state.daysA.days : EMPTY,
    daysB: state.daysB?.id === `${source}:${idB}` ? state.daysB.days : EMPTY,
    loading: selected && state.loading,
    error: current && state.error,
    retry,
  }
}
