import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

const stableT = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const mocks = vi.hoisted(() => ({
  list: vi.fn(), read: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), move: vi.fn(),
  link: vi.fn(), unlink: vi.fn(),
  notify: vi.fn(), confirm: vi.fn(),
}))

vi.mock('../services/postRestoreScriptService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/postRestoreScriptService')>()),
  listScripts: mocks.list,
  readScript: mocks.read,
  createScript: mocks.create,
  updateScript: mocks.update,
  deleteScript: mocks.remove,
  moveScript: mocks.move,
  linkScripts: mocks.link,
  unlinkScripts: mocks.unlink,
}))

vi.mock('../components/NotificationProvider', () => ({
  useNotification: () => ({ notify: mocks.notify, confirm: mocks.confirm }),
}))

import PostRestoreScriptsTab from '../components/PostRestoreScriptsTab'
import { ScriptApiError } from '../services/postRestoreScriptService'

const listing = {
  mandatory: [{ filename: '01-clean.sql', sortOrder: 1, fileSize: 120, mandatory: true }],
  optional: [
    { filename: '01-clean.sql', sortOrder: 1, fileSize: 80, mandatory: false },
    { filename: 'create-user.sql', sortOrder: 2147483647, fileSize: 1023, mandatory: false },
  ],
  mandatoryConfigured: true,
  optionalConfigured: true,
  sharedWith: ['app-qa'],
  writable: true,
  usesScriptsOf: null as string | null,
  linkCandidates: [] as string[],
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.list.mockResolvedValue(listing)
  mocks.confirm.mockResolvedValue(true)
  mocks.remove.mockResolvedValue(undefined)
  mocks.move.mockResolvedValue(undefined)
  mocks.link.mockResolvedValue(undefined)
  mocks.unlink.mockResolvedValue(undefined)
})

async function renderTab() {
  render(<PostRestoreScriptsTab repositories={['app']} />)
  await screen.findByTestId('script-mandatory-01-clean.sql')
}

describe('PostRestoreScriptsTab', () => {
  it('explains when no repository has scripts configured', () => {
    render(<PostRestoreScriptsTab repositories={[]} />)
    expect(screen.getByText('scriptsAdmin.noRepositories')).toBeInTheDocument()
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it('lists both sets, warns about shared directories and flags shadowed optional scripts', async () => {
    await renderTab()

    expect(mocks.list).toHaveBeenCalledWith('app')
    expect(screen.getByText(/scriptsAdmin.sharedWith.*app-qa/)).toBeInTheDocument()
    expect(within(screen.getByTestId('script-optional-01-clean.sql')).getByText('scriptsAdmin.shadowed')).toBeInTheDocument()
    expect(within(screen.getByTestId('script-optional-create-user.sql')).queryByText('scriptsAdmin.shadowed')).toBeNull()
    expect(within(screen.getByTestId('script-mandatory-01-clean.sql')).queryByText('scriptsAdmin.shadowed')).toBeNull()
  })

  it('hides the add buttons for a set with no directory configured', async () => {
    mocks.list.mockResolvedValue({ ...listing, optional: [], optionalConfigured: false })
    await renderTab()

    expect(screen.getByTestId('new-script-mandatory')).toBeInTheDocument()
    expect(screen.queryByTestId('new-script-optional')).toBeNull()
    expect(within(screen.getByTestId('scripts-optional')).getByText('scriptsAdmin.notConfigured')).toBeInTheDocument()
  })

  it('is read-only when the directories are shared outside the caller\'s tenants', async () => {
    mocks.list.mockResolvedValue({ ...listing, sharedWith: [], writable: false })
    await renderTab()

    expect(screen.getByText('scriptsAdmin.readOnly')).toBeInTheDocument()
    expect(screen.queryByTestId('new-script-mandatory')).toBeNull()
    expect(screen.queryByLabelText('common.delete')).toBeNull()
    expect(screen.queryByLabelText('scriptsAdmin.edit')).toBeNull()
  })

  it('never shows one repository\'s scripts under another after a switch', async () => {
    let resolveA: (value: unknown) => void = () => {}
    const other = { ...listing, mandatory: [{ filename: '09-b-only.sql', sortOrder: 9, fileSize: 1, mandatory: true }], optional: [] }
    mocks.list.mockImplementation((repo: string) =>
      repo === 'a' ? new Promise(resolve => { resolveA = resolve }) : Promise.resolve(other))

    const { rerender } = render(<PostRestoreScriptsTab repositories={['a', 'b']} />)
    // the first repository disappears from the offer while its listing is still in flight
    rerender(<PostRestoreScriptsTab repositories={['b']} />)
    await screen.findByTestId('script-mandatory-09-b-only.sql')

    resolveA(listing)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(screen.getByTestId('script-mandatory-09-b-only.sql')).toBeInTheDocument()
    expect(screen.queryByTestId('script-mandatory-01-clean.sql')).toBeNull()
  })

  it('links the repository to another one', async () => {
    mocks.list.mockResolvedValue({ ...listing, sharedWith: [], linkCandidates: ['base', 'other'] })
    await renderTab()

    fireEvent.click(screen.getByTestId('link-open'))
    fireEvent.click(await screen.findByTestId('link-confirm'))

    await waitFor(() => expect(mocks.link).toHaveBeenCalledWith('app', 'base'))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
  })

  it('shows a linked repository read-only and lets it go back to its own scripts', async () => {
    mocks.list.mockResolvedValue({ ...listing, sharedWith: ['base'], writable: false, usesScriptsOf: 'base' })
    await renderTab()

    expect(screen.getByTestId('linked-notice')).toHaveTextContent('scriptsAdmin.linkedTo')
    // one notice, not three: the shared and read-only messages are implied by the link
    expect(screen.queryByText(/scriptsAdmin.sharedWith/)).toBeNull()
    expect(screen.queryByText('scriptsAdmin.readOnly')).toBeNull()
    expect(screen.queryByTestId('link-open')).toBeNull()
    expect(screen.queryByLabelText('common.delete')).toBeNull()

    fireEvent.click(screen.getByTestId('unlink'))
    await waitFor(() => expect(mocks.unlink).toHaveBeenCalledWith('app'))
  })

  it('warns when restores would run without any mandatory script', async () => {
    await renderTab()
    expect(screen.queryByTestId('no-mandatory-warning')).toBeNull()

    mocks.list.mockResolvedValue({ ...listing, mandatory: [] })
    render(<PostRestoreScriptsTab repositories={['empty']} />)
    expect(await screen.findByTestId('no-mandatory-warning')).toBeInTheDocument()
  })

  it('deletes only after confirmation and reloads the list', async () => {
    mocks.confirm.mockResolvedValueOnce(false)
    await renderTab()
    const row = screen.getByTestId('script-optional-create-user.sql')

    fireEvent.click(within(row).getByLabelText('common.delete'))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    expect(mocks.remove).not.toHaveBeenCalled()

    fireEvent.click(within(row).getByLabelText('common.delete'))
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('app', 'optional', 'create-user.sql'))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
  })

  it('creates a new script through the editor', async () => {
    mocks.create.mockResolvedValue({ filename: '05-new.sql' })
    await renderTab()

    fireEvent.click(screen.getByTestId('new-script-mandatory'))
    const save = await screen.findByTestId('script-save')
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByTestId('script-filename'), { target: { value: 'bad name.txt' } })
    fireEvent.change(screen.getByTestId('script-content'), { target: { value: 'SELECT 1;' } })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByTestId('script-filename'), { target: { value: '05-new.sql' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)

    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith('app', 'mandatory', '05-new.sql', 'SELECT 1;'))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
  })

  it('edits with the loaded lastModified and blocks saving over a newer version', async () => {
    mocks.read.mockResolvedValue({ filename: 'create-user.sql', mandatory: false, content: 'SELECT 1;', fileSize: 9, lastModified: 111 })
    mocks.update.mockRejectedValue(new ScriptApiError('changed', 'STALE_EDIT'))
    await renderTab()

    fireEvent.click(within(screen.getByTestId('script-optional-create-user.sql')).getByLabelText('scriptsAdmin.edit'))
    const content = await screen.findByTestId('script-content')
    await waitFor(() => expect(content).toHaveValue('SELECT 1;'))
    expect(screen.getByTestId('script-filename')).toBeDisabled()

    fireEvent.change(content, { target: { value: 'SELECT 2;' } })
    fireEvent.click(screen.getByTestId('script-save'))

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('app', 'optional', 'create-user.sql', 'SELECT 2;', 111))
    expect(await screen.findByText('scriptsAdmin.staleEdit')).toBeInTheDocument()
    expect(screen.getByTestId('script-save')).toBeDisabled()

    // reloading brings the other person's version and a fresh lastModified
    mocks.read.mockResolvedValue({ filename: 'create-user.sql', mandatory: false, content: 'SELECT 3;', fileSize: 9, lastModified: 222 })
    fireEvent.click(screen.getByText('scriptsAdmin.reload'))
    await waitFor(() => expect(screen.getByTestId('script-content')).toHaveValue('SELECT 3;'))
    expect(screen.queryByText('scriptsAdmin.staleEdit')).toBeNull()
  })

  it('renames and moves a script to the other set', async () => {
    await renderTab()

    fireEvent.click(within(screen.getByTestId('script-optional-create-user.sql')).getByLabelText('scriptsAdmin.renameOrMove'))
    const confirm = await screen.findByTestId('move-confirm')
    expect(confirm).toBeDisabled()

    fireEvent.change(screen.getByTestId('move-filename'), { target: { value: '06-create-user.sql' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)

    await waitFor(() => expect(mocks.move).toHaveBeenCalledWith('app', 'optional', 'create-user.sql',
      { type: 'optional', filename: '06-create-user.sql' }))
  })
})
