import { useState, useEffect } from 'react'
import {
  Autocomplete, Box, Typography, Chip, LinearProgress, TextField, Stack, Tooltip,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer,
  TablePagination, TableSortLabel,
} from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useTableHeaderTheme } from '../../hooks/useTableHeaderTheme'
import { usePaginatedFetch } from '../../hooks/usePaginatedFetch'
import { formatDuration } from '../../utils/formatDuration'
import { LineLink } from './LineLink'
import type { JobExecution, JobHealth } from '../../services/logAnalyzerService'
import * as logService from '../../services/logAnalyzerService'

type SortField = 'time' | 'duration' | 'name'
type SortDir = 'asc' | 'desc'

export function JobsTab({ analysisId, onJumpToLine }: { analysisId: string; onJumpToLine?: (line: number) => void }) {
  const { t } = useTranslation()
  const headerTheme = useTableHeaderTheme()

  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(25)
  const [filterJob, setFilterJob] = useState('')
  const [filterThread, setFilterThread] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [sort, setSort] = useState<SortField>('time')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [jobNames, setJobNames] = useState<string[]>([])
  const [threads, setThreads] = useState<string[]>([])
  const [health, setHealth] = useState<JobHealth[]>([])

  useEffect(() => {
    logService.getJobFilters(analysisId).then(res => {
      setJobNames(res.jobNames)
      setThreads(res.threads)
    }).catch(() => {})
    logService.getJobHealth(analysisId).then(setHealth).catch(() => {})
  }, [analysisId])

  const { data: jobs, total, loading } = usePaginatedFetch<JobExecution>(
    (signal) => logService.getJobs(analysisId, {
      jobName: filterJob || undefined,
      thread: filterThread || undefined,
      status: filterStatus || undefined,
      sort,
      sortDir,
      page, size: rowsPerPage, signal,
    }),
    [analysisId, filterJob, filterThread, filterStatus, sort, sortDir, page, rowsPerPage],
  )

  const handleSort = (field: SortField) => {
    if (sort === field) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc')
    } else {
      setSort(field)
      setSortDir(field === 'duration' ? 'desc' : 'asc')
    }
    setPage(0)
  }

  const lineLink = (line: number) => onJumpToLine
    ? <LineLink line={line} onClick={onJumpToLine} />
    : null

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {health.length > 0 && (
        <>
          <Typography variant="subtitle2">{t('logAnalyzer.jobs.health.title')}</Typography>
          <Typography variant="body2" color="text.secondary" mb={1}>{t('logAnalyzer.jobs.health.description')}</Typography>
          <TableContainer sx={{ mb: 3, maxHeight: 360 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow sx={{ bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor } }}>
                  <TableCell>{t('logAnalyzer.jobs.name')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.executions')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.failures')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.avg')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.max')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.total')}</TableCell>
                  <TableCell align="right">{t('logAnalyzer.jobs.health.interval')}</TableCell>
                  <TableCell align="right">
                    <Tooltip title={t('logAnalyzer.jobs.health.occupancyHint')} arrow>
                      <span>{t('logAnalyzer.jobs.health.occupancy')}</span>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {health.map(h => (
                  <TableRow key={h.jobName} hover selected={filterJob === h.jobName} sx={{ cursor: 'pointer' }}
                    onClick={() => { setFilterJob(filterJob === h.jobName ? '' : h.jobName); setPage(0) }}>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.8rem">{h.jobName}</Typography>
                        {h.alwaysFailing && <Chip size="small" color="error" label={t('logAnalyzer.jobs.health.alwaysFailing')} />}
                        {h.unfinished > 0 && <Chip size="small" variant="outlined" color="warning" label={t('logAnalyzer.jobs.health.unfinished', { count: h.unfinished })} />}
                      </Stack>
                    </TableCell>
                    <TableCell align="right">{h.executions.toLocaleString()}</TableCell>
                    <TableCell align="right">
                      {h.failures > 0
                        ? <Chip size="small" color={h.failureRatePct >= 50 ? 'error' : 'warning'} label={`${h.failures.toLocaleString()} (${h.failureRatePct}%)`} />
                        : '0'}
                    </TableCell>
                    <TableCell align="right">{formatDuration(h.avgDurationMs)}</TableCell>
                    <TableCell align="right">{formatDuration(h.maxDurationMs)}</TableCell>
                    <TableCell align="right">{formatDuration(h.totalDurationMs)}</TableCell>
                    <TableCell align="right">{h.medianIntervalMs > 0 ? formatDuration(h.medianIntervalMs) : '-'}</TableCell>
                    <TableCell align="right">
                      {h.occupancyPct < 0 ? '-' : h.occupancyPct >= 25
                        ? <Chip size="small" color={h.occupancyPct >= 75 ? 'error' : 'warning'} label={`${h.occupancyPct}%`} />
                        : `${h.occupancyPct}%`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
      <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" useFlexGap alignItems="center">
        <Autocomplete
          size="small"
          sx={{ minWidth: 250 }}
          options={jobNames}
          value={filterJob || null}
          onChange={(_, v) => { setFilterJob(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.jobs.name')} />}
        />
        <Autocomplete
          size="small"
          sx={{ minWidth: 200 }}
          options={threads}
          value={filterThread || null}
          onChange={(_, v) => { setFilterThread(v ?? ''); setPage(0) }}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.apiCalls.thread')} />}
        />
        <Autocomplete
          size="small"
          sx={{ minWidth: 160 }}
          options={[
            { value: 'success', label: t('logAnalyzer.jobs.statusSuccess') },
            { value: 'failed', label: t('logAnalyzer.jobs.statusFailed') },
          ]}
          value={filterStatus ? { value: filterStatus, label: filterStatus === 'failed' ? t('logAnalyzer.jobs.statusFailed') : t('logAnalyzer.jobs.statusSuccess') } : null}
          onChange={(_, v) => { setFilterStatus(v?.value ?? ''); setPage(0) }}
          getOptionLabel={(o) => o.label}
          isOptionEqualToValue={(o, v) => o.value === v.value}
          renderInput={(params) => <TextField {...params} label={t('logAnalyzer.jobs.result')} />}
        />
      </Stack>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow sx={{ bgcolor: headerTheme.theadBg, '& th': { color: headerTheme.theadColor } }}>
              <TableCell sortDirection={sort === 'name' ? sortDir : false}>
                <TableSortLabel active={sort === 'name'} direction={sort === 'name' ? sortDir : 'asc'} onClick={() => handleSort('name')}
                  sx={{ color: 'inherit !important', '& .MuiTableSortLabel-icon': { color: 'inherit !important' } }}>
                  {t('logAnalyzer.jobs.name')}
                </TableSortLabel>
              </TableCell>
              <TableCell>{t('logAnalyzer.jobs.trigger')}</TableCell>
              <TableCell>{t('logAnalyzer.apiCalls.thread')}</TableCell>
              <TableCell sortDirection={sort === 'time' ? sortDir : false}>
                <TableSortLabel active={sort === 'time'} direction={sort === 'time' ? sortDir : 'asc'} onClick={() => handleSort('time')}
                  sx={{ color: 'inherit !important', '& .MuiTableSortLabel-icon': { color: 'inherit !important' } }}>
                  {t('logAnalyzer.jobs.start')}
                </TableSortLabel>
              </TableCell>
              <TableCell>{t('logAnalyzer.jobs.end')}</TableCell>
              <TableCell sortDirection={sort === 'duration' ? sortDir : false}>
                <TableSortLabel active={sort === 'duration'} direction={sort === 'duration' ? sortDir : 'desc'} onClick={() => handleSort('duration')}
                  sx={{ color: 'inherit !important', '& .MuiTableSortLabel-icon': { color: 'inherit !important' } }}>
                  {t('logAnalyzer.apiCalls.duration')}
                </TableSortLabel>
              </TableCell>
              <TableCell>{t('logAnalyzer.jobs.result')}</TableCell>
              {onJumpToLine && <TableCell>{t('logAnalyzer.customFields.line')}</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {jobs.map((job) => (
              <TableRow key={`${job.startLineNumber}-${job.sourceFile}`} hover>
                <TableCell><Typography variant="body2" fontFamily="'JetBrains Mono', monospace" fontSize="0.8rem">{job.jobName}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem">{job.triggerName ?? '-'}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{job.thread}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{job.startTimestamp?.replace('T', ' ')}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" noWrap>{job.endTimestamp?.replace('T', ' ')}</Typography></TableCell>
                <TableCell><Chip size="small" label={formatDuration(job.durationMs)} color={job.durationMs >= 10000 ? 'warning' : 'default'} /></TableCell>
                <TableCell><Typography variant="body2" fontSize="0.8rem" color={job.result && job.result !== 'null' ? 'error.main' : 'text.secondary'}>{job.result}</Typography></TableCell>
                {onJumpToLine && <TableCell>{lineLink(job.startLineNumber)}</TableCell>}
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
