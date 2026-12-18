import { useState } from 'react'
import { Box, Divider, IconButton, ListItemText, Menu, MenuItem, TextField, Tooltip, Typography } from '@mui/material'
import { Close, Save } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { deleteSavedFilter, loadSavedFilters, saveFilter, type FilterValues, type SavedFilter } from './savedFilters'

function describe(f: FilterValues): string {
  return [f.search, f.exclude && `−${f.exclude}`, f.levels.join('+'), f.thread, f.sourceFile].filter(Boolean).join(' · ')
}

/** Named filter combinations, kept in the browser and usable on any analysis. */
export function SavedFiltersMenu({ anchorEl, onClose, current, canSave, onApply }: {
  anchorEl: HTMLElement | null
  onClose: () => void
  current: FilterValues
  /** False while no filter is on: there is nothing to save. */
  canSave: boolean
  onApply: (filter: FilterValues) => void
}) {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<SavedFilter[]>(loadSavedFilters)
  const [name, setName] = useState('')

  const save = () => {
    if (!name.trim() || !canSave) return
    setFilters(saveFilter(name, current))
    setName('')
  }

  return (
    <Menu anchorEl={anchorEl} open={!!anchorEl} onClose={onClose} slotProps={{ paper: { sx: { width: 340 } } }}>
      {filters.length === 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, py: 1 }}>
          {t('logAnalyzer.rawLog.saved.empty')}
        </Typography>
      )}
      {filters.map(f => (
        <MenuItem key={f.name} dense onClick={() => { onApply(f); onClose() }}>
          <ListItemText primary={f.name} secondary={describe(f)}
            slotProps={{ secondary: { noWrap: true, sx: { fontFamily: 'monospace', fontSize: '0.7rem' } } }} />
          <IconButton size="small" edge="end" aria-label={t('logAnalyzer.rawLog.saved.delete')}
            onClick={(e) => { e.stopPropagation(); setFilters(deleteSavedFilter(f.name)) }}>
            <Close sx={{ fontSize: 15 }} />
          </IconButton>
        </MenuItem>
      ))}
      <Divider />
      {/* keys typed in the name must not reach the menu's own type-to-select */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 2, py: 1 }} onKeyDown={(e) => e.stopPropagation()}>
        <TextField size="small" fullWidth disabled={!canSave} value={name}
          placeholder={canSave ? t('logAnalyzer.rawLog.saved.name') : t('logAnalyzer.rawLog.saved.nothing')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') save() }}
          slotProps={{ htmlInput: { maxLength: 60 } }} />
        <Tooltip title={t('logAnalyzer.rawLog.saved.save')} arrow>
          <span>
            <IconButton size="small" aria-label={t('logAnalyzer.rawLog.saved.save')} disabled={!canSave || !name.trim()} onClick={save}>
              <Save sx={{ fontSize: 18 }} />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
    </Menu>
  )
}
