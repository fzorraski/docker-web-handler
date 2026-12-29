// The tabs inside the pages, and who may open each one. The pages and the command palette
// (Ctrl+Space) both read these lists, so the palette can never offer a tab its page would not
// show. They decide what is shown, not what is allowed: every endpoint behind a tab checks the
// permission again on the server.
import { P } from './permissions'

type Can = (permission: string) => boolean

export const ADMIN_TABS = ['users', 'roles', 'tenants', 'audit', 'activity', 'settings'] as const
export type AdminTabId = typeof ADMIN_TABS[number]

/** Tabs of the Administration page, which itself needs RBAC and USERS_MANAGE. */
export function adminTabs(can: Can): AdminTabId[] {
  const systemConfig = can(P.SYSTEM_CONFIG)
  return ADMIN_TABS.filter((tab) => {
    switch (tab) {
      // tenant management is for global admins; a scoped admin only sees their own memberships
      case 'tenants': return systemConfig || can(P.TENANTS_VIEW_ALL)
      case 'audit': return can(P.AUDIT_LOG_VIEW)
      case 'activity':
      case 'settings': return systemConfig
      default: return true
    }
  })
}

export const ACTIVITY_VIEWS = ['overview', 'people', 'actions', 'details'] as const
export type ActivityViewId = typeof ACTIVITY_VIEWS[number]

export const DATABASE_TABS = ['databases', 'backups', 'snapshots', 'scripts'] as const
export type DatabaseTabId = typeof DATABASE_TABS[number]

export interface DatabaseTabAccess {
  /** database.managed.enabled, as the backend reports it */
  managedEnabled: boolean
  /** RBAC on and POST_RESTORE_SCRIPTS_MANAGE held */
  canManageScripts: boolean
  /** the post-restore scripts feature is on, as the backend reports it to this caller */
  scriptsEnabled: boolean
}

/** Tabs of the Database page, which itself needs the dump feature and DATABASE_VIEW. */
export function databaseTabs({ managedEnabled, canManageScripts, scriptsEnabled }: DatabaseTabAccess): DatabaseTabId[] {
  return DATABASE_TABS.filter((tab) => {
    switch (tab) {
      case 'databases': return managedEnabled
      case 'scripts': return canManageScripts && scriptsEnabled
      default: return true
    }
  })
}

/** The requested entry when the caller may open it, else the first one they may. */
export function resolveSubPage<T extends string>(requested: string | null | undefined, allowed: readonly T[]): T | undefined {
  return allowed.find((entry) => entry === requested) ?? allowed[0]
}

/** Address of a tab, and optionally of a section inside it: /admin?tab=settings&section=terminal */
export function subPagePath(page: string, tab: string, section?: string): string {
  const query = new URLSearchParams({ tab })
  if (section) query.set('section', section)
  return `${page}?${query}`
}
