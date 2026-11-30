import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, TextField, Typography,
} from '@mui/material'
import { Close } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import {
  createScript, readScript, updateScript, isScriptFilename, ScriptApiError, MAX_SCRIPT_BYTES,
  type ScriptType,
} from '../services/postRestoreScriptService'

export interface ScriptEditorTarget {
  type: ScriptType
  /** the script being edited; null when creating a new one */
  filename: string | null
  /** create: suggested name. Comes from an uploaded file. */
  initialFilename?: string
  /** text from an uploaded file: the starting content (create) or the replacement (edit) */
  initialContent?: string
}

interface Props {
  repository: string
  target: ScriptEditorTarget | null
  onClose: () => void
  onSaved: (filename: string) => void
}

export default function PostRestoreScriptEditorDialog({ repository, target, onClose, onSaved }: Props) {
  const { t } = useTranslation()
  const [filename, setFilename] = useState('')
  const [content, setContent] = useState('')
  const [lastModified, setLastModified] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)

  const editing = target?.filename ?? null
  const type = target?.type
  const initialFilename = target?.initialFilename
  const initialContent = target?.initialContent

  // only the latest load may write state: an earlier one answering late belongs to another script
  const loadSeq = useRef(0)

  const load = useCallback(async (keepUploaded: boolean) => {
    if (!type || !editing) return
    const seq = ++loadSeq.current
    setLoading(true)
    setError('')
    setStale(false)
    try {
      const script = await readScript(repository, type, editing)
      if (seq !== loadSeq.current) return
      setLastModified(script.lastModified)
      setContent(keepUploaded && initialContent !== undefined ? initialContent : script.content)
    } catch (e) {
      if (seq !== loadSeq.current) return
      setError(e instanceof Error ? e.message : String(e))
      setLastModified(null)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [repository, type, editing, initialContent])

  useEffect(() => {
    if (!type) return
    setError('')
    setStale(false)
    setSaving(false)
    if (editing) {
      setFilename(editing)
      setContent('')
      setLastModified(null)
      load(true)
    } else {
      loadSeq.current++
      setLoading(false)
      setFilename(initialFilename ?? '')
      setContent(initialContent ?? '')
      setLastModified(null)
    }
  }, [type, editing, initialFilename, initialContent, load])

  const filenameValid = isScriptFilename(filename.trim())
  // a character is at most 3 UTF-8 bytes: only text near the limit is worth encoding to measure
  const tooLarge = useMemo(
    () => content.length > MAX_SCRIPT_BYTES
      || (content.length * 3 > MAX_SCRIPT_BYTES && new Blob([content]).size > MAX_SCRIPT_BYTES),
    [content],
  )
  const canSave = !loading && !saving && !stale && !tooLarge && content.trim() !== ''
    && (editing ? lastModified !== null : filenameValid)

  async function handleSave() {
    if (!type || !canSave) return
    setSaving(true)
    setError('')
    try {
      const saved = editing
        ? await updateScript(repository, type, editing, content, lastModified!)
        : await createScript(repository, type, filename.trim(), content)
      onSaved(saved.filename)
    } catch (e) {
      if (e instanceof ScriptApiError && e.code === 'STALE_EDIT') {
        setStale(true)
      } else {
        setError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={target !== null} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          {editing ? t('scriptsAdmin.editTitle') : t('scriptsAdmin.newTitle')}
          <Typography variant="body2" color="text.secondary">
            {repository} · {type === 'mandatory' ? t('scriptsAdmin.mandatory') : t('scriptsAdmin.optional')}
          </Typography>
        </Box>
        <IconButton onClick={onClose} disabled={saving} sx={{ ml: 'auto' }} aria-label={t('common.close')}>
          <Close />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {stale && (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={<Button color="inherit" size="small" onClick={() => load(false)}>{t('scriptsAdmin.reload')}</Button>}
          >
            {t('scriptsAdmin.staleEdit')}
          </Alert>
        )}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {editing && initialContent !== undefined && !stale && !error && (
          <Alert severity="info" sx={{ mb: 2 }}>{t('scriptsAdmin.replacingFromUpload')}</Alert>
        )}
        <TextField
          label={t('scriptsAdmin.filename')}
          value={filename}
          onChange={(e) => setFilename(e.target.value)}
          disabled={editing !== null || saving}
          error={!editing && filename !== '' && !filenameValid}
          helperText={editing ? undefined : t('scriptsAdmin.filenameHint')}
          fullWidth
          size="small"
          sx={{ mb: 2 }}
          slotProps={{ htmlInput: { 'data-testid': 'script-filename', spellCheck: false } }}
        />
        {loading ? (
          <CircularProgress size={28} sx={{ display: 'block', mx: 'auto', my: 6 }} />
        ) : (
          <TextField
            label={t('scriptsAdmin.content')}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={saving || (editing !== null && lastModified === null)}
            error={tooLarge}
            helperText={tooLarge ? t('scriptsAdmin.tooLarge') : undefined}
            fullWidth
            multiline
            rows={20}
            slotProps={{
              input: { sx: { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.85rem' } },
              htmlInput: { 'data-testid': 'script-content', spellCheck: false },
            }}
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
        <Button variant="contained" onClick={handleSave} disabled={!canSave} data-testid="script-save">
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
