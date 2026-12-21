import { useCallback, useEffect, useRef, useState } from 'react'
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
  /** every day of each profiled analysis, by `source:id`: it follows the analysis when the sides are swapped */
  days: Record<string, Days>
  loading: boolean
  error: boolean
}

const EMPTY: Days = []
const NOTHING: Loaded = {
  idA: null, idB: null, source: 'api', a: null, b: null, days: {}, loading: false, error: false,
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
  // What the profiles on screen were asked with, to tell a swap of the sides from a new request.
  const shown = useRef<string | null>(null)

  useEffect(() => {
    // Not shown yet, or nothing to compare: keep what is loaded (the day lists above all).
    if (!idA || !idB || !enabled) return
    let cancelled = false
    const keyA = `${source}:${idA}`
    const keyB = `${source}:${idB}`
    const request = (first: string, firstDay: string | null, second: string, secondDay: string | null) =>
      [source, bucketMinutes, first, firstDay, second, secondDay].join('|')
    const asked = request(idA, dayA, idB, dayB)
    const swapped = request(idB, dayB, idA, dayA)
    // The same two profiles with the sides exchanged: nothing to fetch.
    if (shown.current === swapped && swapped !== asked) {
      shown.current = asked
      setState(s => ({ ...s, idA, idB, a: s.b, b: s.a, loading: false, error: false }))
      return
    }
    shown.current = null
    setState(s => ({ ...s, loading: true, error: false }))
    const load = (id: string, window?: TimeWindow) =>
      source === 'api' ? getTimeProfile(id, bucketMinutes, window) : getTimeProfile(id, bucketMinutes, window, source)
    Promise.all([
      load(idA, dayA ? dayWindow(dayA) : undefined),
      load(idB, dayB ? dayWindow(dayB) : undefined),
    ]).then(([a, b]) => {
      if (cancelled) return
      shown.current = asked
      setState(s => {
        // An unfiltered profile lists every day; a filtered one only the chosen day.
        const days = { ...s.days }
        if (!dayA || !days[keyA]) days[keyA] = a.days
        if (!dayB || !days[keyB]) days[keyB] = b.days
        return { idA, idB, source, a, b, days, loading: false, error: false }
      })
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
    daysA: state.days[`${source}:${idA}`] ?? EMPTY,
    daysB: state.days[`${source}:${idB}`] ?? EMPTY,
    loading: selected && state.loading,
    error: current && state.error,
    retry,
  }
}
