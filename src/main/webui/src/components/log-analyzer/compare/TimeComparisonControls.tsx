import { Alert, Button, Chip, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { InsightsSource, TimeProfile } from '../../../services/logAnalyzerService'
import { formatMinuteOfDay, formatRangeEnd, formatSpan, type MinuteRange } from '../../../utils/timeProfileComparison'

export const BUCKET_OPTIONS = [5, 15, 30, 60]

type Days = TimeProfile['days']

export interface TimeComparisonControlsProps {
  bucketMinutes: number
  onBucketMinutesChange: (minutes: number) => void
  daysA: Days
  daysB: Days
  dayA: string | null
  dayB: string | null
  onDayChange: (side: 'A' | 'B', day: string | null) => void
  callsWithoutTimestamp: number
  /** What is compared, chosen above the tabs: it only changes a few labels here. */
  source: InsightsSource
  /** Window of the day applied to both sides; null for all of it. */
  range: MinuteRange | null
  onRangeChange: (range: MinuteRange | null) => void
  /** Span the window selector offers: first bucket start to the end of the last bucket. Null hides it. */
  rangeBounds: MinuteRange | null
}

/** Bucket width, day per side (only for multi-day sides) and the window of the day. */
export function TimeComparisonControls({
  bucketMinutes, onBucketMinutesChange, daysA, daysB, dayA, dayB, onDayChange,
  callsWithoutTimestamp, range, onRangeChange, rangeBounds,
}: TimeComparisonControlsProps) {
  const { t } = useTranslation()

  const boundaries: number[] = []
  if (rangeBounds) {
    for (let m = rangeBounds.from; m < rangeBounds.to; m += bucketMinutes) boundaries.push(m)
  }
  const from = range?.from ?? rangeBounds?.from ?? 0
  const to = range?.to ?? rangeBounds?.to ?? 0

  const daySelect = (side: 'A' | 'B', days: Days, day: string | null) => days.length > 1 && (
    <TextField select size="small" sx={{ minWidth: 230 }}
      label={t('logAnalyzer.compare.day', { side })}
      value={day ?? ''}
      onChange={(e) => onDayChange(side, e.target.value || null)}
      slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
    >
      <MenuItem value="">{t('logAnalyzer.compare.allDays')}</MenuItem>
      {days.map(d => (
        <MenuItem key={d.date} value={d.date}>
          {t('logAnalyzer.compare.dayOption', { date: d.date, calls: d.calls.toLocaleString() })}
        </MenuItem>
      ))}
    </TextField>
  )

  const summed = ([['A', daysA, dayA], ['B', daysB, dayB]] as const)
    .filter(([, days, day]) => days.length > 1 && !day)

  return (
    <Stack spacing={1.5} mb={2}>
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" color="text.secondary">{t('logAnalyzer.compare.bucketSize')}</Typography>
          <ToggleButtonGroup size="small" exclusive value={bucketMinutes}
            onChange={(_, v) => { if (v !== null) onBucketMinutesChange(v) }}>
            {BUCKET_OPTIONS.map(m => (
              <ToggleButton key={m} value={m} sx={{ textTransform: 'none', px: 1.5, py: 0.25 }}>
                {m === 60 ? t('logAnalyzer.compare.bucketHour') : t('logAnalyzer.compare.bucketMinutes', { count: m })}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>
        {daySelect('A', daysA, dayA)}
        {daySelect('B', daysB, dayB)}
        {rangeBounds && boundaries.length > 0 && (
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="caption" color="text.secondary">{t('logAnalyzer.compare.window')}</Typography>
            <TextField select size="small" sx={{ minWidth: 100 }} label={t('logAnalyzer.compare.windowFrom')}
              value={from}
              onChange={(e) => {
                const next = Number(e.target.value)
                onRangeChange({ from: next, to: Math.max(to, next + bucketMinutes) })
              }}
              slotProps={{ select: { renderValue: (v) => formatMinuteOfDay(Number(v)) } }}>
              {boundaries.map(m => <MenuItem key={m} value={m}>{formatMinuteOfDay(m)}</MenuItem>)}
            </TextField>
            <TextField select size="small" sx={{ minWidth: 100 }} label={t('logAnalyzer.compare.windowTo')}
              value={to}
              onChange={(e) => {
                const next = Number(e.target.value)
                onRangeChange({ from: Math.min(from, next - bucketMinutes), to: next })
              }}
              slotProps={{ select: { renderValue: (v) => formatRangeEnd(Number(v)) } }}>
              {boundaries.map(m => m + bucketMinutes).map(m => <MenuItem key={m} value={m}>{formatRangeEnd(m)}</MenuItem>)}
            </TextField>
            {range ? (
              <>
                <Chip size="small" color="primary" data-testid="window-chip"
                  label={`${formatMinuteOfDay(range.from)} – ${formatRangeEnd(range.to)} · ${formatSpan(range.to - range.from)}`} />
                <Button size="small" onClick={() => onRangeChange(null)}>{t('logAnalyzer.compare.clearWindow')}</Button>
              </>
            ) : (
              <Chip size="small" variant="outlined" data-testid="window-chip" label={t('logAnalyzer.compare.wholeDay')} />
            )}
          </Stack>
        )}
      </Stack>
      {summed.map(([side, days]) => (
        <Alert key={side} severity="info" sx={{ py: 0 }}>
          {t('logAnalyzer.compare.multiDayNote', { side, count: days.length })}
        </Alert>
      ))}
      {rangeBounds && (
        <Typography variant="caption" color="text.secondary">
          {range ? t('logAnalyzer.compare.windowHelpActive') : t('logAnalyzer.compare.windowHelpIdle')}
        </Typography>
      )}
      {callsWithoutTimestamp > 0 && (
        <Typography variant="caption" color="text.disabled">
          {t('logAnalyzer.compare.withoutTimestamp', { count: callsWithoutTimestamp })}
        </Typography>
      )}
    </Stack>
  )
}
