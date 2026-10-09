// One modal to edit the metadata of a backup (version, database, description)
// or a snapshot (label, description). The operations password lives in the
// same form, so a save is a single step; under RBAC the field is hidden and
// the backend ignores it. Errors stay inside the dialog with the form intact.
import { useState, useEffect, useRef } from 'react'
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material'
import { Edit } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { useAuth } from './AuthProvider'
import { useRateLimitLock } from '../hooks/useRateLimitLock'

export type MetadataKind = 'dump' | 'snapshot'

export interface MetadataValues {
  version: string
  databaseName: string
  label: string
  description: string
}

export type SaveMetadata = (values: MetadataValues, password: string) => Promise<{ success: boolean; error?: string }>

interface Props {
  open: boolean
  kind: MetadataKind
  /** Name shown in the title so the user knows which record is being edited. */
  name: string
  initial: Partial<MetadataValues>
  onClose: () => void
  onSave: SaveMetadata
}

// Mirrors InputValidator.DATABASE_NAME_PATTERN on the backend.
const DATABASE_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/

export function isValidDatabaseName(name: string): boolean {
  return name === '' || DATABASE_NAME_PATTERN.test(name)
}

function normalize(initial: Partial<MetadataValues>): MetadataValues {
  return {
    version: initial.version ?? '',
    databaseName: initial.databaseName ?? '',
    label: initial.label ?? '',
    description: initial.description ?? '',
  }
}

export default function EditMetadataDialog({ open, kind, name, initial, onClose, onSave }: Props) {
  const { t } = useTranslation()
  const { rbacEnabled } = useAuth()
  const [original, setOriginal] = useState<MetadataValues>(() => normalize(initial))
  const [values, setValues] = useState<MetadataValues>(original)
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { retryAfter, locked, lockIfRateLimited, reset: resetLock } = useRateLimitLock()

  // The form is (re)filled only when the dialog opens. Reading `initial`
  // through a ref keeps a parent re-render from wiping the user's typing.
  const initialRef = useRef(initial)
  initialRef.current = initial
  useEffect(() => {
    if (!open) return
    const start = normalize(initialRef.current)
    setOriginal(start)
    setValues(start)
    setPassword('')
    setError('')
    setSaving(false)
    resetLock()
  }, [open, resetLock])

  const trimmed: MetadataValues = {
    version: values.version.trim(),
    databaseName: values.databaseName.trim(),
    label: values.label.trim(),
    description: values.description.trim(),
  }
  const dirty = kind === 'dump'
    ? trimmed.version !== original.version || trimmed.databaseName !== original.databaseName || trimmed.description !== original.description
    : trimmed.label !== original.label || trimmed.description !== original.description
  const databaseNameInvalid = kind === 'dump' && !isValidDatabaseName(trimmed.databaseName)
  const needPassword = !rbacEnabled
  const canSave = dirty && !databaseNameInvalid && !saving && !locked && (!needPassword || password !== '')

  function set<K extends keyof MetadataValues>(key: K, value: string) {
    setValues(prev => ({ ...prev, [key]: value }))
    setError('')
  }

  async function handleSave() {
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const result = await onSave(trimmed, password)
      if (result.success) {
        onClose()
      } else {
        setError(result.error || t('database.editMetadata.failedToUpdate'))
      }
    } catch (e) {
      // A rate limit shows as the countdown, not as a lingering error text.
      if (!lockIfRateLimited(e)) {
        setError(e instanceof Error ? e.message : t('common.unexpectedError'))
      }
    } finally {
      setSaving(false)
      // A failed attempt never keeps the typed password, so Enter cannot
      // resend the same wrong one and burn another rate-limit attempt.
      setPassword('')
    }
  }

  function handleClose() {
    if (!saving) onClose()
  }

  // Enter submits from single-line fields; the description is multiline so
  // Enter inserts a line break there.
  function submitOnEnter(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleSave()
    }
  }

  const passwordError = needPassword && /password|senha|contraseña/i.test(error)
  const message = locked ? t('common.rateLimited', { seconds: retryAfter }) : error

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Edit />
        {t(kind === 'dump' ? 'database.editMetadata.dumpTitle' : 'database.editMetadata.snapshotTitle')}
      </DialogTitle>
      <DialogContent dividers sx={{ pt: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
        <Typography
          variant="body2"
          sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary', wordBreak: 'break-all' }}
        >
          {name}
        </Typography>

        {kind === 'dump' ? (
          <>
            <TextField
              fullWidth
              size="small"
              autoFocus
              label={t('database.dumpColumns.version')}
              value={values.version}
              onChange={(e) => set('version', e.target.value)}
              onKeyDown={submitOnEnter}
              helperText={t('database.editMetadata.versionHelper')}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: 50 } }}
            />
            <TextField
              fullWidth
              size="small"
              label={t('database.dumpColumns.database')}
              value={values.databaseName}
              onChange={(e) => set('databaseName', e.target.value)}
              onKeyDown={submitOnEnter}
              error={databaseNameInvalid}
              helperText={databaseNameInvalid
                ? t('database.editMetadata.invalidDatabaseName')
                : t('database.editMetadata.databaseNameHelper')}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: 63, style: { fontFamily: "'JetBrains Mono', monospace" } } }}
            />
          </>
        ) : (
          <TextField
            fullWidth
            size="small"
            autoFocus
            label={t('database.snapColumns.label')}
            value={values.label}
            onChange={(e) => set('label', e.target.value)}
            onKeyDown={submitOnEnter}
            helperText={t('database.editMetadata.labelHelper')}
            disabled={saving}
            slotProps={{ htmlInput: { maxLength: 100 } }}
          />
        )}

        <TextField
          fullWidth
          size="small"
          label={t('common.description')}
          value={values.description}
          onChange={(e) => set('description', e.target.value)}
          multiline
          minRows={2}
          maxRows={5}
          helperText={t('database.editMetadata.descriptionHelper')}
          disabled={saving}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />

        {needPassword && (
          <TextField
            fullWidth
            size="small"
            type="password"
            label={t('common.operationsPassword')}
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError('') }}
            onKeyDown={submitOnEnter}
            autoComplete="off"
            disabled={saving || locked}
            error={passwordError || locked}
            helperText={passwordError || locked ? message : t('database.editMetadata.passwordHelper')}
          />
        )}

        {message && !(passwordError || locked) && (
          <Alert severity="error">{message}</Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={handleClose} color="inherit" disabled={saving}>{t('common.cancel')}</Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={!canSave}
          startIcon={saving ? <CircularProgress size={20} /> : <Edit />}
        >
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
