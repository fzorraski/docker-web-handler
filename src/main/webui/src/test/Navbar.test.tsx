import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, createTheme } from '@mui/material'
import { MemoryRouter } from 'react-router-dom'

const settings = vi.hoisted(() => ({ changeLanguage: vi.fn(), toggleMode: vi.fn(), rbac: true }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en', changeLanguage: settings.changeLanguage } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))
vi.mock('../services/dumpService', () => ({ isDumpEnabled: () => Promise.resolve(false) }))
vi.mock('../services/scheduleService', () => ({ isSchedulingEnabled: () => Promise.resolve(false) }))
vi.mock('../services/logAnalyzerService', () => ({ isLogAnalyzerEnabled: () => Promise.resolve(true) }))
vi.mock('../components/ThemeModeProvider', () => ({ useThemeMode: () => ({ mode: 'dark', toggleMode: settings.toggleMode }) }))
vi.mock('../components/FavoritesQuickAccess', () => ({ default: () => null }))
vi.mock('../components/ChangePasswordDialog', () => ({ default: () => null }))

const granted = vi.hoisted(() => ({ permissions: new Set<string>() }))
vi.mock('../components/AuthProvider', () => ({
  useAuth: () => ({
    authEnabled: settings.rbac, rbacEnabled: settings.rbac, logout: vi.fn(),
    currentUser: settings.rbac ? { username: 'alice', roleNames: ['VIEWER'], tenants: [] } : null,
    hasPermission: (p: string) => granted.permissions.has(p),
  }),
}))

import Navbar from '../components/Navbar'

function show(path = '/') {
  render(<MemoryRouter initialEntries={[path]}><ThemeProvider theme={createTheme()}><Navbar /></ThemeProvider></MemoryRouter>)
}

describe('Navbar log entries', () => {
  beforeEach(() => { granted.permissions = new Set(['CONTAINERS_VIEW']) })

  it('groups the analyzer and the compare page under one menu', async () => {
    granted.permissions.add('LOGS_VIEW').add('LOGS_COMPARE')
    const user = userEvent.setup()
    show()

    const group = await screen.findByRole('button', { name: 'navbar.logsGroup' })
    expect(screen.queryByRole('link', { name: 'navbar.compare' })).not.toBeInTheDocument()

    await user.click(group)
    expect(screen.getByRole('menuitem', { name: 'navbar.logs' })).toHaveAttribute('href', '/logs')
    expect(screen.getByRole('menuitem', { name: 'navbar.compare' })).toHaveAttribute('href', '/compare')
  })

  it('closes the menu once a page is chosen', async () => {
    granted.permissions.add('LOGS_VIEW').add('LOGS_COMPARE')
    const user = userEvent.setup()
    show()

    await user.click(await screen.findByRole('button', { name: 'navbar.logsGroup' }))
    await user.click(screen.getByRole('menuitem', { name: 'navbar.compare' }))

    expect(screen.queryByRole('menuitem', { name: 'navbar.compare' })).not.toBeInTheDocument()
  })

  it('shows a plain link, with no menu, to who cannot compare', async () => {
    granted.permissions.add('LOGS_VIEW')
    show()

    expect(await screen.findByRole('link', { name: 'navbar.logs' })).toHaveAttribute('href', '/logs')
    expect(screen.queryByRole('button', { name: 'navbar.logsGroup' })).not.toBeInTheDocument()
  })

  it('shows nothing about logs without LOGS_VIEW, even with the compare permission', async () => {
    granted.permissions.add('LOGS_COMPARE')
    show()

    await screen.findByRole('link', { name: 'navbar.containers' })
    expect(screen.queryByRole('button', { name: 'navbar.logsGroup' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'navbar.logs' })).not.toBeInTheDocument()
  })
})

describe('Navbar settings menu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    settings.rbac = true
    granted.permissions = new Set(['CONTAINERS_VIEW'])
  })

  it('keeps language and theme inside the account menu, not on the bar', async () => {
    const user = userEvent.setup()
    show()
    expect(screen.queryByRole('button', { name: 'navbar.language' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'navbar.lightMode' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'alice' }))
    await user.click(screen.getByRole('menuitemradio', { name: /Portugues/ }))
    expect(settings.changeLanguage).toHaveBeenCalledWith('pt-BR')

    await user.click(screen.getByRole('menuitem', { name: 'navbar.lightMode' }))
    expect(settings.toggleMode).toHaveBeenCalled()
    // the menu stays open, so the theme can be switched back at once
    expect(screen.getByRole('menuitem', { name: 'account.changePassword' })).toBeInTheDocument()
  })

  it('reaches the languages with the arrow keys', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'alice' }))

    await user.keyboard('{ArrowDown}')
    const focused = document.activeElement
    expect(focused).toHaveAttribute('role', 'menuitemradio')
    await user.keyboard('{Enter}')
    expect(settings.changeLanguage).toHaveBeenCalled()
  })

  it('offers the same settings without an account, and no account entries', async () => {
    settings.rbac = false
    const user = userEvent.setup()
    show()

    await user.click(screen.getByRole('button', { name: 'navbar.settings' }))
    expect(screen.getByRole('menuitemradio', { name: /Espanol/ })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'navbar.lightMode' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'account.changePassword' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'login.logout' })).not.toBeInTheDocument()
  })
})

describe('Navbar command palette', () => {
  beforeEach(() => {
    settings.rbac = true
    granted.permissions = new Set(['CONTAINERS_VIEW'])
  })

  it('offers the pages the user may open, with the groups opened up', async () => {
    granted.permissions.add('LOGS_VIEW').add('LOGS_COMPARE')
    const user = userEvent.setup()
    show()
    await screen.findByRole('button', { name: 'navbar.logsGroup' })

    await user.keyboard('{Control>} {/Control}')
    const options = (await screen.findAllByRole('option')).map(o => o.textContent)

    expect(options).toEqual(expect.arrayContaining(['navbar.containers', 'navbar.logs', 'navbar.compare', 'account.changePassword', 'login.logout']))
    expect(options).not.toContain('navbar.images')
    expect(options).not.toContain('navbar.logsGroup')
  })
})
