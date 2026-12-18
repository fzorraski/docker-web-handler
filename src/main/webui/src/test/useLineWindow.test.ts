import { describe, it, expect, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { extendWouldDropVisible, useLineWindow, WINDOW_CHUNK, MAX_WINDOW_CHUNKS, RETRY_AFTER_MS } from '../components/log-analyzer/rawlog/useLineWindow'
import type { LogLine } from '../services/logAnalyzerService'

const TOTAL = WINDOW_CHUNK * 30 + 7

/** Chunk n holds the lines n*CHUNK+1 … (n+1)*CHUNK of a log with TOTAL lines. */
function chunkOf(chunk: number, total = TOTAL) {
  const from = chunk * WINDOW_CHUNK
  const count = Math.max(0, Math.min(WINDOW_CHUNK, total - from))
  const data = Array.from({ length: count }, (_, i) => ({ lineNumber: from + i + 1, position: from + i } as LogLine))
  return { data, total }
}

function setup(anchor = 0) {
  const fetchChunk = vi.fn((chunk: number) => Promise.resolve(chunkOf(chunk)))
  const hook = renderHook(
    ({ query, anchorChunk, resetKey }) => useLineWindow(fetchChunk, [query], anchorChunk, resetKey),
    { initialProps: { query: 'a', anchorChunk: anchor, resetKey: 0 } },
  )
  return { fetchChunk, ...hook }
}

const range = (lines: LogLine[]) => [lines[0]?.lineNumber, lines[lines.length - 1]?.lineNumber]

describe('useLineWindow', () => {
  it('starts with the anchor chunk and reports loading from the first render', async () => {
    const { result } = setup(2)
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(range(result.current.lines)).toEqual([1001, 1500])
    expect(result.current).toMatchObject({ total: TOTAL, firstChunk: 2, lastChunk: 2, hasMoreAbove: true, hasMoreBelow: true, resetCount: 1 })
  })

  it('appends the next chunk and prepends the previous one', async () => {
    const { result } = setup(2)
    await waitFor(() => expect(result.current.loading).toBe(false))

    act(() => result.current.loadNext())
    await waitFor(() => expect(result.current.lastChunk).toBe(3))
    expect(range(result.current.lines)).toEqual([1001, 2000])
    expect(result.current.shiftCount).toBe(0)

    act(() => result.current.loadPrev())
    await waitFor(() => expect(result.current.firstChunk).toBe(1))
    expect(range(result.current.lines)).toEqual([501, 2000])
    expect(result.current.shiftCount).toBe(1)
  })

  it('stops at both ends of the log', async () => {
    const { result, fetchChunk } = setup(0)
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.loadPrev())
    expect(fetchChunk).toHaveBeenCalledTimes(1)

    const last = setup(30)
    await waitFor(() => expect(last.result.current.loading).toBe(false))
    expect(last.result.current.lines.length).toBe(7)
    expect(last.result.current.hasMoreBelow).toBe(false)
    act(() => last.result.current.loadNext())
    expect(last.fetchChunk).toHaveBeenCalledTimes(1)
  })

  it('asks for one more chunk at a time', async () => {
    const { result, fetchChunk } = setup(0)
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => { result.current.loadNext(); result.current.loadNext() })
    await waitFor(() => expect(result.current.lastChunk).toBe(1))
    expect(fetchChunk).toHaveBeenCalledTimes(2)
  })

  it('drops the far end once it holds too many chunks', async () => {
    const { result } = setup(0)
    await waitFor(() => expect(result.current.loading).toBe(false))
    for (let i = 1; i <= MAX_WINDOW_CHUNKS; i++) {
      act(() => result.current.loadNext())
      await waitFor(() => expect(result.current.lastChunk).toBe(i))
    }
    expect(result.current.firstChunk).toBe(1)
    expect(result.current.lines.length).toBe(MAX_WINDOW_CHUNKS * WINDOW_CHUNK)
    expect(range(result.current.lines)).toEqual([WINDOW_CHUNK + 1, (MAX_WINDOW_CHUNKS + 1) * WINDOW_CHUNK])
    expect(result.current.shiftCount).toBe(1)

    act(() => result.current.loadPrev())
    await waitFor(() => expect(result.current.firstChunk).toBe(0))
    expect(result.current.lastChunk).toBe(MAX_WINDOW_CHUNKS - 1)
    expect(range(result.current.lines)).toEqual([1, MAX_WINDOW_CHUNKS * WINDOW_CHUNK])
  })

  it('starts over when the query, the anchor or the reset key changes', async () => {
    const { result, rerender } = setup(0)
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.loadNext())
    await waitFor(() => expect(result.current.lastChunk).toBe(1))

    rerender({ query: 'a', anchorChunk: 5, resetKey: 0 })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(range(result.current.lines)).toEqual([2501, 3000])

    rerender({ query: 'b', anchorChunk: 5, resetKey: 0 })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.resetCount).toBe(3))

    rerender({ query: 'b', anchorChunk: 5, resetKey: 1 })
    await waitFor(() => expect(result.current.resetCount).toBe(4))
  })

  it('ignores a chunk that arrives after the window was replaced', async () => {
    let release: (() => void) | undefined
    const fetchChunk = vi.fn((chunk: number) => chunk === 1
      ? new Promise<ReturnType<typeof chunkOf>>(resolve => { release = () => resolve(chunkOf(1)) })
      : Promise.resolve(chunkOf(chunk)))
    const { result, rerender } = renderHook(
      ({ anchorChunk }) => useLineWindow(fetchChunk, [], anchorChunk, 0),
      { initialProps: { anchorChunk: 0 } },
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.loadNext())
    rerender({ anchorChunk: 9 })
    await waitFor(() => expect(result.current.firstChunk).toBe(9))
    await act(async () => { release?.() })
    expect(range(result.current.lines)).toEqual([4501, 5000])
    expect(result.current.lastChunk).toBe(9)
  })

  it('empties the window when the lines of a new query fail to load', async () => {
    // the lines on screen belong to the previous query: they must not pass for the result of this one
    const fetchChunk = vi.fn((chunk: number) => chunk === 3 ? Promise.reject(new Error('Invalid regular expression')) : Promise.resolve(chunkOf(chunk)))
    const { result, rerender } = renderHook(
      ({ anchorChunk }) => useLineWindow(fetchChunk, [], anchorChunk, 0),
      { initialProps: { anchorChunk: 0 } },
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    rerender({ anchorChunk: 3 })
    await waitFor(() => expect(result.current.error).toBe('Invalid regular expression'))
    expect(result.current.loading).toBe(false)
    expect(result.current.lines.length).toBe(0)
    expect(result.current.total).toBe(0)
    // and nothing can be appended to it
    act(() => result.current.loadNext())
    expect(fetchChunk).toHaveBeenCalledTimes(2)
  })

  it('does not ask again at once for a chunk that failed to load', async () => {
    let fail = true
    const fetchChunk = vi.fn((chunk: number) => chunk === 1 && fail ? Promise.reject(new Error('gone')) : Promise.resolve(chunkOf(chunk)))
    const { result } = renderHook(() => useLineWindow(fetchChunk, [], 0, 0))
    await waitFor(() => expect(result.current.loading).toBe(false))

    act(() => result.current.loadNext())
    await waitFor(() => expect(result.current.error).toBe('gone'))
    expect(result.current.loadingMore).toBe(false)
    expect(result.current.lines.length).toBe(WINDOW_CHUNK)
    // the viewer asks again every time a load ends: that must not turn into a burst of requests
    for (let i = 0; i < 5; i++) act(() => result.current.loadNext())
    expect(fetchChunk).toHaveBeenCalledTimes(2)

    // later on, it is tried again
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + RETRY_AFTER_MS + 1)
    fail = false
    act(() => result.current.loadNext())
    await waitFor(() => expect(result.current.lines.length).toBe(WINDOW_CHUNK * 2))
    expect(result.current.error).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('extendWouldDropVisible', () => {
  const windowOf = (firstChunk: number, lastChunk: number) => {
    const lines: LogLine[] = []
    for (let c = firstChunk; c <= lastChunk; c++) lines.push(...chunkOf(c).data)
    return { lines, firstChunk, lastChunk }
  }

  it('lets a window that is not full grow in both directions', () => {
    const w = windowOf(2, 5)
    expect(extendWouldDropVisible(1, w, 1000, 1010)).toBe(false)
    expect(extendWouldDropVisible(-1, w, 2990, 2999)).toBe(false)
  })

  it('refuses to load below when that would drop the first chunk while it is on screen', () => {
    const w = windowOf(0, MAX_WINDOW_CHUNKS - 1)
    // heavy folding: the screen starts in the first chunk although the window is full
    expect(extendWouldDropVisible(1, w, 10, 9990)).toBe(true)
    // the reader is past the first chunk: it may go
    expect(extendWouldDropVisible(1, w, WINDOW_CHUNK, 9990)).toBe(false)
  })

  it('refuses to load above when that would drop the last chunk while it is on screen', () => {
    const w = windowOf(10, 10 + MAX_WINDOW_CHUNKS - 1)
    const lastChunkStart = (10 + MAX_WINDOW_CHUNKS - 1) * WINDOW_CHUNK
    expect(extendWouldDropVisible(-1, w, 5000, lastChunkStart + 3)).toBe(true)
    expect(extendWouldDropVisible(-1, w, 5000, lastChunkStart - 1)).toBe(false)
  })
})
