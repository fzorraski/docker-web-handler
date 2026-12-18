import { useMemo, useState } from 'react'
import { Box, ButtonBase, Collapse, Paper, Stack, Typography } from '@mui/material'
import { ExpandLess, ExpandMore } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import type { InsightsSource, TimeProfile } from '../../../services/logAnalyzerService'
import { formatDuration } from '../../../utils/formatDuration'
import {
  buildInsights, volumeVerdict, type EndpointDriver, type Insight, type Tone, type UsageShift,
} from '../../../utils/comparisonInsights'
import { formatCalls, formatMinuteOfDay, formatRangeEnd, type MinuteRange } from '../../../utils/timeProfileComparison'
import { formatPct } from './TimelineComparisonTab'

const TONE_COLOR: Record<Tone, string> = { good: 'success.main', bad: 'error.main', neutral: 'text.disabled' }

const ms = (value: number) => formatDuration(Math.round(value))
const signedMs = (value: number) => `${value < 0 ? '-' : '+'}${ms(Math.abs(value))}`
const count = formatCalls
/** Change of B against A as a percentage, or in ms when A's 0 ms average leaves no percentage. */
const change = (pct: number | null, aAvg: number, bAvg: number) => pct === null ? signedMs(bAvg - aAvg) : formatPct(pct)

const COLLAPSED_KEY = 'logAnalyzer.compare.insightsCollapsed'
const sharePct = (value: number) => `${value.toFixed(1)}%`

interface Props {
  a: TimeProfile
  b: TimeProfile
  /** What A and B stand for, shown once under the title so the sentences can stay short. */
  labelA?: string
  labelB?: string
  /** Window of the day the findings are about; null for all of it. */
  range: MinuteRange | null
  /** Screens are named as such in the sentences that would otherwise say "endpoints". */
  source?: InsightsSource
}

/** The comparison stated as conclusions: how much, how fast, when, and which endpoints. */
export function ComparisonInsights({ a, b, labelA, labelB, range, source = 'api' }: Props) {
  const screens = source === 'screens'
  const { t } = useTranslation()
  const insights = useMemo(() => buildInsights(a, b, range), [a, b, range])
  // Remembered across visits; storage can be unavailable (private mode), which only loses the memory.
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === 'true' } catch { return false }
  })
  const toggle = () => {
    try { localStorage.setItem(COLLAPSED_KEY, String(!collapsed)) } catch { /* ignore */ }
    setCollapsed(!collapsed)
  }
  if (insights.length === 0) return null

  const sentence = (i: Insight): string => {
    switch (i.kind) {
      case 'volume': {
        const values = { a: count(i.aCalls), b: count(i.bCalls), delta: count(Math.abs(i.delta)), pct: formatPct(i.pct) }
        if (i.pct === null) return t('logAnalyzer.compare.insVolumeOneSide', values)
        const verdict = volumeVerdict(i.pct, i.delta)
        return verdict === 'more' ? t('logAnalyzer.compare.insVolumeMore', values)
          : verdict === 'less' ? t('logAnalyzer.compare.insVolumeLess', values)
          : t('logAnalyzer.compare.insVolumeSame', values)
      }
      case 'speed': {
        const values = { a: ms(i.aAvg), b: ms(i.bAvg), pct: change(i.pct, i.aAvg, i.bAvg) }
        if (i.tone === 'neutral') return t('logAnalyzer.compare.insSpeedSame', values)
        const headline = i.tone === 'bad'
          ? t('logAnalyzer.compare.insSpeedSlower', values) : t('logAnalyzer.compare.insSpeedFaster', values)
        const breakdown = t(screens ? 'logAnalyzer.compare.insSpeedBreakdownScreens' : 'logAnalyzer.compare.insSpeedBreakdown',
          { rate: signedMs(i.rateEffect), mix: signedMs(i.mixEffect) })
        return `${headline} ${breakdown}`
      }
      case 'slowCalls':
        return t('logAnalyzer.compare.insSlowCalls', { a: count(i.a), b: count(i.b) })
      case 'peak':
        return t('logAnalyzer.compare.insPeak',
          { aLabel: i.aLabel, aCalls: count(i.aCalls), bLabel: i.bLabel, bCalls: count(i.bCalls) })
      case 'unexplained':
        return t('logAnalyzer.compare.insUnexplained', { count: i.count, label: i.label, pct: change(i.pct, i.aAvg, i.bAvg) })
      case 'worstBucket':
        return t('logAnalyzer.compare.insWorstBucket',
          { label: i.label, a: ms(i.aAvg), b: ms(i.bAvg), pct: change(i.pct, i.aAvg, i.bAvg) })
      case 'slowdownDrivers': return t(screens ? 'logAnalyzer.compare.insSlowdownDriversScreens' : 'logAnalyzer.compare.insSlowdownDrivers')
      case 'speedupDrivers': return t(screens ? 'logAnalyzer.compare.insSpeedupDriversScreens' : 'logAnalyzer.compare.insSpeedupDrivers')
      case 'usageUp': return t('logAnalyzer.compare.insUsageUp')
      case 'usageDown': return t('logAnalyzer.compare.insUsageDown')
    }
  }

  const driver = (d: EndpointDriver) => t('logAnalyzer.compare.insDriverItem',
    { a: ms(d.aAvg), b: ms(d.bAvg), calls: count(d.bCalls), extra: signedMs(d.extraMs) })
  const shift = (s: UsageShift) => t('logAnalyzer.compare.insUsageItem',
    { a: sharePct(s.aShare), b: sharePct(s.bShare) })

  const details = (i: Insight): { endpoint: string; text: string }[] => {
    switch (i.kind) {
      case 'slowdownDrivers':
      case 'speedupDrivers': return i.items.map(d => ({ endpoint: d.endpoint, text: driver(d) }))
      case 'usageUp':
      case 'usageDown': return i.items.map(s => ({ endpoint: s.endpoint, text: shift(s) }))
      default: return []
    }
  }

  // Sides whose numbers are an average day, which the sentences below do not repeat.
  const perDay = [a.averagedDays ? 'A' : null, b.averagedDays ? 'B' : null].filter(Boolean)

  // What stays visible when the panel is collapsed: the two headline numbers.
  const headline = (() => {
    const parts: string[] = []
    for (const i of insights) {
      if (i.kind === 'volume' && i.pct !== null) {
        parts.push(t('logAnalyzer.compare.insHeadlineCalls', { pct: formatPct(i.pct) }))
      } else if (i.kind === 'speed') {
        const pct = change(i.pct === null ? null : Math.abs(i.pct), i.aAvg, i.bAvg).replace(/^[+-]/, '')
        parts.push(i.tone === 'bad' ? t('logAnalyzer.compare.insHeadlineSlower', { pct })
          : i.tone === 'good' ? t('logAnalyzer.compare.insHeadlineFaster', { pct })
          : t('logAnalyzer.compare.insHeadlineSameSpeed'))
      }
    }
    return parts.length > 0 ? `B: ${parts.join(' · ')}` : ''
  })()

  const windowLabel = range
    ? `${formatMinuteOfDay(range.from)} – ${formatRangeEnd(range.to)}`
    : t('logAnalyzer.compare.wholeDay')

  return (
    <Paper elevation={0} sx={{ p: 2, mb: 2, border: '1px solid', borderColor: 'divider' }} data-testid="comparison-insights">
      <ButtonBase onClick={toggle} aria-expanded={!collapsed} disableRipple
        sx={{ width: '100%', justifyContent: 'space-between', textAlign: 'left', borderRadius: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" fontWeight={600} component="span">
            {t('logAnalyzer.compare.insightsTitle', { window: windowLabel })}
          </Typography>
          {collapsed && headline && (
            <Typography variant="body2" color="text.secondary" component="span" sx={{ ml: 1.5 }} data-testid="insights-headline">
              {headline}
            </Typography>
          )}
        </Box>
        {collapsed ? <ExpandMore fontSize="small" color="action" /> : <ExpandLess fontSize="small" color="action" />}
      </ButtonBase>
      <Collapse in={!collapsed} unmountOnExit>
      {labelA && labelB && (
        <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
          {`A = ${labelA} · B = ${labelB}`}
        </Typography>
      )}
      {perDay.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
          {t('logAnalyzer.compare.insPerDay', { sides: perDay.join(', ') })}
        </Typography>
      )}
      <Stack spacing={0.75} mt={1}>
        {insights.map(i => (
          <Stack key={i.kind} direction="row" spacing={1.25} alignItems="flex-start">
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: TONE_COLOR[i.tone], mt: '7px', flexShrink: 0 }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2">{sentence(i)}</Typography>
              {details(i).map(d => (
                <Typography key={d.endpoint} variant="body2" color="text.secondary" sx={{ pl: 1.5 }}>
                  <Box component="span" sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.78rem', color: 'text.primary' }}>
                    {d.endpoint}
                  </Box>
                  {': '}{d.text}
                </Typography>
              ))}
            </Box>
          </Stack>
        ))}
      </Stack>
      </Collapse>
    </Paper>
  )
}
