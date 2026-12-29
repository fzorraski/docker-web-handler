import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Box, Paper, Typography, Switch, TextField, IconButton, Tooltip, Chip,
  CircularProgress, Divider, Tabs, Tab, MenuItem,
} from '@mui/material'
import { Check, RestartAlt, InfoOutlined } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { listSettings, updateSettings, resetSetting, type RuntimeSetting } from '../../services/settingsService'
import { useNotification } from '../NotificationProvider'
import { buildSettingGroups } from '../../utils/settingsTree'

/** String settings that must be an absolute directory inside a container; other strings only need to be non-empty. */
const CONTAINER_PATH_KEYS = new Set(['terminalImageUploadPath', 'terminalUploadDefaultPath'])
/** String settings that must keep the {path} placeholder. */
const PATH_TEMPLATE_KEYS = new Set(['terminalImagePathTemplate'])

/** Comma-separated image names; an empty value is valid and means "no image". */
const IMAGE_LIST_KEYS = new Set(['protectedImages', 'hiddenImages'])

/** Mirrors InputValidator.validateImageList: up to 100 names of image-reference characters; blank entries are ignored. */
export function isImageList(value: string): boolean {
  const entries = value.split(',').map((e) => e.trim()).filter((e) => e !== '')
  return entries.length <= 100 && entries.every((e) => /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$/.test(e))
}

/** Multi-line settings holding one `image=command;command` line per image; empty is valid and clears them. */
const INIT_COMMAND_KEYS = new Set(['terminalInitCommands'])

/** Mirrors TerminalInitCommands.validate: up to 50 distinct images, lines of at most 500 chars, no control characters. */
export function isInitCommands(value: string): boolean {
  const lines = value.split(/\r?\n/).filter((l) => l.trim() !== '')
  const line = /^\s*[A-Za-z0-9][A-Za-z0-9._/:@-]*\s*=[^\x00-\x1f\x7f]*$/
  if (lines.length > 50 || !lines.every((l) => l.length <= 500 && line.test(l))) return false
  const names = lines.map((l) => l.slice(0, l.indexOf('=')).trim().replace(/[:@][^/]*$/, '').split('/').pop())
  return new Set(names).size === names.length
}

/** Mirrors InputValidator.validateContainerPath: absolute, not the root, no '..', safe characters, at most 4096 chars. */
export function isContainerPath(value: string): boolean {
  const v = value.trim()
  return v !== '/' && v.length <= 4096 && !v.includes('..') && /^\/[A-Za-z0-9/_.-]+$/.test(v)
}

interface Props {
  /** The sub-tab to show, when the page keeps it in the address; unknown or absent = the first. */
  section?: string | null
  onSectionChange?: (section: string) => void
}

export default function SettingsTab({ section, onSectionChange }: Props = {}) {
  const { t } = useTranslation()
  const { notify } = useNotification()
  const [settings, setSettings] = useState<RuntimeSetting[]>([])
  const [loading, setLoading] = useState(true)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  // local drafts for integer fields, keyed by setting key
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const groups = useMemo(() => buildSettingGroups(settings), [settings])
  // One sub-tab per category. Drafts live above the tabs, so switching keeps unsaved edits.
  const [category, setCategory] = useState<string | null>(null)
  const wanted = section ?? category
  const activeCategory = groups.some((g) => g.category === wanted) ? wanted : groups[0]?.category ?? null

  const load = useCallback(async () => {
    try {
      setSettings(await listSettings())
    } catch (e) {
      notify(e instanceof Error ? e.message : t('common.unexpectedError'), 'error')
    } finally {
      setLoading(false)
    }
  }, [notify, t])

  useEffect(() => { load() }, [load])

  function applyResult(updated: RuntimeSetting[]) {
    setSettings(updated)
    setDrafts({})
  }

  async function saveValue(key: string, value: boolean | number | string) {
    setSavingKey(key)
    try {
      applyResult(await updateSettings({ [key]: value }))
      notify(t('settings.saved'), 'success')
    } catch (e) {
      notify(e instanceof Error ? e.message : t('common.unexpectedError'), 'error')
    } finally {
      setSavingKey(null)
    }
  }

  async function handleReset(key: string) {
    setSavingKey(key)
    try {
      applyResult(await resetSetting(key))
      notify(t('settings.resetDone'), 'success')
    } catch (e) {
      notify(e instanceof Error ? e.message : t('common.unexpectedError'), 'error')
    } finally {
      setSavingKey(null)
    }
  }

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress size={28} />
      </Box>
    )
  }

  return (
    <Paper elevation={2} sx={{ borderRadius: 2, p: 3 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('settings.description')}
      </Typography>
      <Tabs
        value={activeCategory ?? false}
        onChange={(_, value: string) => { setCategory(value); onSectionChange?.(value) }}
        variant="scrollable"
        scrollButtons="auto"
        sx={{ mb: 1, borderBottom: 1, borderColor: 'divider', minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none' } }}
      >
        {groups.map((group) => {
          const overridden = group.rows.filter((row) => row.setting.overridden).length
          return (
            <Tab
              key={group.category}
              value={group.category}
              id={`settings-tab-${group.category}`}
              aria-controls={`settings-panel-${group.category}`}
              label={
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <span>{t(`settings.categories.${group.category}` as never, { defaultValue: group.category })}</span>
                  {overridden > 0 && (
                    <Tooltip title={t('settings.overriddenCount', { count: overridden })}>
                      <Chip label={overridden} size="small" color="warning" variant="outlined" sx={{ height: 18, fontSize: 11 }} />
                    </Tooltip>
                  )}
                </Box>
              }
            />
          )
        })}
      </Tabs>
      {groups.filter((group) => group.category === activeCategory).map((group) => {
        return (
      <Box key={group.category} role="tabpanel" id={`settings-panel-${group.category}`} aria-labelledby={`settings-tab-${group.category}`} sx={{ display: 'flex', flexDirection: 'column' }}>
        {group.rows.map(({ setting: s, depth, inactive: reason }, i) => {
          const noteId = reason ? `settings-note-${s.key}` : undefined
          const draft = drafts[s.key]
          const draftValue = draft !== undefined ? draft : String(s.value)
          const changed = s.type !== 'boolean' && s.type !== 'choice' && draft !== undefined && draft !== String(s.value)
          // 0 is meaningful for some settings (e.g. audit retention = keep forever); the backend enforces per-key minimums
          const isText = s.type === 'string' || s.type === 'text'
          const draftValid = s.type === 'text'
            ? isInitCommands(draftValue)
            : s.type === 'string'
            ? (CONTAINER_PATH_KEYS.has(s.key)
                ? isContainerPath(draftValue)
                : PATH_TEMPLATE_KEYS.has(s.key)
                  ? (draftValue.trim() === '' || draftValue.includes('{path}')) && draftValue.length <= 200
                  : IMAGE_LIST_KEYS.has(s.key)
                    ? isImageList(draftValue)
                    : draftValue.trim().length > 0)
            : /^\d+$/.test(draftValue) && Number(draftValue) >= 0
          // templates keep their spaces on purpose (e.g. "{path}" followed by a word)
          const parsedDraft = isText
            ? (PATH_TEMPLATE_KEYS.has(s.key) ? (draftValue.trim() === '' ? '' : draftValue) : draftValue.trim())
            : Number(draftValue)
          const busy = savingKey === s.key
          return (
            <Box key={s.key}>
              {i > 0 && <Divider />}
              <Box
                sx={{
                  display: 'flex', alignItems: 'center', gap: 2, py: 1.5, flexWrap: 'wrap',
                  pl: depth * 3,
                  // Dimmed, never disabled: an admin can prepare values before enabling the parent.
                  ...(reason && { opacity: 0.6, '&:focus-within': { opacity: 1 } }),
                }}
              >
                <Box sx={{ flex: 1, minWidth: 220 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t(`settings.keys.${s.key}` as never)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {INIT_COMMAND_KEYS.has(s.key)
                      ? t('settings.initCommandsHint')
                      : t('settings.default', { value: String(s.defaultValue) === '' && IMAGE_LIST_KEYS.has(s.key) ? t('settings.noImages') : String(s.defaultValue) })}
                  </Typography>
                  {reason && (
                    <Typography id={noteId} variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.25 }}>
                      <InfoOutlined sx={{ fontSize: 14 }} />
                      {reason.kind === 'setting'
                        ? t('settings.inactiveUntil', { parent: t(`settings.keys.${reason.parentKey}` as never) })
                        : t('settings.inactiveProperty', { property: reason.property })}
                    </Typography>
                  )}
                </Box>
                {s.overridden && (
                  <Chip label={t('settings.overridden')} size="small" color="warning" variant="outlined" />
                )}
                {s.type === 'boolean' ? (
                  <Switch
                    checked={s.value === true}
                    onChange={(e) => saveValue(s.key, e.target.checked)}
                    disabled={busy}
                    size="small"
                    inputProps={{ 'aria-describedby': noteId }}
                  />
                ) : s.type === 'choice' ? (
                  // a choice is saved on selection, like a switch: there is no draft to confirm
                  <TextField
                    select
                    value={String(s.value)}
                    onChange={(e) => saveValue(s.key, e.target.value)}
                    size="small"
                    sx={{ width: 160 }}
                    disabled={busy}
                    slotProps={{ htmlInput: { 'aria-describedby': noteId } }}
                  >
                    {(s.options ?? [String(s.value)]).map((option) => (
                      <MenuItem key={option} value={option}>
                        {t(`settings.options.${s.key}.${option}` as never, { defaultValue: option })}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <TextField
                      value={draftValue}
                      onChange={(e) => setDrafts(prev => ({ ...prev, [s.key]: e.target.value }))}
                      size="small"
                      sx={{ width: s.type === 'text' ? 360 : s.type === 'string' ? 260 : 100 }}
                      disabled={busy}
                      error={changed && !draftValid}
                      // one image per line: Enter adds a line there, so only the button saves
                      {...(s.type === 'text' && {
                        multiline: true, minRows: 2, maxRows: 8,
                        placeholder: 'myimage=clear;support-repl',
                      })}
                      slotProps={{ htmlInput: {
                        'aria-describedby': noteId,
                        ...(s.type === 'text' && { spellCheck: false, style: { fontFamily: '"JetBrains Mono", monospace', fontSize: 13 } }),
                      } }}
                      onKeyDown={(e) => { if (s.type !== 'text' && e.key === 'Enter' && changed && draftValid && !busy) saveValue(s.key, parsedDraft) }}
                    />
                    <Tooltip title={t('common.save')}>
                      <span>
                        <IconButton
                          size="small"
                          color="success"
                          aria-label={t('common.save')}
                          disabled={!changed || !draftValid || busy}
                          onClick={() => saveValue(s.key, parsedDraft)}
                        >
                          {busy ? <CircularProgress size={16} /> : <Check fontSize="small" />}
                        </IconButton>
                      </span>
                    </Tooltip>
                  </Box>
                )}
                <Tooltip title={t('settings.resetToDefault')}>
                  <span>
                    <IconButton
                      size="small"
                      color="warning"
                      disabled={!s.overridden || busy}
                      aria-label={t('settings.resetToDefault')}
                      onClick={() => handleReset(s.key)}
                    >
                      <RestartAlt fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Box>
            </Box>
          )
        })}
      </Box>
        )
      })}
    </Paper>
  )
}
