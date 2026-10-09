import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, createTheme } from '@mui/material'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => {
    if (opts) {
      return Object.entries(opts).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), key)
    }
    return key
  }}),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const auth = vi.hoisted(() => ({ rbacEnabled: false }))
vi.mock('../components/AuthProvider', () => ({ useAuth: () => auth }))

import EditMetadataDialog, { isValidDatabaseName } from '../components/EditMetadataDialog'
import { RateLimitError } from '../services/fetchWithAuth'

const theme = createTheme({ palette: { mode: 'dark' } })

function renderDialog(props: Partial<React.ComponentProps<typeof EditMetadataDialog>> = {}) {
  const onSave = vi.fn().mockResolvedValue({ success: true })
  const onClose = vi.fn()
  const initial = props.initial ?? { version: '1.0', databaseName: 'db', description: '' }
  render(
    <ThemeProvider theme={theme}>
      <EditMetadataDialog
        open
        kind="dump"
        name="backup.sql"
        onClose={onClose}
        onSave={onSave}
        {...props}
        initial={initial}
      />
    </ThemeProvider>,
  )
  return { onSave, onClose }
}

const saveButton = () => screen.getByRole('button', { name: 'common.save' })

beforeEach(() => {
  auth.rbacEnabled = false
})

describe('isValidDatabaseName', () => {
  it('accepts blank and names matching the backend rule', () => {
    expect(isValidDatabaseName('')).toBe(true)
    expect(isValidDatabaseName('agrosulPROD')).toBe(true)
    expect(isValidDatabaseName('_x-1')).toBe(true)
  })
  it('rejects names the backend would reject', () => {
    expect(isValidDatabaseName('1abc')).toBe(false)
    expect(isValidDatabaseName('a b')).toBe(false)
    expect(isValidDatabaseName('a'.repeat(64))).toBe(false)
  })
})

describe('EditMetadataDialog', () => {
  it('shows the record name and the dump fields pre-filled', () => {
    renderDialog()
    expect(screen.getByText('backup.sql')).toBeInTheDocument()
    expect(screen.getByLabelText('database.dumpColumns.version')).toHaveValue('1.0')
    expect(screen.getByLabelText('database.dumpColumns.database')).toHaveValue('db')
    expect(screen.getByLabelText('common.operationsPassword')).toBeInTheDocument()
  })

  it('keeps Save disabled until something changed and a password was typed', async () => {
    const user = userEvent.setup()
    renderDialog()
    expect(saveButton()).toBeDisabled()

    await user.type(screen.getByLabelText('common.operationsPassword'), 'pw')
    expect(saveButton()).toBeDisabled()

    await user.type(screen.getByLabelText('database.dumpColumns.version'), '.1')
    expect(saveButton()).toBeEnabled()
  })

  it('flags an invalid database name and blocks the save', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.type(screen.getByLabelText('common.operationsPassword'), 'pw')
    await user.clear(screen.getByLabelText('database.dumpColumns.database'))
    await user.type(screen.getByLabelText('database.dumpColumns.database'), '1bad')
    expect(screen.getByText('database.editMetadata.invalidDatabaseName')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('saves trimmed values with the password and closes on success', async () => {
    const user = userEvent.setup()
    const { onSave, onClose } = renderDialog()
    await user.type(screen.getByLabelText('common.operationsPassword'), 'secret')
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '.5 ')
    await user.type(screen.getByLabelText('common.description'), ' notes ')
    await user.click(saveButton())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onSave).toHaveBeenCalledWith(
      { version: '1.0.5', databaseName: 'db', label: '', description: 'notes' },
      'secret',
    )
  })

  it('submits on Enter from a single-line field', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    await user.type(screen.getByLabelText('common.operationsPassword'), 'secret')
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '1{Enter}')
    await waitFor(() => expect(onSave).toHaveBeenCalled())
  })

  it('shows a wrong-password error on the password field and keeps the form open', async () => {
    const user = userEvent.setup()
    const { onSave, onClose } = renderDialog()
    onSave.mockResolvedValue({ success: false, error: 'Invalid operations password.' })
    await user.type(screen.getByLabelText('common.operationsPassword'), 'wrong')
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '1')
    await user.click(saveButton())

    expect(await screen.findByText('Invalid operations password.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('database.dumpColumns.version')).toHaveValue('1.01')
  })

  it('clears the password after a failed attempt so Enter cannot resend it', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    onSave.mockResolvedValue({ success: false, error: 'Invalid operations password.' })
    await user.type(screen.getByLabelText('common.operationsPassword'), 'wrong')
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '1{Enter}')

    await screen.findByText('Invalid operations password.')
    expect(screen.getByLabelText('common.operationsPassword')).toHaveValue('')
    expect(saveButton()).toBeDisabled()

    await user.type(screen.getByLabelText('database.dumpColumns.version'), '{Enter}')
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('locks the form after a rate limit error and recovers cleanly when it expires', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    onSave.mockRejectedValue(new RateLimitError('Too many attempts.', 1))
    await user.type(screen.getByLabelText('common.operationsPassword'), 'pw')
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '1')
    await user.click(saveButton())

    expect(await screen.findByText('common.rateLimited')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    expect(screen.getByLabelText('common.operationsPassword')).toBeDisabled()

    await waitFor(() => expect(screen.queryByText('common.rateLimited')).not.toBeInTheDocument(), { timeout: 3000 })
    expect(screen.queryByText('Too many attempts.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('common.operationsPassword')).toBeEnabled()
  })

  it('keeps the user typing when the parent re-renders with a new initial object', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    const { rerender } = render(
      <ThemeProvider theme={theme}>
        <EditMetadataDialog open kind="dump" name="a" initial={{ version: '1.0' }} onClose={vi.fn()} onSave={onSave} />
      </ThemeProvider>,
    )
    await user.type(screen.getByLabelText('database.dumpColumns.version'), '.9')
    rerender(
      <ThemeProvider theme={theme}>
        <EditMetadataDialog open kind="dump" name="a" initial={{ version: '1.0' }} onClose={vi.fn()} onSave={onSave} />
      </ThemeProvider>,
    )
    expect(screen.getByLabelText('database.dumpColumns.version')).toHaveValue('1.0.9')
  })

  it('hides the password and saves with an empty one under RBAC', async () => {
    auth.rbacEnabled = true
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    expect(screen.queryByLabelText('common.operationsPassword')).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('database.dumpColumns.version'), '1')
    expect(saveButton()).toBeEnabled()
    await user.click(saveButton())
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ version: '1.01' }), ''))
  })

  it('renders the label field for snapshots', () => {
    renderDialog({ kind: 'snapshot', name: 'nightly', initial: { label: 'nightly', description: 'x' } })
    expect(screen.getByLabelText('database.snapColumns.label')).toHaveValue('nightly')
    expect(screen.queryByLabelText('database.dumpColumns.version')).not.toBeInTheDocument()
  })
})
