import { useMemo, type MouseEvent } from 'react'
import { Box, Tooltip } from '@mui/material'
import type { LogLineDensity } from '../../../services/logAnalyzerService'

export const DENSITY_STRIP_WIDTH = 14

/**
 * Map of the whole filtered log beside the viewer: each slice is tinted by the errors
 * (or, without errors, the warnings) it holds, and a click goes there. The frame marks
 * the page on screen.
 */
export function DensityStrip({ density, height, pageStart, pageSize, errorColor, warnColor, frameColor, label, onPick }: {
  density: LogLineDensity
  height: number
  /** Position of the first line of the current page in the filtered list. */
  pageStart: number
  pageSize: number
  errorColor: string
  warnColor: string
  frameColor: string
  label: string
  onPick: (position: number) => void
}) {
  const slices = density.firstLines.length
  const background = useMemo(() => {
    if (slices === 0) return 'none'
    const maxErrors = Math.max(1, ...density.errors)
    const maxWarns = Math.max(1, ...density.warns)
    const stops: string[] = []
    for (let i = 0; i < slices; i++) {
      const errors = density.errors[i]
      const warns = density.warns[i]
      let color = 'transparent'
      if (errors > 0) color = withAlpha(errorColor, 0.4 + 0.6 * (errors / maxErrors))
      else if (warns > 0) color = withAlpha(warnColor, 0.25 + 0.5 * (warns / maxWarns))
      const from = (i / slices) * 100
      const to = ((i + 1) / slices) * 100
      stops.push(`${color} ${from}%`, `${color} ${to}%`)
    }
    return `linear-gradient(to bottom, ${stops.join(', ')})`
  }, [density, slices, errorColor, warnColor])

  if (slices === 0 || density.total === 0) return null

  const pick = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0
    const slice = Math.min(slices - 1, Math.max(0, Math.floor(ratio * slices)))
    onPick(density.firstPositions[slice])
  }

  const frameTop = Math.min(1, pageStart / density.total) * height
  const frameHeight = Math.max(3, Math.min(1, pageSize / density.total) * height)

  return (
    <Tooltip title={label} arrow placement="left" enterDelay={600}>
      <Box role="navigation" aria-label={label} onClick={pick} sx={{
        position: 'relative', width: DENSITY_STRIP_WIDTH, height, flexShrink: 0, cursor: 'pointer',
        borderLeft: `1px solid ${frameColor}33`, background,
      }}>
        <Box sx={{
          position: 'absolute', left: 0, right: 0, top: Math.min(frameTop, height - frameHeight), height: frameHeight,
          border: `1px solid ${frameColor}`, borderRadius: '2px', pointerEvents: 'none',
        }} />
      </Box>
    </Tooltip>
  )
}

/** "#RRGGBB" with an opacity, as the 8-digit hex form. */
function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0')
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex + a : hex
}
