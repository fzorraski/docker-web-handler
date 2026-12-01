// The current user's favorite containers, persisted in localStorage and kept in sync
// across tabs and across the places that show them in one tab (table, navbar panel).
import { useState, useEffect, useCallback } from 'react'
import { favoritesStorageKey, readFavorites, writeFavorites } from '../utils/containerFavorites'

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

  const toggleFavorite = useCallback((name: string) => {
    // start from what is stored, not from this component's state, so a star added
    // in another tab is not lost
    const next = currentFavorites(storageKey)
    if (next.has(name)) next.delete(name); else next.add(name)
    if (writeFavorites(storageKey, next)) unsaved.delete(storageKey); else unsaved.set(storageKey, next)
    setFavorites(next)
    window.dispatchEvent(new CustomEvent<string>(CHANGE_EVENT, { detail: storageKey }))
  }, [storageKey])

  const isFavorite = useCallback((name: string) => favorites.has(name), [favorites])

  return { favorites, isFavorite, toggleFavorite }
}
