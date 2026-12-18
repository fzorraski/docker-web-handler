import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material'
import {
  FilterAlt, Explore, Article, Mouse, Tune, Keyboard,
} from '@mui/icons-material'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const SECTIONS = ['search', 'navigate', 'details', 'menu', 'view', 'keyboard'] as const
const ITEMS = ['item1', 'item2', 'item3', 'item4'] as const

const ICONS: Record<(typeof SECTIONS)[number], ReactNode> = {
  search: <FilterAlt fontSize="small" />,
  navigate: <Explore fontSize="small" />,
  details: <Article fontSize="small" />,
  menu: <Mouse fontSize="small" />,
  view: <Tune fontSize="small" />,
  keyboard: <Keyboard fontSize="small" />,
}

/** A short guide to the raw log viewer, opened from the help button in its toolbar. */
export function RawLogHelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>{t('logAnalyzer.rawLog.help.title')}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, columnGap: 4, rowGap: 2.5 }}>
          {SECTIONS.map(section => (
            <Box key={section}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, color: 'primary.main' }}>
                {ICONS[section]}
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  {t(`logAnalyzer.rawLog.help.${section}.title`)}
                </Typography>
              </Box>
              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                {ITEMS.map(item => (
                  <Typography key={item} component="li" variant="body2" color="text.secondary"
                    sx={{ mb: 0.5, fontFamily: section === 'keyboard' ? 'monospace' : undefined, fontSize: section === 'keyboard' ? '0.8rem' : undefined }}>
                    {t(`logAnalyzer.rawLog.help.${section}.${item}`)}
                  </Typography>
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('logAnalyzer.rawLog.help.close')}</Button>
      </DialogActions>
    </Dialog>
  )
}
