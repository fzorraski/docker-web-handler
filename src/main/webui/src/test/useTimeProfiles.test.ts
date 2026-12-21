import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const getTimeProfile = vi.hoisted(() => vi.fn())
vi.mock('../services/logAnalyzerService', () => ({ getTimeProfile }))

import { useTimeProfiles } from '../hooks/useTimeProfiles'

type Args = [string | null, string | null, number, string | null, string | null, boolean, ('api' | 'screens')?]

const DAYS = [{ date: '2026-05-14', calls: 10 }, { date: '2026-05-15', calls: 20 }]

/** A profile that remembers what it was asked for, so a test can tell responses apart. */
const profile = (id: string, bucketMinutes: number, window?: { from?: string }, source = 'api') => ({
  version: 1, bucketMinutes, from: window?.from ?? null, to: null, buckets: [], callsWithoutTimestamp: 0,
  days: window?.from ? [DAYS[1]] : DAYS,
  tag: `${source}:${id}`,
})

const render = (...args: Args) => renderHook((props: Args) => useTimeProfiles(...props), { initialProps: args })
const tagOf = (p: unknown) => (p as { tag: string } | null)?.tag

beforeEach(() => {
  getTimeProfile.mockReset()
  getTimeProfile.mockImplementation((...args: Parameters<typeof profile>) => Promise.resolve(profile(...args)))
})

describe('useTimeProfiles', () => {
  it('loads nothing while disabled or while a side is missing', () => {
    const { result, rerender } = render('a', 'b', 15, null, null, false)
    rerender(['a', null, 15, null, null, true])
    expect(getTimeProfile).not.toHaveBeenCalled()
    expect(result.current).toMatchObject({ a: null, b: null, loading: false, error: false })
  })

  it('loads both sides with the bucket width and hands out their day lists', async () => {
    const { result } = render('a', 'b', 30, null, null, true)
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.a).not.toBeNull())

    expect(getTimeProfile).toHaveBeenCalledWith('a', 30, undefined)
    expect(getTimeProfile).toHaveBeenCalledWith('b', 30, undefined)
    expect(result.current).toMatchObject({ loading: false, error: false, daysA: DAYS, daysB: DAYS })
    expect(tagOf(result.current.b)).toBe('api:b')
  })

  it('exchanges the sides without loading again, and each day list follows its analysis', async () => {
    const { result, rerender } = render('a', 'b', 15, null, null, true)
    await waitFor(() => expect(result.current.a).not.toBeNull())
    rerender(['a', 'b', 15, '2026-05-15', null, true])
    await waitFor(() => expect(result.current.a?.from).toBe('2026-05-15T00:00:00'))
    const calls = getTimeProfile.mock.calls.length

    rerender(['b', 'a', 15, null, '2026-05-15', true])

    await waitFor(() => expect(tagOf(result.current.a)).toBe('api:b'))
    expect(result.current.b?.from).toBe('2026-05-15T00:00:00')
    expect(getTimeProfile).toHaveBeenCalledTimes(calls)
    // the narrowed analysis, now on side B, still offers every day it holds
    expect(result.current.daysB).toEqual(DAYS)
    expect(result.current.daysA).toEqual(DAYS)
  })

  it('keeps the full day list of a side while it is narrowed to one day', async () => {
    const { result, rerender } = render('a', 'b', 15, null, null, true)
    await waitFor(() => expect(result.current.a).not.toBeNull())

    rerender(['a', 'b', 15, null, '2026-05-15', true])
    await waitFor(() => expect(result.current.b?.from).toBe('2026-05-15T00:00:00'))
    expect(getTimeProfile).toHaveBeenLastCalledWith('b', 15, { from: '2026-05-15T00:00:00', to: '2026-05-16T00:00:00' })
    expect(result.current.daysB).toEqual(DAYS)
  })

  it('hides the profiles of a replaced side at once and keeps the other side\'s days', async () => {
    const { result, rerender } = render('a', 'b', 15, null, '2026-05-15', true)
    await waitFor(() => expect(result.current.a).not.toBeNull())
    // B was loaded narrowed, so its full list comes from an unfiltered load first.
    rerender(['a', 'b', 15, null, null, true])
    await waitFor(() => expect(result.current.daysB).toEqual(DAYS))
    rerender(['a', 'b', 15, null, '2026-05-15', true])
    await waitFor(() => expect(result.current.b?.from).toBe('2026-05-15T00:00:00'))

    rerender(['other', 'b', 15, null, '2026-05-15', true])
    // The old pair is not shown as if it were the new one.
    expect(result.current.a).toBeNull()
    expect(result.current.b).toBeNull()
    expect(result.current.daysA).toEqual([])
    expect(result.current.daysB).toEqual(DAYS)

    await waitFor(() => expect(tagOf(result.current.a)).toBe('api:other'))
    expect(result.current.daysB).toEqual(DAYS)
  })

  it('ignores a response that arrives after the selection moved on', async () => {
    let releaseSlow: (value: unknown) => void = () => {}
    getTimeProfile.mockImplementation((id: string, bucketMinutes: number) => id === 'slow'
      ? new Promise(resolve => { releaseSlow = () => resolve(profile(id, bucketMinutes)) })
      : Promise.resolve(profile(id, bucketMinutes)))

    const { result, rerender } = render('slow', 'b', 15, null, null, true)
    rerender(['fast', 'b', 15, null, null, true])
    await waitFor(() => expect(tagOf(result.current.a)).toBe('api:fast'))

    await act(async () => { releaseSlow(undefined) })
    expect(tagOf(result.current.a)).toBe('api:fast')
  })

  it('reports a failure and loads again on retry', async () => {
    getTimeProfile.mockRejectedValueOnce(new Error('boom'))
    const { result } = render('a', 'b', 15, null, null, true)
    await waitFor(() => expect(result.current.error).toBe(true))
    expect(result.current).toMatchObject({ a: null, b: null, loading: false })

    act(() => result.current.retry())
    await waitFor(() => expect(result.current.a).not.toBeNull())
    expect(result.current.error).toBe(false)
  })

  it('loads the screen metrics as their own source, apart from the API calls', async () => {
    const { result, rerender } = render('a', 'b', 15, null, null, true)
    await waitFor(() => expect(tagOf(result.current.a)).toBe('api:a'))

    rerender(['a', 'b', 15, null, null, true, 'screens'])
    // What is on screen belongs to the other source: neither its profiles nor its days carry over.
    expect(result.current.a).toBeNull()
    expect(result.current.daysA).toEqual([])
    await waitFor(() => expect(tagOf(result.current.a)).toBe('screens:a'))
    expect(getTimeProfile).toHaveBeenLastCalledWith('b', 15, undefined, 'screens')
  })

  it('keeps what it loaded when the tabs that use it are left', async () => {
    const { result, rerender } = render('a', 'b', 15, null, null, true)
    await waitFor(() => expect(result.current.a).not.toBeNull())
    rerender(['a', 'b', 15, null, null, false])
    expect(tagOf(result.current.a)).toBe('api:a')
    expect(result.current.daysA).toEqual(DAYS)
  })
})
