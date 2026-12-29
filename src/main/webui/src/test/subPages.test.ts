import { describe, it, expect } from 'vitest'
import { adminTabs, databaseTabs, resolveSubPage, subPagePath } from '../utils/subPages'
import { P } from '../utils/permissions'

const holding = (...permissions: string[]) => (permission: string) => permissions.includes(permission)

describe('adminTabs', () => {
  it('gives a scoped admin only the tabs that need no further permission', () => {
    expect(adminTabs(holding(P.USERS_MANAGE))).toEqual(['users', 'roles'])
  })

  it('adds each tab with the permission that gates it', () => {
    expect(adminTabs(holding(P.TENANTS_VIEW_ALL))).toEqual(['users', 'roles', 'tenants'])
    expect(adminTabs(holding(P.AUDIT_LOG_VIEW))).toEqual(['users', 'roles', 'audit'])
  })

  it('opens tenants, activity and settings to SYSTEM_CONFIG, but not the audit log', () => {
    expect(adminTabs(holding(P.SYSTEM_CONFIG))).toEqual(['users', 'roles', 'tenants', 'activity', 'settings'])
  })
})

describe('databaseTabs', () => {
  it('always has backups and snapshots', () => {
    expect(databaseTabs({ managedEnabled: false, canManageScripts: false, scriptsEnabled: false }))
      .toEqual(['backups', 'snapshots'])
  })

  it('needs both the permission and the feature for scripts', () => {
    expect(databaseTabs({ managedEnabled: false, canManageScripts: true, scriptsEnabled: false })).not.toContain('scripts')
    expect(databaseTabs({ managedEnabled: false, canManageScripts: false, scriptsEnabled: true })).not.toContain('scripts')
    expect(databaseTabs({ managedEnabled: true, canManageScripts: true, scriptsEnabled: true }))
      .toEqual(['databases', 'backups', 'snapshots', 'scripts'])
  })
})

describe('resolveSubPage', () => {
  it('keeps a requested tab the caller may open', () => {
    expect(resolveSubPage('roles', ['users', 'roles'])).toBe('roles')
  })

  it('falls back to the first allowed tab for one the caller may not open, or an unknown one', () => {
    expect(resolveSubPage('settings', adminTabs(holding(P.USERS_MANAGE)))).toBe('users')
    expect(resolveSubPage('nope', ['users', 'roles'])).toBe('users')
    expect(resolveSubPage(null, ['users', 'roles'])).toBe('users')
    expect(resolveSubPage('users', [])).toBeUndefined()
  })
})

describe('subPagePath', () => {
  it('builds the address of a tab and of a section inside it', () => {
    expect(subPagePath('/database', 'snapshots')).toBe('/database?tab=snapshots')
    expect(subPagePath('/admin', 'settings', 'terminal')).toBe('/admin?tab=settings&section=terminal')
  })
})
