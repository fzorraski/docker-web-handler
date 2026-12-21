import { useState, useEffect } from 'react'
import {
  Alert, Autocomplete, Box, Chip, Typography, LinearProgress, TextField, Stack, Tooltip,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, TablePagination,
} from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../../hooks/useTableHeaderTheme'
import { usePaginatedFetch } from '../../hooks/usePaginatedFetch'
import { LineLink } from './LineLink'
import type { HttpErrorSummary, HttpRequestError } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'

/** "org.hibernate.StaleStateException" -> "StaleStateException" */
export function shortClassName(name: string | null | undefined): string {
  if (!name) return '-'
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1) : name
}

const mono = { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' } as const

export function HttpErrorsTab({ analysisId, truncated, onJumpToLine }: {
  analysisId: string; truncated?: boolean; onJumpToLine?: (line: number) => void
}) {
  const { t } = useTranslation()
  const headerTheme = useTableHeaderTheme()
  const headerSx = { bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor } }

  const [summary, setSummary] = useState<HttpErrorSummary | null>(null)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(25)
  const [filterUrl, setFilterUrl] = useState('')
  const [filterCause, setFilterCause] = useState('')

  useEffect(() => {
    let cancelled = false
    logService.getHttpErrorSummary(analysisId).then(res => { if (!cancelled) setSummary(res) }).catch(() => {})
    return () => { cancelled = true }
  }, [analysisId])

  const { data: errors, total, loading } = usePaginatedFetch<HttpRequestError>(
    (signal) => logService.getHttpErrors(analysisId, {
      url: filterUrl || undefined,
      cause: filterCause || undefined,
      page, size: rowsPerPage, signal,
    }),
    [analysisId, filterUrl, filterCause, page, rowsPerPage],
  )

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      <Typography variant="body2" color="text.secondary" mb={2}>
        {t('logAnalyzer.httpErrors.description')}
      </Typography>
      {truncated && <Alert severity="warning" sx={{ mb: 2 }}>{t('logAnalyzer.httpErrors.truncated')}</Alert>}

      {summary && summary.urls.length > 0 && (
        <TableContainer sx={{ mb: 3, maxHeight: 320 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={headerSx}>
                <TableCell>{t('logAnalyzer.httpErrors.url')}</TableCell>
                <TableCell align="right">{t('logAnalyzer.httpErrors.count')}</TableCell>
                <TableCell>{t('logAnalyzer.httpErrors.rootCause')}</TableCell>
                <TableCell>{t('logAnalyzer.failures.firstSeen')}</TableCell>
                <TableCell>{t('logAnalyzer.failures.lastSeen')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {summary.urls.map(u => (
                <TableRow key={u.url} hover selected={filterUrl === u.url} sx={{ cursor: 'pointer' }}
                  onClick={() => { setFilterUrl(filterUrl === u.url ? '' : u.url); setPage(0) }}>
                  <TableCell><Typography variant="body2" sx={mono}>{u.url}</Typography></TableCell>
                  <TableCell align="right"><Chip size="small" color="error" label={u.count.toLocaleString()} /></TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {u.causes.map(c => (
                        <Tooltip key={c.type} title={c.type} arrow>
                          <Chip size="small" variant="outlined" label={`${shortClassName(c.type)} × ${c.count}`} />
                        </Tooltip>
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{u.firstSeen?.replace('T', ' ') ?? '-'}</Typography></TableCell>
                  <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{u.lastSeen?.replace('T', ' ') ?? '-'}</Typography></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
        <Autocomplete size="small" sx={{ minWidth: 380 }} options={summary?.filters.urls ?? []}
          value={filterUrl || null} onChange={(_, v) => { setFilterUrl(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.httpErrors.url')} />} />
        <Autocomplete size="small" sx={{ minWidth: 320 }} options={summary?.filters.causes ?? []}
          value={filterCause || null} onChange={(_, v) => { setFilterCause(v ?? ''); setPage(0) }}
          getOptionLabel={shortClassName}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.httpErrors.rootCause')} />} />
      </Stack>

      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow sx={headerSx}>
              <TableCell>{t('logAnalyzer.httpErrors.time')}</TableCell>
              <TableCell>{t('logAnalyzer.httpErrors.url')}</TableCell>
              <TableCell>{t('logAnalyzer.apiCalls.thread')}</TableCell>
              <TableCell>{t('logAnalyzer.httpErrors.rootCause')}</TableCell>
              {onJumpToLine && <TableCell>{t('logAnalyzer.customFields.line')}</TableCell>}
              {onJumpToLine && <TableCell>{t('logAnalyzer.httpErrors.request')}</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {errors.map(e => (
              <TableRow key={`${e.lineNumber}-${e.sourceFile}`} hover>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{e.timestamp?.replace('T', ' ') ?? '-'}</Typography></TableCell>
                <TableCell><Typography variant="body2" sx={mono}>{e.url}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{e.thread}</Typography></TableCell>
                <TableCell sx={{ maxWidth: 520 }}>
                  <Tooltip title={e.rootCause ?? ''} arrow>
                    <Typography variant="body2" fontSize="0.8rem" color="error.main" noWrap>
                      {e.rootCause ?? shortClassName(e.exceptionType)}
                    </Typography>
                  </Tooltip>
                </TableCell>
                {onJumpToLine && <TableCell><LineLink line={e.lineNumber} onClick={onJumpToLine} /></TableCell>}
                {onJumpToLine && (
                  <TableCell>
                    {e.requestLineNumber != null
                      ? <Tooltip title={e.requestEndpoint ?? ''} arrow><span><LineLink line={e.requestLineNumber} onClick={onJumpToLine} /></span></Tooltip>
                      : '-'}
                  </TableCell>
                )}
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
