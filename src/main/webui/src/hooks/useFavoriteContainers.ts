// The current user's favorite containers, persisted in localStorage and kept in sync across tabs.
import { useState, useEffect, useCallback, useRef } from 'react'
import { favoritesStorageKey, readFavorites, writeFavorites } from '../utils/containerFavorites'

export function useFavoriteContainers(username?: string | null) {
  const storageKey = favoritesStorageKey(username)
  const [favorites, setFavorites] = useState(() => readFavorites(storageKey))
  const current = useRef(favorites)
  const storageWorks = useRef(true)
  useEffect(() => { current.current = favorites }, [favorites])

  // the user arrives after the first render, and another tab may change the list
  useEffect(() => {
    setFavorites(readFavorites(storageKey))
    const onStorage = (e: StorageEvent) => {
      // a null key means the whole storage was cleared
      if (e.key === null || e.key === storageKey) setFavorites(readFavorites(storageKey))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [storageKey])

  const toggleFavorite = useCallback((name: string) => {
    // start from what is stored, not from this tab's state, so a star added in
    // another tab is not lost; when storage refuses writes there is nothing
    // stored to start from, and the stars live in memory for this visit
    const next = storageWorks.current ? readFavorites(storageKey) : new Set(current.current)
    if (next.has(name)) next.delete(name); else next.add(name)
    storageWorks.current = writeFavorites(storageKey, next)
    current.current = next
    setFavorites(next)
  }, [storageKey])

  const isFavorite = useCallback((name: string) => favorites.has(name), [favorites])

  return { favorites, isFavorite, toggleFavorite }
}
