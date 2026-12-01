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
const confirm = vi.fn<(message: string) => Promise<boolean>>()
vi.mock('../components/NotificationProvider', () => ({
  useNotification: () => ({ notify: vi.fn(), confirm }),
}))

import FavoritesQuickAccess from '../components/FavoritesQuickAccess'
import { favoritesStorageKey, readFavorites, writeFavorites } from '../utils/containerFavorites'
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
  confirm.mockReset()
  confirm.mockResolvedValue(false)
  getContainers.mockResolvedValue([
    container('api'),
    container('web', { status: 'Exited (0) 2 days ago' }),
    container('other'),
  ])
})

describe('FavoritesQuickAccess', () => {
  it('lists only the favorites, with their ports', async () => {
    await openPanel(['api', 'web'])
    const rows = await screen.findAllByTestId('favorite-row')
    expect(rows.map((r) => within(r).getByText(/^(api|web)$/).textContent)).toEqual(['api', 'web'])
    expect(screen.queryByText('other')).not.toBeInTheDocument()
    expect(within(rows[0]).getByRole('link', { name: '8080' })).toHaveAttribute('href', 'http://localhost:8080')
  })

  it('offers stop on a running favorite and start on a stopped one', async () => {
    await openPanel(['api', 'web'])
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

  describe('keyboard', () => {
    const activeName = () => within(screen.getAllByTestId('favorite-row').find((r) => r.getAttribute('aria-current'))!).getByText(/^(api|web|other)$/).textContent

    async function openWithKeyboard() {
      writeFavorites(favoritesStorageKey('ana'), new Set(['api', 'web']))
      render(
        <MemoryRouter initialEntries={['/images']}>
          <FavoritesQuickAccess shortcut />
          <Routes><Route path="*" element={<ShowLocation />} /></Routes>
        </MemoryRouter>,
      )
      await userEvent.keyboard('{Control>}k{/Control}')
      await screen.findAllByTestId('favorite-row')
    }

    it('starts on the first favorite and moves with arrows, Vim keys and numbers', async () => {
      await openWithKeyboard()
      expect(activeName()).toBe('api')
      await userEvent.keyboard('j')
      expect(activeName()).toBe('web')
      await userEvent.keyboard('j')
      expect(activeName()).toBe('web')
      await userEvent.keyboard('k')
      expect(activeName()).toBe('api')
      await userEvent.keyboard('{ArrowDown}')
      expect(activeName()).toBe('web')
      await userEvent.keyboard('gg')
      expect(activeName()).toBe('api')
      await userEvent.keyboard('{Shift>}g{/Shift}')
      expect(activeName()).toBe('web')
      await userEvent.keyboard('1')
      expect(activeName()).toBe('api')
      await userEvent.keyboard('9')
      expect(activeName()).toBe('api')
    })

    it('opens the highlighted favorite: port with Enter, terminal with T, logs with L', async () => {
      const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null)
      try {
        await openWithKeyboard()
        await userEvent.keyboard('{Enter}')
        expect(windowOpen).toHaveBeenCalledWith('http://localhost:8080', '_blank', 'noopener,noreferrer')
        // a held key does not open a tab per repeat
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }))
        expect(windowOpen).toHaveBeenCalledTimes(1)
      } finally {
        windowOpen.mockRestore()
      }

      await userEvent.keyboard('t')
      expect(screen.getByTestId('location-state').textContent).toBe('{"quickAction":{"type":"terminal","name":"api"}}')
    })

    it('does nothing for an action the highlighted favorite does not offer', async () => {
      await openWithKeyboard()
      // web is stopped: no terminal
      await userEvent.keyboard('jt')
      expect(screen.getByTestId('location-state').textContent).toBe('null')
      await userEvent.keyboard('l')
      expect(screen.getByTestId('location-state').textContent).toBe('{"quickAction":{"type":"logs","name":"web"}}')
    })

    it('leaves the keys alone without the permission behind them, and does not advertise them', async () => {
      permissions = [P.CONTAINERS_VIEW]
      await openWithKeyboard()
      await userEvent.keyboard('tl')
      expect(screen.getByTestId('location-state').textContent).toBe('null')
      const hints = screen.getByTestId('favorite-keys').textContent
      expect(hints).toContain('containers.favorites.keys.move')
      expect(hints).not.toContain('containers.favorites.keys.terminal')
      expect(hints).not.toContain('containers.favorites.keys.logs')
      expect(hints).not.toContain('containers.favorites.keys.startStop')
    })

    it('asks before stopping with S, and ignores the keys while that question is open', async () => {
      await openWithKeyboard()
      await userEvent.keyboard('s')
      expect(confirm).toHaveBeenCalledWith('containers.confirmStop')

      const question = document.createElement('div')
      question.className = 'MuiModal-root'
      document.body.appendChild(question)
      await userEvent.keyboard('jl')
      expect(activeName()).toBe('api')
      expect(screen.getByTestId('location-state').textContent).toBe('null')
      question.remove()
    })

    it('keeps the highlight on the same container when the list changes under it', async () => {
      await openWithKeyboard()
      await userEvent.keyboard('j')
      expect(activeName()).toBe('web')
      // "other" is starred in another tab and takes the second row, where the highlight was
      writeFavorites(favoritesStorageKey('ana'), new Set(['api', 'other', 'web']))
      window.dispatchEvent(new StorageEvent('storage', { key: favoritesStorageKey('ana') }))
      await waitFor(() => expect(screen.getAllByTestId('favorite-row')).toHaveLength(3))
      expect(activeName()).toBe('web')
    })

    it('shows the favorites in the stored order and moves them with Shift+J / Shift+K', async () => {
      const names = () => screen.getAllByTestId('favorite-row').map((r) => within(r).getByText(/^(api|web)$/).textContent)
      await openWithKeyboard()
      expect(names()).toEqual(['api', 'web'])

      await userEvent.keyboard('{Shift>}j{/Shift}')
      expect(names()).toEqual(['web', 'api'])
      // the highlight went with the favorite, and the new order is what gets stored
      expect(activeName()).toBe('api')
      expect([...readFavorites(favoritesStorageKey('ana'))]).toEqual(['web', 'api'])

      // already last: nothing to trade places with
      await userEvent.keyboard('{Shift>}j{/Shift}')
      expect(names()).toEqual(['web', 'api'])

      await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(names()).toEqual(['api', 'web'])
    })

    it('moves a favorite with the arrows on its row', async () => {
      await openWithKeyboard()
      const [api] = screen.getAllByTestId('favorite-row')
      // unavailable at the top, but not disabled: a disabled button would lose the focus
      const moveUp = within(api).getByRole('button', { name: 'containers.favorites.moveUp' })
      expect(moveUp).toHaveAttribute('aria-disabled', 'true')
      await userEvent.click(moveUp)
      expect([...readFavorites(favoritesStorageKey('ana'))]).toEqual(['api', 'web'])
      await userEvent.click(within(api).getByRole('button', { name: 'containers.favorites.moveDown' }))
      expect([...readFavorites(favoritesStorageKey('ana'))]).toEqual(['web', 'api'])
    })

    it('moves one step per press, not once per repeat of a held key', async () => {
      await openWithKeyboard()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', shiftKey: true, repeat: true, bubbles: true }))
      expect([...readFavorites(favoritesStorageKey('ana'))]).toEqual(['api', 'web'])
    })

    it('lets go of a focused button when the highlight moves to another row', async () => {
      await openWithKeyboard()
      const [api] = screen.getAllByTestId('favorite-row')
      const stop = within(api).getByRole('button', { name: 'containers.stop' })
      stop.focus()
      await userEvent.keyboard('j')
      expect(activeName()).toBe('web')
      expect(stop).not.toHaveFocus()
    })

    it('acts on the row whose button has the focus', async () => {
      await openWithKeyboard()
      const [, web] = screen.getAllByTestId('favorite-row')
      within(web).getByRole('button', { name: 'containers.start' }).focus()
      await waitFor(() => expect(activeName()).toBe('web'))
    })
  })

  it('reports a failed load instead of an empty list', async () => {
    getContainers.mockRejectedValue(new Error('down'))
    await openPanel(['api'])
    expect(await screen.findByText('containers.loadFailed')).toBeInTheDocument()
    expect(screen.queryByTestId('favorite-missing')).not.toBeInTheDocument()
  })
})
