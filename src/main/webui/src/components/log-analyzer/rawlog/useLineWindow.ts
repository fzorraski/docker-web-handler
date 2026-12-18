import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LogLine } from '../../../services/logAnalyzerService'

/** Lines fetched per request while scrolling. */
export const WINDOW_CHUNK = 500
/** After a chunk fails to load it is not asked for again before this long, however much the user scrolls. */
export const RETRY_AFTER_MS = 5000
/** Chunks kept in memory; scrolling past it drops the lines farthest from where the user is. */
export const MAX_WINDOW_CHUNKS = 20

interface Page { data: LogLine[]; total: number }

interface WindowState {
  lines: LogLine[]
  /** Chunk numbers of the first and last chunk held in `lines`. */
  firstChunk: number
  lastChunk: number
  total: number
}

const EMPTY: WindowState = { lines: [], firstChunk: 0, lastChunk: 0, total: 0 }

/**
 * True when taking one more chunk in `direction` would, because the window is full, drop the
 * chunk at the other end while rows of it are on screen. Rows are named by position, which
 * grows along the list. Folding can leave so few rows that the screen spans the whole window:
 * then it simply stops growing instead of pulling the log from under the reader.
 */
export function extendWouldDropVisible(
  direction: 1 | -1,
  window: Pick<WindowState, 'lines' | 'firstChunk' | 'lastChunk'>,
  firstVisible: number,
  lastVisible: number,
): boolean {
  const { lines, firstChunk, lastChunk } = window
  if (lastChunk - firstChunk + 1 < MAX_WINDOW_CHUNKS) return false
  if (direction === 1) {
    // the first chunk would go: everything before the second chunk's first line
    const kept = lines[WINDOW_CHUNK]
    return kept == null || firstVisible < kept.position
  }
  // the last chunk would go: every chunk before it is full
  const dropped = lines[(lastChunk - firstChunk) * WINDOW_CHUNK]
  return dropped == null || lastVisible >= dropped.position
}

export interface LineWindow extends WindowState {
  /** True from the render in which the query or anchor changed until its lines arrive. */
  loading: boolean
  loadingMore: boolean
  error: string | null
  /** Goes up when the window is replaced (new query, jump). */
  resetCount: number
  /** Goes up when lines are added or dropped above what was loaded, which moves every row down or up. */
  shiftCount: number
  hasMoreAbove: boolean
  hasMoreBelow: boolean
  loadNext: () => void
  loadPrev: () => void
}

/**
 * A contiguous stretch of the filtered log that grows as the user scrolls: it starts as the one
 * chunk `anchorChunk` names and takes the next or previous chunk on demand. Changing the query,
 * the anchor or `resetKey` throws the stretch away and starts again at the anchor.
 */
export function useLineWindow(
  fetchChunk: (chunk: number, signal: AbortSignal) => Promise<Page>,
  queryDeps: unknown[],
  anchorChunk: number,
  resetKey: number,
): LineWindow {
  const fetchRef = useRef(fetchChunk)
  fetchRef.current = fetchChunk

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wanted = useMemo(() => ({}), [...queryDeps, anchorChunk, resetKey])
  const wantedRef = useRef(wanted)
  wantedRef.current = wanted

  const [state, setState] = useState<WindowState>(EMPTY)
  const stateRef = useRef(state)
  const [loaded, setLoaded] = useState<object | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resetCount, setResetCount] = useState(0)
  const [shiftCount, setShiftCount] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const moreRef = useRef<AbortController | null>(null)
  const failedRef = useRef<{ chunk: number; at: number } | null>(null)

  const apply = useCallback((next: WindowState) => {
    stateRef.current = next
    setState(next)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    moreRef.current?.abort()
    moreRef.current = null
    failedRef.current = null
    setLoadingMore(false)
    fetchRef.current(anchorChunk, controller.signal)
      .then((page) => {
        if (wantedRef.current !== wanted) return
        apply({ lines: page.data, firstChunk: anchorChunk, lastChunk: anchorChunk, total: page.total })
        setError(null)
        setResetCount(c => c + 1)
        setLoaded(wanted)
      })
      .catch((err) => {
        if (wantedRef.current !== wanted || err?.name === 'AbortError') return
        // the lines on screen answer the previous question: showing them as the result of this
        // one, or growing them with chunks of it, would be wrong
        apply(EMPTY)
        setError(err?.message ?? 'Fetch failed')
        setLoaded(wanted)
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])

  const loading = loaded !== wanted

  const extend = useCallback((direction: 1 | -1) => {
    const current = stateRef.current
    if (moreRef.current || wantedRef.current !== loadedRef.current) return
    const chunk = direction === 1 ? current.lastChunk + 1 : current.firstChunk - 1
    if (chunk < 0 || chunk * WINDOW_CHUNK >= current.total) return
    // each load that ends makes the viewer check again whether more is needed: without this
    // pause a chunk that keeps failing would be asked for in an endless burst
    const failed = failedRef.current
    if (failed && failed.chunk === chunk && Date.now() - failed.at < RETRY_AFTER_MS) return

    const controller = new AbortController()
    const startedFor = wantedRef.current
    moreRef.current = controller
    setLoadingMore(true)
    fetchRef.current(chunk, controller.signal)
      .then((page) => {
        if (wantedRef.current !== startedFor || stateRef.current !== current) return
        let { lines, firstChunk, lastChunk } = current
        let shifted = false
        if (direction === 1) {
          lines = [...lines, ...page.data]
          lastChunk = chunk
          if (lastChunk - firstChunk + 1 > MAX_WINDOW_CHUNKS) {
            lines = lines.slice(WINDOW_CHUNK)
            firstChunk++
            shifted = true
          }
        } else {
          lines = [...page.data, ...lines]
          firstChunk = chunk
          shifted = true
          if (lastChunk - firstChunk + 1 > MAX_WINDOW_CHUNKS) {
            // every chunk but the last one is full, so the last one is what is left over
            lines = lines.slice(0, (lastChunk - firstChunk) * WINDOW_CHUNK)
            lastChunk--
          }
        }
        failedRef.current = null
        setError(null)
        apply({ lines, firstChunk, lastChunk, total: page.total })
        if (shifted) setShiftCount(c => c + 1)
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || wantedRef.current !== startedFor) return
        failedRef.current = { chunk, at: Date.now() }
        setError(err?.message ?? 'Fetch failed')
      })
      .finally(() => {
        if (moreRef.current === controller) {
          moreRef.current = null
          setLoadingMore(false)
        }
      })
  }, [apply])

  const loadedRef = useRef(loaded)
  loadedRef.current = loaded

  const loadNext = useCallback(() => extend(1), [extend])
  const loadPrev = useCallback(() => extend(-1), [extend])

  return {
    ...state, loading, loadingMore, error, resetCount, shiftCount,
    hasMoreAbove: state.firstChunk > 0,
    hasMoreBelow: (state.lastChunk + 1) * WINDOW_CHUNK < state.total,
    loadNext, loadPrev,
  }
}
