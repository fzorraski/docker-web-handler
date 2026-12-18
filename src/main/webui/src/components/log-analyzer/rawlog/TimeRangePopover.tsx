import { useState } from 'react'
import { Box, Button, Divider, Popover, Stack, Typography } from '@mui/material'
import { MobileDateTimePicker } from '@mui/x-date-pickers/MobileDateTimePicker'
import type { Dayjs } from 'dayjs'
import { useTranslation } from 'react-i18next'

const VIEWS = ['year', 'month', 'day', 'hours', 'minutes', 'seconds'] as const
const FIELD = { textField: { size: 'small', sx: { minWidth: 230 } } } as const

/** Time filter of the raw log plus "go to time", which scrolls without hiding anything. */
export function TimeRangePopover({ anchorEl, onClose, timeFrom, timeTo, onChange, min, max, onGoToTime }: {
  anchorEl: HTMLElement | null
  onClose: () => void
  timeFrom: Dayjs | null
  timeTo: Dayjs | null
  onChange: (from: Dayjs | null, to: Dayjs | null) => void
  min: Dayjs | null
  max: Dayjs | null
  /** Resolves to false when no line exists at or after the chosen time. */
  onGoToTime: (time: Dayjs) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [goTo, setGoTo] = useState<Dayjs | null>(null)
  const [notFound, setNotFound] = useState(false)

  const go = async () => {
    if (!goTo) return
    const found = await onGoToTime(goTo)
    setNotFound(!found)
    if (found) onClose()
  }

  return (
    <Popover open={!!anchorEl} anchorEl={anchorEl} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      <Box sx={{ p: 2, width: 280 }}>
        <Typography variant="caption" color="text.secondary" display="block" mb={1}>
          {t('logAnalyzer.rawLog.time.filter')}
        </Typography>
        <Stack spacing={1.5}>
          <MobileDateTimePicker
            label={t('logAnalyzer.apiCalls.timeFrom')}
            value={timeFrom}
            onChange={(v) => onChange(v, timeTo)}
            minDateTime={min ?? undefined}
            maxDateTime={timeTo ?? max ?? undefined}
            referenceDate={min ?? undefined}
            ampm={false} views={VIEWS} format="L HH:mm:ss"
            slotProps={FIELD}
          />
          <MobileDateTimePicker
            label={t('logAnalyzer.apiCalls.timeTo')}
            value={timeTo}
            onChange={(v) => onChange(timeFrom, v)}
            minDateTime={timeFrom ?? min ?? undefined}
            maxDateTime={max ?? undefined}
            referenceDate={max ?? undefined}
            ampm={false} views={VIEWS} format="L HH:mm:ss"
            slotProps={FIELD}
          />
          <Button size="small" disabled={!timeFrom && !timeTo} onClick={() => onChange(null, null)} sx={{ alignSelf: 'flex-start' }}>
            {t('logAnalyzer.apiCalls.quickClear')}
          </Button>
        </Stack>

        <Divider sx={{ my: 1.5 }} />

        <Typography variant="caption" color="text.secondary" display="block" mb={1}>
          {t('logAnalyzer.rawLog.time.goTo')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <MobileDateTimePicker
            value={goTo}
            onChange={(v) => { setGoTo(v); setNotFound(false) }}
            minDateTime={min ?? undefined}
            maxDateTime={max ?? undefined}
            referenceDate={min ?? undefined}
            ampm={false} views={VIEWS} format="L HH:mm:ss"
            slotProps={{ textField: { size: 'small', sx: { flex: 1 } } }}
          />
          <Button size="small" variant="outlined" disabled={!goTo} onClick={go}>
            {t('logAnalyzer.rawLog.time.go')}
          </Button>
        </Stack>
        {notFound && (
          <Typography variant="caption" color="error" display="block" mt={0.5}>
            {t('logAnalyzer.rawLog.time.notFound')}
          </Typography>
        )}
      </Box>
    </Popover>
  )
}
