import { useState, useEffect, useMemo } from 'react'
import {
  Alert, Autocomplete, Box, Chip, Typography, LinearProgress, TextField, Stack, Tooltip,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, TablePagination,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../../hooks/useTableHeaderTheme'
import { usePaginatedFetch } from '../../hooks/usePaginatedFetch'
import { LineLink } from './LineLink'
import type { ContentionEvent, ContentionSummary, ContentionType } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'

const TYPE_COLORS: Record<ContentionType, string> = {
  OPTIMISTIC_LOCK: '#FF6D00',
  MARKED_ROLLBACK: '#D32F2F',
  IDLE_IN_TRANSACTION: '#7B1FA2',
  DEADLOCK: '#C2185B',
  LOCK_TIMEOUT: '#1976D2',
}
const BUCKET_OPTIONS = [5, 10, 30, 60]
const mono = { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' } as const

/** End of a window as the local ISO timestamp the API takes ("2026-12-14T11:30:00"). */
export function bucketEnd(bucketStart: string, minutes: number): string {
  const d = new Date(bucketStart)
  d.setMinutes(d.getMinutes() + minutes)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function TransactionContentionTab({ analysisId, truncated, onJumpToLine }: {
  analysisId: string; truncated?: boolean; onJumpToLine?: (line: number) => void
}) {
  const { t } = useTranslation()
  const headerTheme = useTableHeaderTheme()
  const headerSx = { bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor } }

  const [data, setData] = useState<ContentionSummary | null>(null)
  const [bucketMinutes, setBucketMinutes] = useState(10)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(25)
  const [filterType, setFilterType] = useState('')
  const [filterComponent, setFilterComponent] = useState('')
  const [filterTable, setFilterTable] = useState('')
  const [filterBucket, setFilterBucket] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    logService.getContentionSummary(analysisId, bucketMinutes).then(res => { if (!cancelled) setData(res) }).catch(() => {})
    return () => { cancelled = true }
  }, [analysisId, bucketMinutes])

  const { data: events, total, loading } = usePaginatedFetch<ContentionEvent>(
    (signal) => logService.getContentionEvents(analysisId, {
      type: filterType || undefined,
      component: filterComponent || undefined,
      table: filterTable || undefined,
      timeFrom: filterBucket ?? undefined,
      timeTo: filterBucket ? bucketEnd(filterBucket, bucketMinutes) : undefined,
      page, size: rowsPerPage, signal,
    }),
    [analysisId, filterType, filterComponent, filterTable, filterBucket, bucketMinutes, page, rowsPerPage],
  )

  const typeLabel = (type: string) => t(`logAnalyzer.contention.types.${type}`, type)
  const summary = data?.summary
  const maxBucket = useMemo(() => Math.max(1, ...(summary?.timeline ?? []).map(b => b.total)), [summary])

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      <Typography variant="body2" color="text.secondary" mb={2}>
        {t('logAnalyzer.contention.description')}
      </Typography>
      {truncated && <Alert severity="warning" sx={{ mb: 2 }}>{t('logAnalyzer.contention.truncated')}</Alert>}

      {summary && (
        <>
          <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
            {summary.byType.map(bt => (
              <Chip key={bt.type}
                label={`${typeLabel(bt.type)}: ${bt.count.toLocaleString()}`}
                variant={filterType === bt.type ? 'filled' : 'outlined'}
                onClick={() => { setFilterType(filterType === bt.type ? '' : bt.type); setPage(0) }}
                sx={{ borderColor: TYPE_COLORS[bt.type], ...(filterType === bt.type ? { bgcolor: TYPE_COLORS[bt.type], color: '#fff' } : {}) }} />
            ))}
            {summary.peak && (
              <Typography variant="body2" color="text.secondary">
                {t('logAnalyzer.contention.peak', {
                  count: summary.peak.total,
                  time: summary.peak.bucketStart.replace('T', ' ').slice(0, 16),
                  minutes: summary.bucketMinutes,
                })}
              </Typography>
            )}
          </Stack>

          {summary.byTable.length > 0 && (
            <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
              <Tooltip title={t('logAnalyzer.contention.byTableHint')} arrow>
                <Typography variant="subtitle2">{t('logAnalyzer.contention.byTable')}</Typography>
              </Tooltip>
              {summary.byTable.map(bt => (
                <Chip key={bt.table} size="small"
                  label={`${bt.table}: ${bt.count.toLocaleString()}`}
                  color={filterTable === bt.table ? 'primary' : 'default'}
                  variant={filterTable === bt.table ? 'filled' : 'outlined'}
                  onClick={() => { setFilterTable(filterTable === bt.table ? '' : bt.table); setPage(0) }}
                  sx={{ fontFamily: "'JetBrains Mono', monospace" }} />
              ))}
            </Stack>
          )}

          <Stack direction="row" spacing={2} alignItems="center" mb={1}>
            <Typography variant="subtitle2">{t('logAnalyzer.contention.timeline')}</Typography>
            <ToggleButtonGroup size="small" exclusive value={bucketMinutes}
              onChange={(_, v) => { if (v != null) { setBucketMinutes(v); setFilterBucket(null); setPage(0) } }}>
              {BUCKET_OPTIONS.map(m => <ToggleButton key={m} value={m} sx={{ py: 0, textTransform: 'none' }}>{m} min</ToggleButton>)}
            </ToggleButtonGroup>
            {filterBucket && (
              <Chip size="small" label={filterBucket.replace('T', ' ').slice(0, 16)}
                onDelete={() => { setFilterBucket(null); setPage(0) }} />
            )}
          </Stack>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 120, mb: 3, overflowX: 'auto', borderBottom: 1, borderColor: 'divider' }}>
            {summary.timeline.map(b => (
              <Tooltip key={b.bucketStart} arrow title={
                <Box>
                  <div>{b.bucketStart.replace('T', ' ').slice(0, 16)}</div>
                  {Object.entries(b.counts).map(([type, n]) => <div key={type}>{typeLabel(type)}: {n}</div>)}
                </Box>
              }>
                <Box onClick={() => { setFilterBucket(filterBucket === b.bucketStart ? null : b.bucketStart); setPage(0) }}
                  sx={{
                    flex: '1 0 6px', maxWidth: 28, height: '100%', display: 'flex', flexDirection: 'column-reverse', cursor: 'pointer',
                    opacity: filterBucket && filterBucket !== b.bucketStart ? 0.35 : 1, '&:hover': { opacity: 0.8 },
                  }}>
                  {Object.entries(b.counts).map(([type, n]) => (
                    <Box key={type} sx={{ height: `${((n ?? 0) / maxBucket) * 100}%`, minHeight: 2, bgcolor: TYPE_COLORS[type as ContentionType] }} />
                  ))}
                </Box>
              </Tooltip>
            ))}
          </Box>

          {summary.byComponent.length > 0 && (
            <>
              <Typography variant="subtitle2" mb={1}>{t('logAnalyzer.contention.byComponent')}</Typography>
              <TableContainer sx={{ mb: 3, maxHeight: 320 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow sx={headerSx}>
                      <TableCell>{t('logAnalyzer.contention.component')}</TableCell>
                      <TableCell>{t('logAnalyzer.contention.type')}</TableCell>
                      <TableCell align="right">{t('logAnalyzer.contention.incidents')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {summary.byComponent.map(c => {
                      const active = filterComponent === c.component && filterType === c.type
                      return (
                        <TableRow key={`${c.component}|${c.type}`} hover selected={active} sx={{ cursor: 'pointer' }}
                          onClick={() => {
                            setFilterComponent(active ? '' : c.component)
                            setFilterType(active ? '' : c.type)
                            setPage(0)
                          }}>
                          <TableCell>
                            <Typography variant="body2" sx={mono}>
                              {c.component === '-' ? t('logAnalyzer.contention.noComponent') : c.component}
                            </Typography>
                          </TableCell>
                          <TableCell><Chip size="small" label={typeLabel(c.type)} sx={{ bgcolor: TYPE_COLORS[c.type], color: '#fff' }} /></TableCell>
                          <TableCell align="right">{c.count.toLocaleString()}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
        </>
      )}

      <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
        <Autocomplete size="small" sx={{ minWidth: 240 }} options={data?.filters.types ?? []}
          value={(filterType || null) as ContentionType | null} getOptionLabel={typeLabel}
          onChange={(_, v) => { setFilterType(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.contention.type')} />} />
        <Autocomplete size="small" sx={{ minWidth: 380 }} options={data?.filters.components ?? []}
          value={filterComponent && filterComponent !== '-' ? filterComponent : null}
          onChange={(_, v) => { setFilterComponent(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.contention.component')} />} />
        <Autocomplete size="small" sx={{ minWidth: 260 }} options={data?.filters.tables ?? []}
          value={filterTable || null}
          onChange={(_, v) => { setFilterTable(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.contention.table')} />} />
      </Stack>

      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow sx={headerSx}>
              <TableCell>{t('logAnalyzer.httpErrors.time')}</TableCell>
              <TableCell>{t('logAnalyzer.contention.type')}</TableCell>
              <TableCell>{t('logAnalyzer.contention.component')}</TableCell>
              <TableCell>{t('logAnalyzer.contention.table')}</TableCell>
              <TableCell>{t('logAnalyzer.apiCalls.thread')}</TableCell>
              <TableCell>{t('logAnalyzer.contention.message')}</TableCell>
              {onJumpToLine && <TableCell>{t('logAnalyzer.customFields.line')}</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {events.map(e => (
              <TableRow key={`${e.lineNumber}-${e.sourceFile}-${e.type}`} hover>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{e.timestamp?.replace('T', ' ') ?? '-'}</Typography></TableCell>
                <TableCell><Chip size="small" label={typeLabel(e.type)} sx={{ bgcolor: TYPE_COLORS[e.type], color: '#fff' }} /></TableCell>
                <TableCell>
                  {e.components.length === 0 ? '-' : e.components.map(c => (
                    <Typography key={c} variant="body2" sx={mono}>{c}</Typography>
                  ))}
                </TableCell>
                <TableCell><Typography variant="body2" sx={mono} noWrap>{e.table ?? '-'}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{e.thread ?? '-'}</Typography></TableCell>
                <TableCell sx={{ maxWidth: 420 }}>
                  <Tooltip title={e.message} arrow>
                    <Typography variant="body2" fontSize="0.8rem" noWrap>{e.message}</Typography>
                  </Tooltip>
                </TableCell>
                {onJumpToLine && <TableCell><LineLink line={e.lineNumber} onClick={onJumpToLine} /></TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination component="div" count={total} page={page} onPageChange={(_, p) => setPage(p)}
        rowsPerPage={rowsPerPage} onRowsPerPageChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(0) }}
        showFirstButton showLastButton />
    </Box>
  )
}
