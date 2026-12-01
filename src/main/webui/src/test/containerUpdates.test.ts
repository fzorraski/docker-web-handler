import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { subscribeContainerUpdates } from '../services/sseService'

class FakeEventSource {
  static CLOSED = 2
  static instances: FakeEventSource[] = []
  readyState = 1
  onerror: (() => void) | null = null
  private handlers = new Map<string, ((e: unknown) => void)[]>()
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(type: string, handler: (e: unknown) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler])
  }
  emit(type: string, data?: unknown) {
    this.handlers.get(type)?.forEach((h) => h({ data: JSON.stringify(data) }))
  }
  close() { this.readyState = FakeEventSource.CLOSED }
  fail() { this.readyState = FakeEventSource.CLOSED; this.onerror?.() }
}

const sources = () => FakeEventSource.instances

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.useFakeTimers()
})
afterEach(() => { vi.useRealTimers() })

describe('subscribeContainerUpdates', () => {
  it('shares one connection and closes it with the last listener', () => {
    const offA = subscribeContainerUpdates(vi.fn())
    const offB = subscribeContainerUpdates(vi.fn())
    expect(sources()).toHaveLength(1)
    offA()
    expect(sources()[0].readyState).not.toBe(FakeEventSource.CLOSED)
    offB()
    expect(sources()[0].readyState).toBe(FakeEventSource.CLOSED)
  })

  it('tells a listener that joins later about the locks already in place', () => {
    const offA = subscribeContainerUpdates(vi.fn())
    sources()[0].emit('locking', ['c1', 'c2'])
    sources()[0].emit('unlocking', ['c2'])
    const onLocking = vi.fn()
    const offB = subscribeContainerUpdates(vi.fn(), onLocking)
    expect(onLocking).toHaveBeenCalledWith(['c1'])
    offA(); offB()
  })

  it('keeps delivering when one listener throws, and ignores a malformed payload', () => {
    const offA = subscribeContainerUpdates(() => { throw new Error('boom') })
    const refreshed = vi.fn()
    const onLocking = vi.fn()
    const offB = subscribeContainerUpdates(refreshed, onLocking)
    sources()[0].emit('refresh')
    expect(refreshed).toHaveBeenCalledTimes(1)
    sources()[0].emit('locking', { not: 'a list' })
    expect(onLocking).not.toHaveBeenCalled()
    offA(); offB()
  })

  it('opens a new connection after the server closed one for good, releasing the locks', () => {
    const refreshed = vi.fn()
    const onUnlocking = vi.fn()
    const off = subscribeContainerUpdates(refreshed, vi.fn(), onUnlocking)
    sources()[0].emit('locking', ['c1'])
    sources()[0].fail()
    expect(onUnlocking).toHaveBeenCalledWith(['c1'])
    vi.advanceTimersByTime(2000)
    expect(sources()).toHaveLength(2)
    sources()[1].emit('open')
    expect(refreshed).toHaveBeenCalledTimes(1)
    off()
  })

  it('does not reconnect once nobody is listening', () => {
    const off = subscribeContainerUpdates(vi.fn())
    sources()[0].fail()
    off()
    vi.advanceTimersByTime(60000)
    expect(sources()).toHaveLength(1)
  })
})
