import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, IconButton, InputLabel, List, ListItem, MenuItem, Paper, Select, Stack, TextField,
  Tooltip, Typography,
} from '@mui/material'
import { Add, Delete, DriveFileRenameOutline, Edit, Link as LinkIcon, UploadFile } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { useNotification } from './NotificationProvider'
import PostRestoreScriptEditorDialog, { type ScriptEditorTarget } from './PostRestoreScriptEditorDialog'
import type { PostRestoreScriptInfo } from '../services/dumpService'
import {
  listScripts, deleteScript, moveScript, linkScripts, unlinkScripts, isScriptFilename, decodeScript, MAX_SCRIPT_BYTES,
  type ScriptListing, type ScriptType,
} from '../services/postRestoreScriptService'
import { formatScriptSize } from '../utils/format'

interface MoveTarget {
  type: ScriptType
  filename: string
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export default function PostRestoreScriptsTab({ repositories }: { repositories: string[] }) {
  const { t } = useTranslation()
  const { notify, confirm } = useNotification()
  const [repository, setRepository] = useState(repositories[0] ?? '')
  const [listing, setListing] = useState<ScriptListing | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [editorTarget, setEditorTarget] = useState<ScriptEditorTarget | null>(null)
  const [moveSource, setMoveSource] = useState<MoveTarget | null>(null)
  const [moveTo, setMoveTo] = useState<MoveTarget>({ type: 'optional', filename: '' })
  const [moving, setMoving] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkSource, setLinkSource] = useState('')
  const [linking, setLinking] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploadTypeRef = useRef<ScriptType>('optional')
  const repositoryRef = useRef(repository)
  repositoryRef.current = repository

  useEffect(() => {
    if (!repositories.includes(repository)) setRepository(repositories[0] ?? '')
  }, [repositories, repository])

  // only the latest request may write state, so a slow answer for a repository
  // the user already left can never be shown under the current one
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    if (!repository) return
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadError('')
    try {
      const result = await listScripts(repository)
      if (seq === loadSeq.current) setListing(result)
    } catch (e) {
      if (seq !== loadSeq.current) return
      setListing(null)
      setLoadError(message(e))
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [repository])

  useEffect(() => {
    // never leave another repository's scripts on screen: every action targets the selected one
    setListing(null)
    setEditorTarget(null)
    setMoveSource(null)
    setLinkOpen(false)
    load()
  }, [load])

  function scriptsOf(type: ScriptType): PostRestoreScriptInfo[] {
    return (type === 'mandatory' ? listing?.mandatory : listing?.optional) ?? []
  }

  function handleUploadClick(type: ScriptType) {
    uploadTypeRef.current = type
    fileInputRef.current?.click()
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_SCRIPT_BYTES) {
      notify(t('scriptsAdmin.tooLarge'), 'error')
      return
    }
    const type = uploadTypeRef.current
    const uploadedFor = repository
    const reader = new FileReader()
    reader.onload = (ev) => {
      if (uploadedFor !== repositoryRef.current) return
      const content = decodeScript(ev.target?.result as ArrayBuffer)
      if (content === null) {
        notify(t('scriptsAdmin.notUtf8'), 'error')
        return
      }
      // a file named like an existing script is a new version of it, not a duplicate
      const exists = scriptsOf(type).some(s => s.filename === file.name)
      setEditorTarget(exists
        ? { type, filename: file.name, initialContent: content }
        : { type, filename: null, initialFilename: file.name, initialContent: content })
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleDelete(type: ScriptType, filename: string) {
    const question = type === 'mandatory' ? 'scriptsAdmin.confirmDeleteMandatory' : 'scriptsAdmin.confirmDelete'
    if (!await confirm(t(question, { filename }))) return
    try {
      await deleteScript(repository, type, filename)
      notify(t('scriptsAdmin.deleted', { filename }))
    } catch (e) {
      notify(message(e), 'error')
    }
    load()
  }

  function openMove(type: ScriptType, filename: string) {
    setMoveSource({ type, filename })
    setMoveTo({ type, filename })
  }

  async function handleMove() {
    if (!moveSource) return
    setMoving(true)
    try {
      const target = { type: moveTo.type, filename: moveTo.filename.trim() }
      await moveScript(repository, moveSource.type, moveSource.filename, target)
      notify(t('scriptsAdmin.moved', { filename: target.filename }))
      setMoveSource(null)
    } catch (e) {
      notify(message(e), 'error')
    } finally {
      setMoving(false)
    }
    load()
  }

  async function handleLink() {
    if (!linkSource) return
    setLinking(true)
    try {
      await linkScripts(repository, linkSource)
      notify(t('scriptsAdmin.linked', { source: linkSource }))
      setLinkOpen(false)
    } catch (e) {
      notify(message(e), 'error')
    } finally {
      setLinking(false)
    }
    load()
  }

  async function handleUnlink() {
    if (!await confirm(t('scriptsAdmin.confirmUnlink', { source: listing?.usesScriptsOf ?? '' }))) return
    try {
      await unlinkScripts(repository)
      notify(t('scriptsAdmin.unlinked'))
    } catch (e) {
      notify(message(e), 'error')
    }
    load()
  }

  const moveName = moveTo.filename.trim()
  const moveChanged = moveSource !== null && (moveName !== moveSource.filename || moveTo.type !== moveSource.type)
  const moveTypeAvailable = (type: ScriptType) =>
    type === 'mandatory' ? listing?.mandatoryConfigured : listing?.optionalConfigured

  function renderSection(type: ScriptType) {
    const scripts = scriptsOf(type)
    const configured = type === 'mandatory' ? listing?.mandatoryConfigured : listing?.optionalConfigured
    const writable = listing?.writable ?? false
    const mandatoryNames = new Set((listing?.mandatory ?? []).map(s => s.filename))
    return (
      <Paper elevation={2} sx={{ p: 2.5, mb: 3, borderRadius: 2 }} data-testid={`scripts-${type}`}>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 0.5 }}>
          <Typography variant="h6" fontWeight="bold">
            {type === 'mandatory' ? t('scriptsAdmin.mandatory') : t('scriptsAdmin.optional')}
          </Typography>
          <Chip size="small" variant="outlined" label={t('scriptsAdmin.count', { count: scripts.length })} />
          {configured && writable && (
            <Stack direction="row" spacing={1} sx={{ ml: 'auto' }}>
              <Button size="small" startIcon={<UploadFile />} onClick={() => handleUploadClick(type)}>
                {t('scriptsAdmin.upload')}
              </Button>
              <Button
                size="small"
                variant="contained"
                startIcon={<Add />}
                onClick={() => setEditorTarget({ type, filename: null })}
                data-testid={`new-script-${type}`}
              >
                {t('scriptsAdmin.newScript')}
              </Button>
            </Stack>
          )}
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {type === 'mandatory' ? t('scriptsAdmin.mandatoryDesc') : t('scriptsAdmin.optionalDesc')}
        </Typography>
        {!configured ? (
          <Alert severity="info">{t('scriptsAdmin.notConfigured')}</Alert>
        ) : scripts.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ py: 1 }}>{t('scriptsAdmin.empty')}</Typography>
        ) : (
          <List dense disablePadding>
            {scripts.map((script) => (
              <ListItem
                key={script.filename}
                divider
                disableGutters
                sx={{ gap: 1, flexWrap: 'wrap' }}
                data-testid={`script-${type}-${script.filename}`}
              >
                <Typography
                  component="span"
                  sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.9rem', wordBreak: 'break-all' }}
                >
                  {script.filename}
                </Typography>
                <Chip size="small" variant="outlined" label={formatScriptSize(script.fileSize)} />
                {type === 'optional' && mandatoryNames.has(script.filename) && (
                  <Tooltip title={t('scriptsAdmin.shadowedHint')}>
                    <Chip size="small" color="warning" variant="outlined" label={t('scriptsAdmin.shadowed')} />
                  </Tooltip>
                )}
                {writable && <Box sx={{ ml: 'auto', display: 'flex' }}>
                  <Tooltip title={t('scriptsAdmin.edit')}>
                    <IconButton
                      size="small"
                      aria-label={t('scriptsAdmin.edit')}
                      onClick={() => setEditorTarget({ type, filename: script.filename })}
                    >
                      <Edit fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('scriptsAdmin.renameOrMove')}>
                    <IconButton
                      size="small"
                      aria-label={t('scriptsAdmin.renameOrMove')}
                      onClick={() => openMove(type, script.filename)}
                    >
                      <DriveFileRenameOutline fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('common.delete')}>
                    <IconButton
                      size="small"
                      color="error"
                      aria-label={t('common.delete')}
                      onClick={() => handleDelete(type, script.filename)}
                    >
                      <Delete fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>}
              </ListItem>
            ))}
          </List>
        )}
      </Paper>
    )
  }

  if (repositories.length === 0) {
    return <Alert severity="info">{t('scriptsAdmin.noRepositories')}</Alert>
  }

  return (
    <Box>
      <input ref={fileInputRef} type="file" accept=".sql" hidden onChange={handleFileChosen} data-testid="script-file-input" />

      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2, mb: 2 }}>
        <FormControl size="small" sx={{ minWidth: 280 }}>
          <InputLabel id="scripts-repository-label">{t('scriptsAdmin.repository')}</InputLabel>
          <Select
            labelId="scripts-repository-label"
            label={t('scriptsAdmin.repository')}
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
          >
            {repositories.map(repo => <MenuItem key={repo} value={repo}>{repo}</MenuItem>)}
          </Select>
        </FormControl>
        {listing && listing.linkCandidates.length > 0 && (
          <Button
            size="small"
            startIcon={<LinkIcon />}
            onClick={() => { setLinkSource(listing.linkCandidates[0]); setLinkOpen(true) }}
            data-testid="link-open"
          >
            {t('scriptsAdmin.useAnother')}
          </Button>
        )}
      </Box>

      {listing?.usesScriptsOf ? (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          data-testid="linked-notice"
          action={
            <Stack direction="row" spacing={1}>
              {repositories.includes(listing.usesScriptsOf) && (
                <Button color="inherit" size="small" onClick={() => setRepository(listing.usesScriptsOf!)}>
                  {t('scriptsAdmin.goToSource', { source: listing.usesScriptsOf })}
                </Button>
              )}
              <Button color="inherit" size="small" onClick={handleUnlink} data-testid="unlink">
                {t('scriptsAdmin.useOwn')}
              </Button>
            </Stack>
          }
        >
          {t('scriptsAdmin.linkedTo', { source: listing.usesScriptsOf })}
        </Alert>
      ) : (
        <>
          {listing && listing.sharedWith.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {t('scriptsAdmin.sharedWith', { repositories: listing.sharedWith.join(', ') })}
            </Alert>
          )}
          {listing && !listing.writable && (
            <Alert severity="info" sx={{ mb: 2 }}>{t('scriptsAdmin.readOnly')}</Alert>
          )}
        </>
      )}
      {listing && listing.mandatory.length === 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="no-mandatory-warning">
          {t('scriptsAdmin.noMandatory')}
        </Alert>
      )}
      {loadError && <Alert severity="error" sx={{ mb: 2 }}>{loadError}</Alert>}

      {loading && !listing ? (
        <CircularProgress size={28} sx={{ display: 'block', mx: 'auto', my: 4 }} />
      ) : listing && (
        <>
          {renderSection('mandatory')}
          {renderSection('optional')}
        </>
      )}

      <PostRestoreScriptEditorDialog
        repository={repository}
        target={editorTarget}
        onClose={() => setEditorTarget(null)}
        onSaved={(filename) => {
          setEditorTarget(null)
          notify(t('scriptsAdmin.saved', { filename }))
          load()
        }}
      />

      <Dialog open={linkOpen} onClose={linking ? undefined : () => setLinkOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('scriptsAdmin.useAnother')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('scriptsAdmin.linkExplain', { repository })}
          </Typography>
          <FormControl size="small" fullWidth>
            <InputLabel id="link-source-label">{t('scriptsAdmin.linkSource')}</InputLabel>
            <Select
              labelId="link-source-label"
              label={t('scriptsAdmin.linkSource')}
              value={linkSource}
              onChange={(e) => setLinkSource(e.target.value)}
            >
              {(listing?.linkCandidates ?? []).map(repo => <MenuItem key={repo} value={repo}>{repo}</MenuItem>)}
            </Select>
          </FormControl>
          {listing && listing.mandatory.length + listing.optional.length > 0 && (
            <Alert severity="info" sx={{ mt: 2 }}>{t('scriptsAdmin.linkKeepsOwn')}</Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLinkOpen(false)} disabled={linking}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={handleLink} disabled={linking || !linkSource} data-testid="link-confirm">
            {t('common.confirm')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={moveSource !== null} onClose={moving ? undefined : () => setMoveSource(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('scriptsAdmin.renameOrMove')}</DialogTitle>
        <DialogContent>
          <TextField
            label={t('scriptsAdmin.filename')}
            value={moveTo.filename}
            onChange={(e) => setMoveTo(m => ({ ...m, filename: e.target.value }))}
            error={!isScriptFilename(moveName)}
            helperText={t('scriptsAdmin.filenameHint')}
            fullWidth
            size="small"
            sx={{ mt: 1, mb: 2 }}
            slotProps={{ htmlInput: { 'data-testid': 'move-filename', spellCheck: false } }}
          />
          <FormControl size="small" fullWidth>
            <InputLabel id="move-type-label">{t('scriptsAdmin.type')}</InputLabel>
            <Select
              labelId="move-type-label"
              label={t('scriptsAdmin.type')}
              value={moveTo.type}
              onChange={(e) => setMoveTo(m => ({ ...m, type: e.target.value as ScriptType }))}
            >
              <MenuItem value="mandatory" disabled={!moveTypeAvailable('mandatory')}>{t('scriptsAdmin.mandatory')}</MenuItem>
              <MenuItem value="optional" disabled={!moveTypeAvailable('optional')}>{t('scriptsAdmin.optional')}</MenuItem>
            </Select>
          </FormControl>
          {moveSource && moveTo.type !== moveSource.type && (
            <Alert severity={moveTo.type === 'mandatory' ? 'warning' : 'info'} sx={{ mt: 2 }}>
              {moveTo.type === 'mandatory' ? t('scriptsAdmin.toMandatoryHint') : t('scriptsAdmin.toOptionalHint')}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMoveSource(null)} disabled={moving}>{t('common.cancel')}</Button>
          <Button
            variant="contained"
            onClick={handleMove}
            disabled={moving || !moveChanged || !isScriptFilename(moveName)}
            data-testid="move-confirm"
          >
            {t('common.save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
