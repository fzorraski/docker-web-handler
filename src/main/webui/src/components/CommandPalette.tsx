// Command palette: Ctrl+Space opens a search box over the pages and the account actions,
// so the navbar can be used without the mouse.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Dialog, InputBase, List, ListItemButton, ListItemText, ListSubheader, Typography } from '@mui/material'
import { Search } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'

export interface PaletteCommand {
  id: string
  label: string
  /** heading the command is listed under; commands of one group must come together */
  group: string
  run: () => void
}

// Ctrl on every system: ⌘Space belongs to Spotlight on a Mac.
export const PALETTE_SHORTCUT_LABEL = 'Ctrl+Space'

const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Commands whose label or group holds every word of the query, in their original order. */
export function filterCommands(commands: PaletteCommand[], query: string): PaletteCommand[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return commands
  return commands.filter((c) => {
    const haystack = normalize(`${c.group} ${c.label}`)
    return words.every((w) => haystack.includes(w))
  })
}

interface Props {
  commands: PaletteCommand[]
  open: boolean
  onOpen: () => void
  onClose: () => void
}

export default function CommandPalette({ commands, open, onOpen, onClose }: Props) {
  const { t } = useTranslation()

  // Ctrl+Space opens and closes the palette from any page. It stays out of the way of
  // other dialogs: in the container terminal and in the editors the keys belong to them.
  // Heard in the capture phase and kept from the page: a focused sort header or chip
  // would otherwise take the Space as a click.
  useEffect(() => {
    const isSpace = (e: KeyboardEvent) => e.code === 'Space' || e.key === ' '
    const swallowKeyUp = (e: KeyboardEvent) => {
      if (!isSpace(e)) return
      e.preventDefault()
      e.stopPropagation()
      document.removeEventListener('keyup', swallowKeyUp, true)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !isSpace(e) || e.altKey || e.shiftKey || e.metaKey || e.isComposing) return
      if (!open && document.querySelector('.MuiModal-root:not(.MuiModal-hidden)')) return
      e.preventDefault()
      e.stopPropagation()
      document.addEventListener('keyup', swallowKeyUp, true)
      if (e.repeat) return
      if (open) onClose()
      else onOpen()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('keyup', swallowKeyUp, true)
    }
  }, [open, onOpen, onClose])

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-label={t('navbar.palette.title')}
      sx={{ '& .MuiDialog-container': { alignItems: 'flex-start' } }}
      slotProps={{ paper: { sx: { mt: '12vh', width: 520, maxWidth: 'calc(100vw - 32px)', maxHeight: '64vh', display: 'flex', flexDirection: 'column' } } }}
    >
      {/* mounted only while open, so every opening starts from an empty search */}
      <PaletteBody commands={commands} onClose={onClose} />
    </Dialog>
  )
}

function PaletteBody({ commands, onClose }: Pick<Props, 'commands' | 'onClose'>) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const matches = useMemo(() => filterCommands(commands, query), [commands, query])
  const current = Math.min(active, matches.length - 1)

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [current, query])

  // the body stays on screen while the dialog fades out; a second click must not run again
  const done = useRef(false)
  const run = (command: PaletteCommand) => {
    if (done.current) return
    done.current = true
    onClose()
    command.run()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || matches.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + matches.length) % matches.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(matches[current])
    }
  }

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
        <Search fontSize="small" sx={{ color: 'text.secondary' }} />
        <InputBase
          autoFocus
          fullWidth
          value={query}
          placeholder={t('navbar.palette.placeholder')}
          onChange={(e) => { setQuery(e.target.value); setActive(0) }}
          onKeyDown={onKeyDown}
          inputProps={{
            role: 'combobox',
            'aria-label': t('navbar.palette.placeholder'),
            'aria-expanded': true,
            'aria-controls': 'command-palette-list',
            'aria-activedescendant': matches[current] ? `command-palette-${matches[current].id}` : undefined,
          }}
        />
        <Typography variant="caption" sx={{ color: 'text.disabled', whiteSpace: 'nowrap', fontFamily: "'JetBrains Mono', monospace" }}>
          {PALETTE_SHORTCUT_LABEL}
        </Typography>
      </Box>
      {matches.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 3, textAlign: 'center' }}>
          {t('navbar.palette.empty')}
        </Typography>
      ) : (
        <List ref={listRef} id="command-palette-list" role="listbox" dense sx={{ overflowY: 'auto', py: 0.5 }}>
          {matches.flatMap((command, index) => [
            ...(index === 0 || matches[index - 1].group !== command.group ? [(
              <ListSubheader key={`group:${command.group}`} role="presentation" disableSticky sx={{ bgcolor: 'transparent', lineHeight: '28px' }}>
                {command.group}
              </ListSubheader>
            )] : []),
            (
              <ListItemButton
                key={command.id}
                id={`command-palette-${command.id}`}
                role="option"
                aria-selected={index === current}
                selected={index === current}
                // the search box keeps the focus, so typing goes on after a click misses
                tabIndex={-1}
                onMouseMove={() => setActive(index)}
                onClick={() => run(command)}
              >
                <ListItemText primary={command.label} primaryTypographyProps={{ fontWeight: 600, fontSize: '0.875rem' }} />
              </ListItemButton>
            ),
          ])}
        </List>
      )}
    </>
  )
}
