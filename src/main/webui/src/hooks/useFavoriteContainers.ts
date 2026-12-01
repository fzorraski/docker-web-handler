// The current user's favorite containers, persisted in localStorage and kept in sync
// across tabs and across the places that show them in one tab (table, navbar panel).
import { useState, useEffect, useCallback } from 'react'
import { favoritesStorageKey, readFavorites, swapFavorites, writeFavorites } from '../utils/containerFavorites'

// the browser's own "storage" event never reaches the tab that wrote
const CHANGE_EVENT = 'containerFavoritesChanged'

// Lists the browser refused to store (private mode, full or blocked storage). They
// live here for the visit, shared by every user of the hook: one that fell back to
// the empty storage would otherwise overwrite the stars the others still show.
const unsaved = new Map<string, Set<string>>()

function currentFavorites(storageKey: string): Set<string> {
  return new Set(unsaved.get(storageKey) ?? readFavorites(storageKey))
}

export function useFavoriteContainers(username?: string | null) {
  const storageKey = favoritesStorageKey(username)
  const [favorites, setFavorites] = useState(() => currentFavorites(storageKey))

  // the user arrives after the first render, and another tab or component may change the list
  useEffect(() => {
    setFavorites(currentFavorites(storageKey))
    const onStorage = (e: StorageEvent) => {
      // a null key means the whole storage was cleared
      if (e.key === null || e.key === storageKey) setFavorites(currentFavorites(storageKey))
    }
    const onChange = (e: Event) => {
      if ((e as CustomEvent<string>).detail === storageKey) setFavorites(currentFavorites(storageKey))
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(CHANGE_EVENT, onChange)
    }
  }, [storageKey])

  // Every change starts from what is stored, not from this component's state, so a
  // star added in another tab is not lost.
  // `apply` returns null when there is nothing to change, and then nothing is written.
  const change = useCallback((apply: (stored: Set<string>) => Set<string> | null): boolean => {
    const next = apply(currentFavorites(storageKey))
    if (!next) return false
    if (writeFavorites(storageKey, next)) unsaved.delete(storageKey); else unsaved.set(storageKey, next)
    setFavorites(next)
    window.dispatchEvent(new CustomEvent<string>(CHANGE_EVENT, { detail: storageKey }))
    return true
  }, [storageKey])

  const toggleFavorite = useCallback((name: string) => {
    change((stored) => {
      if (stored.has(name)) stored.delete(name); else stored.add(name)
      return stored
    })
  }, [change])

  /** Two favorites trade places in the user's order; false when one of them is no longer a favorite. */
  const swapFavoriteOrder = useCallback((a: string, b: string): boolean => {
    return change((stored) => {
      const swapped = swapFavorites(stored, a, b)
      return swapped === stored ? null : swapped
    })
  }, [change])

  const isFavorite = useCallback((name: string) => favorites.has(name), [favorites])

  return { favorites, isFavorite, toggleFavorite, swapFavoriteOrder }
}
