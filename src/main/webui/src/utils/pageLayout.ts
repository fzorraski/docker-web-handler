import type { SxProps, Theme } from '@mui/material'

/**
 * Width rule shared by every page, so they all use the window the same way:
 * up to 1600px the content fills it (minus the side padding), and on wider monitors it keeps
 * growing to 95% of the window instead of leaving large empty margins. The side padding
 * shrinks on phones and tablets, where every pixel of a table counts.
 */
export const pageContainerSx = {
  maxWidth: 'max(1600px, 95%)',
  mx: 'auto',
  px: { xs: 1.5, sm: 2, md: 3 },
} satisfies SxProps<Theme>
