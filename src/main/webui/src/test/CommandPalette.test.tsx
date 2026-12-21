import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, TableSortLabel } from '@mui/material'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

import CommandPalette, { filterCommands } from '../components/CommandPalette'
import type { PaletteCommand } from '../components/CommandPalette'

const ran = vi.fn()
const commands: PaletteCommand[] = [
  { id: 'containers', label: 'Containers', group: 'Pages', run: () => ran('containers') },
  { id: 'images', label: 'Images', group: 'Pages', run: () => ran('images') },
  { id: 'compare', label: 'Compare Logs', group: 'Pages', run: () => ran('compare') },
  { id: 'pt', label: 'Language: Português', group: 'Settings', run: () => ran('pt') },
]

function Harness({ otherDialog = false }: { otherDialog?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <CommandPalette commands={commands} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} />
      <Dialog open={otherDialog}><input aria-label="other" /></Dialog>
      <TableSortLabel onClick={() => ran('sort')}>sort</TableSortLabel>
    </>
  )
}

const CTRL_SPACE = '{Control>} {/Control}'

describe('filterCommands', () => {
  it('returns everything for an empty query', () => {
    expect(filterCommands(commands, '  ')).toEqual(commands)
  })

  it('matches every word, in any order, ignoring case and accents', () => {
    expect(filterCommands(commands, 'LOGS comp').map(c => c.id)).toEqual(['compare'])
    expect(filterCommands(commands, 'portugues').map(c => c.id)).toEqual(['pt'])
  })

  it('matches the group name too', () => {
    expect(filterCommands(commands, 'settings').map(c => c.id)).toEqual(['pt'])
  })
})

describe('CommandPalette', () => {
  beforeEach(() => ran.mockClear())

  it('opens with Ctrl+Space and closes with it again', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    await user.keyboard(CTRL_SPACE)
    expect(await screen.findByRole('combobox')).toHaveFocus()
    expect(screen.getAllByRole('option')).toHaveLength(4)

    await user.keyboard(CTRL_SPACE)
    await vi.waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())
  })

  it('runs the first match on Enter and closes', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await user.type(await screen.findByRole('combobox'), 'ima')

    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Images'])
    await user.keyboard('{Enter}')

    expect(ran).toHaveBeenCalledWith('images')
    await vi.waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())
  })

  it('moves with the arrow keys, wrapping around', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await screen.findByRole('combobox')

    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { name: 'Images' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowUp}{ArrowUp}{Enter}')

    expect(ran).toHaveBeenCalledWith('pt')
  })

  it('runs the clicked command', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await user.click(await screen.findByRole('option', { name: 'Compare Logs' }))

    expect(ran).toHaveBeenCalledWith('compare')
  })

  it('runs a double-clicked command once', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await user.dblClick(await screen.findByRole('option', { name: 'Compare Logs' }))

    expect(ran).toHaveBeenCalledTimes(1)
  })

  it('opens from a focused sort header without clicking it', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    screen.getByRole('button', { name: 'sort' }).focus()
    await user.keyboard(CTRL_SPACE)

    expect(await screen.findByRole('combobox')).toBeInTheDocument()
    expect(ran).not.toHaveBeenCalled()
  })

  it('says so when nothing matches, and Enter does nothing', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await user.type(await screen.findByRole('combobox'), 'zzz{Enter}')

    expect(screen.getByText('navbar.palette.empty')).toBeInTheDocument()
    expect(ran).not.toHaveBeenCalled()
  })

  it('starts from an empty search every time it opens', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard(CTRL_SPACE)
    await user.type(await screen.findByRole('combobox'), 'ima')
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())

    await user.keyboard(CTRL_SPACE)
    expect(await screen.findByRole('combobox')).toHaveValue('')
  })

  it('leaves Ctrl+Space to a dialog that is already open', async () => {
    const user = userEvent.setup()
    render(<Harness otherDialog />)
    await user.click(await screen.findByLabelText('other'))
    await user.keyboard(CTRL_SPACE)

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })
})
