import { describe, it, expect, beforeEach, vi } from 'vitest'
import { DEFAULT_VIEW_STATE, loadViewState, saveViewState } from '../utils/containerViewState'

const store = new Map<string, string>()

// a plain in-memory store: the runtime's own localStorage global is not a full Storage here
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
  })
})

describe('container view state', () => {
  it('falls back to the defaults when nothing or garbage is stored', () => {
    expect(loadViewState()).toEqual(DEFAULT_VIEW_STATE)
    store.set('containerViewState', '{broken')
    expect(loadViewState()).toEqual(DEFAULT_VIEW_STATE)
    store.set('containerViewState', '"text"')
    expect(loadViewState()).toEqual(DEFAULT_VIEW_STATE)
  })

  it('round-trips a saved view', () => {
    const view = { sortKey: 'created', sortDir: 'desc' as const, statusFilter: 'stopped' as const }
    saveViewState(view)
    expect(loadViewState()).toEqual(view)
  })

  it('replaces only the invalid fields', () => {
    store.set('containerViewState', JSON.stringify({ sortKey: 'names', sortDir: 'sideways', statusFilter: 'paused' }))
    expect(loadViewState()).toEqual({ ...DEFAULT_VIEW_STATE, sortKey: 'names' })
  })
})
