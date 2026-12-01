import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { favoritesFirst, favoritesStorageKey, readFavorites, readFavoritesOnly, writeFavorites, writeFavoritesOnly } from '../utils/containerFavorites'
import { useFavoriteContainers } from '../hooks/useFavoriteContainers'

// a plain in-memory store: the runtime's own localStorage global is not a full Storage here
beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
  })
})

describe('favoritesStorageKey', () => {
  it('is per user when there is one', () => {
    expect(favoritesStorageKey('ana')).not.toBe(favoritesStorageKey('bob'))
    expect(favoritesStorageKey(null)).toBe(favoritesStorageKey(undefined))
  })
})

describe('readFavorites', () => {
  it('round-trips what was written', () => {
    writeFavorites('k', new Set(['api', 'web']))
    expect([...readFavorites('k')]).toEqual(['api', 'web'])
  })

  it('returns an empty set for missing or corrupt data', () => {
    expect(readFavorites('k').size).toBe(0)
    localStorage.setItem('k', '{not json')
    expect(readFavorites('k').size).toBe(0)
    localStorage.setItem('k', '{"a":1}')
    expect(readFavorites('k').size).toBe(0)
  })

  it('drops entries that are not strings', () => {
    localStorage.setItem('k', '["api", 3, null]')
    expect([...readFavorites('k')]).toEqual(['api'])
  })
})

describe('favorites only', () => {
  it('is off until switched on, and remembered per user', () => {
    expect(readFavoritesOnly('ana')).toBe(false)
    writeFavoritesOnly('ana', true)
    expect(readFavoritesOnly('ana')).toBe(true)
    expect(readFavoritesOnly('bob')).toBe(false)
    writeFavoritesOnly('ana', false)
    expect(readFavoritesOnly('ana')).toBe(false)
  })

  it('does not disturb the list of favorites', () => {
    writeFavorites(favoritesStorageKey('ana'), new Set(['api']))
    writeFavoritesOnly('ana', true)
    expect([...readFavorites(favoritesStorageKey('ana'))]).toEqual(['api'])
  })

  it('never shares a key with any user\'s list, not even a user called "only"', () => {
    writeFavorites(favoritesStorageKey('only'), new Set(['api']))
    writeFavoritesOnly(undefined, true)
    writeFavoritesOnly('only', true)
    expect([...readFavorites(favoritesStorageKey('only'))]).toEqual(['api'])
    expect(readFavoritesOnly(undefined)).toBe(true)
  })
})

describe('favoritesFirst', () => {
  it('moves favorites up and keeps the order inside each group', () => {
    const result = favoritesFirst(['a', 'b', 'c', 'd'], (n) => n === 'b' || n === 'd')
    expect(result).toEqual(['b', 'd', 'a', 'c'])
  })

  it('leaves the list alone when nothing or everything is a favorite', () => {
    const items = ['a', 'b']
    expect(favoritesFirst(items, () => false)).toBe(items)
    expect(favoritesFirst(items, () => true)).toBe(items)
  })
})

describe('useFavoriteContainers', () => {
  it('toggles and persists a favorite', () => {
    const { result } = renderHook(() => useFavoriteContainers('ana'))
    act(() => result.current.toggleFavorite('api'))
    expect(result.current.isFavorite('api')).toBe(true)
    expect(readFavorites(favoritesStorageKey('ana')).has('api')).toBe(true)

    act(() => result.current.toggleFavorite('api'))
    expect(result.current.isFavorite('api')).toBe(false)
    expect(readFavorites(favoritesStorageKey('ana')).size).toBe(0)
  })

  it('switches list when the user becomes known', () => {
    writeFavorites(favoritesStorageKey('ana'), new Set(['api']))
    const { result, rerender } = renderHook(({ user }) => useFavoriteContainers(user), {
      initialProps: { user: null as string | null },
    })
    expect(result.current.isFavorite('api')).toBe(false)
    rerender({ user: 'ana' })
    expect(result.current.isFavorite('api')).toBe(true)
  })

  it('keeps every star in memory when storage refuses writes', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('blocked') },
    })
    // a user of its own: the unsaved list is remembered for the whole visit
    const { result } = renderHook(() => useFavoriteContainers('no-storage'))
    act(() => result.current.toggleFavorite('api'))
    act(() => result.current.toggleFavorite('web'))
    expect([...result.current.favorites].sort()).toEqual(['api', 'web'])

    // a component that mounts later (the page after a navigation) sees the same
    // list and does not overwrite it
    const later = renderHook(() => useFavoriteContainers('no-storage'))
    expect([...later.result.current.favorites].sort()).toEqual(['api', 'web'])
    act(() => later.result.current.toggleFavorite('db'))
    expect([...result.current.favorites].sort()).toEqual(['api', 'db', 'web'])
  })

  it('keeps two users of the hook in the same tab in sync', () => {
    const table = renderHook(() => useFavoriteContainers('ana'))
    const navbar = renderHook(() => useFavoriteContainers('ana'))
    const other = renderHook(() => useFavoriteContainers('bob'))
    act(() => table.result.current.toggleFavorite('api'))
    expect(navbar.result.current.isFavorite('api')).toBe(true)
    expect(other.result.current.isFavorite('api')).toBe(false)
    act(() => navbar.result.current.toggleFavorite('api'))
    expect(table.result.current.isFavorite('api')).toBe(false)
  })

  it('keeps a favorite added by another tab when toggling', () => {
    const { result } = renderHook(() => useFavoriteContainers('ana'))
    writeFavorites(favoritesStorageKey('ana'), new Set(['web']))
    act(() => result.current.toggleFavorite('api'))
    expect([...result.current.favorites].sort()).toEqual(['api', 'web'])
  })
})
