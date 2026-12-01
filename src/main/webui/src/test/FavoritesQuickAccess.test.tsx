import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import type { DockerContainer } from '../types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const getContainers = vi.fn<() => Promise<DockerContainer[]>>()
vi.mock('../services/containerService', async (original) => ({
  ...(await original<typeof import('../services/containerService')>()),
  getContainers: () => getContainers(),
  getFeatures: () => Promise.resolve({ terminal: true }),
}))
vi.mock('../services/sseService', async (original) => ({
  ...(await original<typeof import('../services/sseService')>()),
  subscribeContainerUpdates: () => () => {},
}))

let permissions: string[] = []
vi.mock('../components/AuthProvider', () => ({
  useAuth: () => ({ currentUser: { username: 'ana' }, hasPermission: (p: string) => permissions.includes(p) }),
}))
vi.mock('../components/NotificationProvider', () => ({
  useNotification: () => ({ notify: vi.fn(), confirm: vi.fn().mockResolvedValue(false) }),
}))

import FavoritesQuickAccess from '../components/FavoritesQuickAccess'
import { favoritesStorageKey, writeFavorites } from '../utils/containerFavorites'
import { P } from '../utils/permissions'

function container(names: string, overrides: Partial<DockerContainer> = {}): DockerContainer {
  return { containerId: `id-${names}`, image: 'app:1.0', command: '', created: '', status: 'Up 2 hours', ports: '8080', names, ...overrides }
}

function ShowLocation() {
  const location = useLocation()
  return <div data-testid="location-state">{JSON.stringify(location.state)}</div>
}

async function openPanel(favorites: string[]) {
  writeFavorites(favoritesStorageKey('ana'), new Set(favorites))
  render(
    <MemoryRouter initialEntries={['/images']}>
      <FavoritesQuickAccess />
      <Routes>
        <Route path="*" element={<ShowLocation />} />
      </Routes>
    </MemoryRouter>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'containers.favorites.quickAccess' }))
}

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
  })
  permissions = [P.CONTAINERS_VIEW, P.CONTAINERS_OPERATE, P.TERMINAL_ACCESS, P.LOGS_VIEW]
  getContainers.mockReset()
  getContainers.mockResolvedValue([
    container('api'),
    container('web', { status: 'Exited (0) 2 days ago' }),
    container('other'),
  ])
})

describe('FavoritesQuickAccess', () => {
  it('lists only the favorites, with their ports', async () => {
    await openPanel(['web', 'api'])
    const rows = await screen.findAllByTestId('favorite-row')
    expect(rows.map((r) => within(r).getByText(/^(api|web)$/).textContent)).toEqual(['api', 'web'])
    expect(screen.queryByText('other')).not.toBeInTheDocument()
    expect(within(rows[0]).getByRole('link', { name: '8080' })).toHaveAttribute('href', 'http://localhost:8080')
  })

  it('offers stop on a running favorite and start on a stopped one', async () => {
    await openPanel(['web', 'api'])
    const [api, web] = await screen.findAllByTestId('favorite-row')
    expect(within(api).getByRole('button', { name: 'containers.stop' })).toBeInTheDocument()
    expect(within(api).queryByRole('button', { name: 'containers.start' })).not.toBeInTheDocument()
    expect(within(web).getByRole('button', { name: 'containers.start' })).toBeInTheDocument()
    // a terminal needs a running container
    expect(within(api).getByRole('button', { name: 'containers.terminal.openTerminal' })).toBeInTheDocument()
    expect(within(web).queryByRole('button', { name: 'containers.terminal.openTerminal' })).not.toBeInTheDocument()
  })

  it('hides what the user is not allowed to do', async () => {
    permissions = [P.CONTAINERS_VIEW]
    await openPanel(['api'])
    const [api] = await screen.findAllByTestId('favorite-row')
    expect(within(api).queryByRole('button', { name: 'containers.stop' })).not.toBeInTheDocument()
    expect(within(api).queryByRole('button', { name: 'containers.terminal.openTerminal' })).not.toBeInTheDocument()
    expect(within(api).queryByRole('button', { name: 'containers.logs.viewLogs' })).not.toBeInTheDocument()
  })

  it('never offers stop on a protected container', async () => {
    getContainers.mockResolvedValue([container('api', { protectedFlag: true })])
    await openPanel(['api'])
    const [api] = await screen.findAllByTestId('favorite-row')
    expect(within(api).queryByRole('button', { name: 'containers.stop' })).not.toBeInTheDocument()
  })

  it('shows favorites that are gone as not available and lets them be removed', async () => {
    await openPanel(['api', 'deleted-one'])
    const missing = await screen.findByTestId('favorite-missing')
    expect(within(missing).getByText('deleted-one')).toBeInTheDocument()
    await userEvent.click(within(missing).getByRole('button', { name: 'containers.favorites.remove' }))
    expect(screen.queryByTestId('favorite-missing')).not.toBeInTheDocument()
  })

  it('shows no star without favorites, and Ctrl+K explains how to get one', async () => {
    render(<MemoryRouter><FavoritesQuickAccess shortcut /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: 'containers.favorites.quickAccess' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(await screen.findByText('containers.favorites.empty')).toBeInTheDocument()
  })

  it('keeps the star while its panel is open, then drops it with the last favorite', async () => {
    await openPanel(['api'])
    const [api] = await screen.findAllByTestId('favorite-row')
    await userEvent.click(within(api).getByRole('button', { name: 'containers.favorites.remove' }))
    expect(screen.getByRole('button', { name: 'containers.favorites.quickAccess', hidden: true })).toBeInTheDocument()
    await userEvent.click(document.querySelector('.MuiBackdrop-root')!)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'containers.favorites.quickAccess', hidden: true })).not.toBeInTheDocument())
  })

  it('hands the terminal request over to the containers page', async () => {
    await openPanel(['api'])
    const [api] = await screen.findAllByTestId('favorite-row')
    await userEvent.click(within(api).getByRole('button', { name: 'containers.terminal.openTerminal' }))
    expect(screen.getByTestId('location-state').textContent).toBe('{"quickAction":{"type":"terminal","name":"api"}}')
  })

  it('opens and closes with Ctrl+K, but not over another dialog', async () => {
    writeFavorites(favoritesStorageKey('ana'), new Set(['api']))
    render(<MemoryRouter><FavoritesQuickAccess shortcut /></MemoryRouter>)

    await userEvent.keyboard('{Control>}k{/Control}')
    expect(await screen.findByTestId('favorite-row')).toBeInTheDocument()
    await userEvent.keyboard('{Control>}k{/Control}')
    await waitFor(() => expect(screen.queryByTestId('favorite-row')).not.toBeInTheDocument())

    const otherDialog = document.createElement('div')
    otherDialog.className = 'MuiModal-root'
    document.body.appendChild(otherDialog)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.queryByTestId('favorite-row')).not.toBeInTheDocument()
    otherDialog.remove()
  })

  it('reports a failed load instead of an empty list', async () => {
    getContainers.mockRejectedValue(new Error('down'))
    await openPanel(['api'])
    expect(await screen.findByText('containers.loadFailed')).toBeInTheDocument()
    expect(screen.queryByTestId('favorite-missing')).not.toBeInTheDocument()
  })
})
