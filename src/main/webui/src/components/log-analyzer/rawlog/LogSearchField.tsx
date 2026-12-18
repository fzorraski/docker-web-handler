import type { Ref } from 'react'
import { Box, IconButton, InputAdornment, TextField, Tooltip, Typography } from '@mui/material'
import { FilterList, KeyboardArrowDown, KeyboardArrowUp, Search } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import type { LogTheme } from '../../../utils/logColors'

export type SearchMode = 'filter' | 'find'

export interface MatchInfo {
  /** Zero-based position of the occurrence being shown, -1 when none. */
  current: number
  total: number
  loading: boolean
}

function TextToggle({ label, title, on, onClick, lt }: { label: string; title: string; on: boolean; onClick: () => void; lt: LogTheme }) {
  return (
    <Tooltip title={title} arrow>
      <Box component="button" type="button" onClick={onClick} aria-pressed={on} sx={{
        border: '1px solid', borderColor: on ? lt.searchBorderFocus : 'transparent', borderRadius: 0.5,
        bgcolor: on ? lt.searchBorderFocus + '22' : 'transparent',
        color: on ? lt.searchBorderFocus : lt.searchPlaceholder,
        fontFamily: 'monospace', fontSize: '0.72rem', lineHeight: 1, height: 20, minWidth: 22, px: 0.25,
        cursor: 'pointer', '&:hover': { color: lt.searchText },
      }}>
        {label}
      </Box>
    </Tooltip>
  )
}

/**
 * Search box of the raw log. In "filter" mode the text hides the lines that do not contain it;
 * in "find" mode every line stays and Enter / Shift+Enter walk through the occurrences.
 */
export function LogSearchField({ value, onChange, mode, onModeChange, regex, onRegexChange, caseSensitive, onCaseSensitiveChange, match, onNext, onPrev, error, inputRef, lt }: {
  value: string; onChange: (value: string) => void
  mode: SearchMode; onModeChange: (mode: SearchMode) => void
  regex: boolean; onRegexChange: (on: boolean) => void
  caseSensitive: boolean; onCaseSensitiveChange: (on: boolean) => void
  match: MatchInfo; onNext: () => void; onPrev: () => void
  error: boolean
  inputRef?: Ref<HTMLInputElement>
  lt: LogTheme
}) {
  const { t } = useTranslation()
  const finding = mode === 'find'
  const counter = !finding || !value ? ''
    : match.loading ? '…'
    : match.total === 0 ? t('logAnalyzer.rawLog.find.none')
    : `${match.current >= 0 ? (match.current + 1).toLocaleString() : '–'}/${match.total.toLocaleString()}`

  return (
    <TextField
        size="small"
        error={error}
        inputRef={inputRef}
        placeholder={finding ? t('logAnalyzer.rawLog.find.placeholder') : t('logAnalyzer.rawLog.search')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !finding) return
          e.preventDefault()
          if (e.shiftKey) onPrev(); else onNext()
        }}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <Tooltip title={finding ? t('logAnalyzer.rawLog.find.modeFind') : t('logAnalyzer.rawLog.find.modeFilter')} arrow>
                  <IconButton size="small" edge="start" onClick={() => onModeChange(finding ? 'filter' : 'find')}
                    sx={{ color: lt.searchBorderFocus, p: 0.25 }}>
                    {finding ? <Search sx={{ fontSize: 18 }} /> : <FilterList sx={{ fontSize: 18 }} />}
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            ),
            endAdornment: (
              <InputAdornment position="end" sx={{ gap: 0.25 }}>
                {counter && (
                  <Typography sx={{ fontFamily: 'monospace', fontSize: '0.7rem', color: match.total === 0 && !match.loading ? lt.levelColors.ERROR : lt.searchPlaceholder, whiteSpace: 'nowrap', mr: 0.25 }}>
                    {counter}
                  </Typography>
                )}
                {finding && (
                  <>
                    <Tooltip title={t('logAnalyzer.rawLog.find.previous')} arrow>
                      <span>
                        <IconButton size="small" onClick={onPrev} disabled={match.total === 0} sx={{ color: lt.iconColor, p: 0.125 }}>
                          <KeyboardArrowUp sx={{ fontSize: 17 }} />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title={t('logAnalyzer.rawLog.find.next')} arrow>
                      <span>
                        <IconButton size="small" onClick={onNext} disabled={match.total === 0} sx={{ color: lt.iconColor, p: 0.125 }}>
                          <KeyboardArrowDown sx={{ fontSize: 17 }} />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </>
                )}
                <TextToggle label="Aa" title={t('logAnalyzer.rawLog.find.caseSensitive')} on={caseSensitive} onClick={() => onCaseSensitiveChange(!caseSensitive)} lt={lt} />
                <TextToggle label=".*" title={t('logAnalyzer.rawLog.find.regex')} on={regex} onClick={() => onRegexChange(!regex)} lt={lt} />
              </InputAdornment>
            ),
            sx: {
              bgcolor: lt.searchBg, color: lt.searchText, fontSize: '0.8rem', height: 32, pr: 0.75,
              '& input::placeholder': { color: lt.searchPlaceholder, opacity: 1 },
              '& .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorder },
              '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorderHover },
              '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: lt.searchBorderFocus },
            },
          },
        }}
        sx={{ minWidth: 300, maxWidth: 420, flex: '1 1 300px' }}
      />
  )
}
