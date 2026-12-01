// How a person left the containers table (sort and filters), remembered per browser
// next to the column visibility. The search text is deliberately not kept: a
// forgotten search makes the list look as if containers had vanished. Nor is
// "favorites only": favorites belong to a user and this state to the browser, so
// that switch is remembered per user in containerFavorites.ts.

export type StatusFilter = 'all' | 'running' | 'stopped' | 'expiring'

export interface ContainerViewState {
  sortKey: string
  sortDir: 'asc' | 'desc'
  statusFilter: StatusFilter
}

const STORAGE_KEY = 'containerViewState'
const STATUS_FILTERS: StatusFilter[] = ['all', 'running', 'stopped', 'expiring']

export const DEFAULT_VIEW_STATE: ContainerViewState = {
  sortKey: '',
  sortDir: 'asc',
  statusFilter: 'all',
}

/** Every field is checked on its own, so one bad value does not discard the rest. */
export function loadViewState(): ContainerViewState {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (parsed && typeof parsed === 'object') {
      const p = parsed as Record<string, unknown>
      return {
        sortKey: typeof p.sortKey === 'string' ? p.sortKey : DEFAULT_VIEW_STATE.sortKey,
        sortDir: p.sortDir === 'desc' ? 'desc' : 'asc',
        statusFilter: STATUS_FILTERS.includes(p.statusFilter as StatusFilter) ? p.statusFilter as StatusFilter : 'all',
      }
    }
  } catch { /* ignore */ }
  return DEFAULT_VIEW_STATE
}

export function saveViewState(state: ContainerViewState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch { /* ignore */ }
}
