// Favorite containers are a personal view preference, so they live in the browser
// (like column visibility) rather than on the server.

const STORAGE_KEY = 'containerFavorites'

/**
 * One list per signed-in user, so two people sharing a browser do not share stars.
 * Without RBAC there is no username and everybody on the browser shares one list.
 */
export function favoritesStorageKey(username?: string | null): string {
  return username ? `${STORAGE_KEY}:${username}` : STORAGE_KEY
}

/**
 * Favorites are keyed by container name, not id: upgrading a container recreates
 * it under the same name with a new id, and the star has to survive that.
 *
 * The order of the stored list is the user's own order: a new favorite goes to
 * the end, and the quick access panel lets them be moved.
 */
export function readFavorites(storageKey: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(parsed)) return new Set(parsed.filter((v): v is string => typeof v === 'string'))
  } catch { /* ignore */ }
  return new Set()
}

/** Returns whether the list was stored; it is not when the browser blocks or has filled its storage. */
export function writeFavorites(storageKey: string, favorites: Set<string>): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...favorites]))
    return true
  } catch {
    return false
  }
}

// "Favorites only" is remembered beside the favorites themselves, per user: kept
// with the browser-wide view state, the next person to log in would start on a
// list filtered by somebody else's choice.
// A prefix of its own: built on the favorites key, the anonymous switch would land
// on the very key that holds the favorites of a user called "only".
export function favoritesOnlyKey(username?: string | null): string {
  return username ? `containerFavoritesOnly:${username}` : 'containerFavoritesOnly'
}

export function readFavoritesOnly(username?: string | null): boolean {
  try { return localStorage.getItem(favoritesOnlyKey(username)) === 'true' } catch { return false }
}

export function writeFavoritesOnly(username: string | null | undefined, enabled: boolean): void {
  try { localStorage.setItem(favoritesOnlyKey(username), String(enabled)) } catch { /* ignore */ }
}

/**
 * Moves favorites to the top. Inside each group the incoming order is kept, unless
 * `rank` is given: then the favorites follow it (the user's own order).
 */
export function favoritesFirst<T>(items: T[], isFavorite: (item: T) => boolean, rank?: (item: T) => number): T[] {
  const top: T[] = []
  const rest: T[] = []
  for (const item of items) (isFavorite(item) ? top : rest).push(item)
  if (rank) top.sort((a, b) => rank(a) - rank(b))
  else if (top.length === 0 || rest.length === 0) return items
  return [...top, ...rest]
}

/** The list with two of its names trading places; unchanged when either is not in it. */
export function swapFavorites(favorites: Set<string>, a: string, b: string): Set<string> {
  const names = [...favorites]
  const i = names.indexOf(a)
  const j = names.indexOf(b)
  if (i < 0 || j < 0 || i === j) return favorites
  names[i] = b
  names[j] = a
  return new Set(names)
}
