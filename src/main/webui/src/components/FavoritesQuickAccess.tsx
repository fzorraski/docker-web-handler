// Navbar star: a panel with the user's favorite containers and their most common actions,
// reachable from every page.
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, Popover, Tooltip, Typography,
} from '@mui/material'
import type { SxProps, Theme } from '@mui/material'
import { Code, FiberManualRecord, PlayArrow, Star, Stop, Terminal } from '@mui/icons-material'
import type { DockerContainer } from '../types'
import { getContainers, getFeatures } from '../services/containerService'
import { subscribeContainerUpdates } from '../services/sseService'
import { useAuth } from './AuthProvider'
import { useNotification } from './NotificationProvider'
import { useFavoriteContainers } from '../hooks/useFavoriteContainers'
import { useContainerActions } from '../hooks/useContainerActions'
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh'
import { containerPortLinks, isContainerUp } from '../utils/containerPorts'
import type { ContainerQuickAction, ContainerQuickActionState } from '../utils/containerQuickAction'
import { P } from '../utils/permissions'

const MONO = "'JetBrains Mono', monospace"

interface Props {
  /** styling of the trigger button, so it matches the bar it sits in */
  buttonSx?: SxProps<Theme>
  /** called when the panel sends the user to another page (the mobile drawer closes on it) */
  onNavigate?: () => void
  /** Ctrl+K / ⌘K toggles this panel; set on one instance only */
  shortcut?: boolean
}

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
const SHORTCUT_LABEL = IS_MAC ? '⌘K' : 'Ctrl+K'

export default function FavoritesQuickAccess({ buttonSx, onNavigate, shortcut = false }: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const { notify, confirm } = useNotification()
  const { currentUser, hasPermission } = useAuth()
  const canOperate = hasPermission(P.CONTAINERS_OPERATE)
  const canTerminal = hasPermission(P.TERMINAL_ACCESS)
  const canViewLogs = hasPermission(P.LOGS_VIEW)
  const { favorites, toggleFavorite } = useFavoriteContainers(currentUser?.username)

  // under the star when clicked, in the middle of the page when summoned by the keyboard
  const [placement, setPlacement] = useState<'anchored' | 'centered' | null>(null)
  const open = placement !== null
  const close = useCallback(() => setPlacement(null), [])
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Ctrl+K (⌘K on a Mac) opens and closes the panel from any page. It stays out of
  // the way of other dialogs: in the container terminal Ctrl+K belongs to the shell.
  useEffect(() => {
    if (!shortcut) return
    const onKeyDown = (e: KeyboardEvent) => {
      // autofill and password managers send key events without a key
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.key?.toLowerCase() !== 'k' || e.altKey || e.shiftKey) return
      if (e.isComposing || e.defaultPrevented) return
      if (open) {
        e.preventDefault()
        close()
        return
      }
      if (document.querySelector('.MuiModal-root:not(.MuiModal-hidden)')) return
      e.preventDefault()
      setPlacement('centered')
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [shortcut, open, close])
  // null until the first answer arrives
  const [containers, setContainers] = useState<DockerContainer[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [terminalEnabled, setTerminalEnabled] = useState(false)
  // containers somebody is operating on right now, here or in another session
  const [lockedIds, setLockedIds] = useState<Set<string>>(new Set())

  // responses can come back out of order, so only the newest request is applied
  const loadSeq = useRef(0)
  const openRef = useRef(false)
  const load = useCallback(() => {
    // a start or stop that finishes after the panel was closed has nothing to refresh
    if (!openRef.current) return
    const seq = ++loadSeq.current
    getContainers()
      .then((data) => {
        if (seq !== loadSeq.current) return
        setContainers(data)
        setLoadError(false)
      })
      .catch(() => { if (seq === loadSeq.current) setLoadError(true) })
  }, [])

  const { schedule: scheduleRefresh, cancel: cancelRefresh } = useCoalescedRefresh(load)

  // Nothing is fetched and no connection is held while the panel is closed.
  useEffect(() => {
    if (!open) return
    openRef.current = true
    load()
    getFeatures().then((f) => setTerminalEnabled(f.terminal)).catch(() => setTerminalEnabled(false))
    const unsubscribe = subscribeContainerUpdates(
      scheduleRefresh,
      (ids) => setLockedIds((prev) => new Set([...prev, ...ids])),
      (ids) => setLockedIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      }),
    )
    return () => {
      cancelRefresh()
      unsubscribe()
      // locks announced while closed are never heard, so none are assumed next time
      setLockedIds(new Set())
      // a response still in flight belongs to a panel that is gone
      loadSeq.current++
      openRef.current = false
      // the next opening starts from a fresh list, not from this one with live buttons
      setContainers(null)
      setLoadError(false)
    }
  }, [open, load, scheduleRefresh, cancelRefresh])

  // same confirm prompt, locking, protection and memory-guard handling as the table
  const actions = useContainerActions({ notify, confirm, t, loadContainers: load })

  // stop has its in-flight marker in the shared hook; start gets one here, so a
  // second click cannot send a second start
  const [startingId, setStartingId] = useState<string | null>(null)
  async function start(c: DockerContainer) {
    setStartingId(c.containerId)
    try {
      await actions.handleStart(c.containerId, c.names)
    } finally {
      setStartingId(null)
    }
  }

  const { present, missing } = useMemo(() => {
    const byName = new Map((containers ?? []).map((c) => [c.names, c]))
    const names = [...favorites].sort((a, b) => a.localeCompare(b))
    return {
      present: names.flatMap((name) => byName.get(name) ?? []),
      // only known once a list has arrived: before that every favorite would look missing
      missing: containers ? names.filter((name) => !byName.has(name)) : [],
    }
  }, [containers, favorites])

  function handOff(action: ContainerQuickAction) {
    close()
    onNavigate?.()
    const state: ContainerQuickActionState = { quickAction: action }
    // already on the containers page: no second history entry for the same page
    navigate('/', { state, replace: location.pathname === '/' })
  }

  const host = window.location.hostname
  // kept while the panel fades out, so it does not jump to the other position on its way
  const lastPlacement = useRef<'anchored' | 'centered'>('anchored')
  if (placement) lastPlacement.current = placement
  const centered = lastPlacement.current === 'centered'

  // the centre is computed from the window, so a resize while open has to recompute it
  const [, setViewportTick] = useState(0)
  useEffect(() => {
    if (placement !== 'centered') return
    const onResize = () => setViewportTick((n) => n + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [placement])

  return (
    <>
      {/* No favorites, no star in the bar. It stays while its own panel is open, so
          removing the last favorite does not pull the anchor from under the panel. */}
      {(favorites.size > 0 || placement === 'anchored') && (
        <Tooltip title={shortcut ? `${t('containers.favorites.quickAccess')} (${SHORTCUT_LABEL})` : t('containers.favorites.quickAccess')} arrow>
          <IconButton
            ref={buttonRef}
            aria-label={t('containers.favorites.quickAccess')}
            aria-haspopup="dialog"
            onClick={() => setPlacement('anchored')}
            sx={buttonSx}
          >
            <Star />
          </IconButton>
        </Tooltip>
      )}

      <Popover
        open={open}
        onClose={close}
        {...(centered ? {
          // a fixed point a little above the middle, so the panel grows downwards from it
          anchorReference: 'anchorPosition' as const,
          anchorPosition: { top: Math.round(window.innerHeight * 0.18), left: Math.round(window.innerWidth / 2) },
          transformOrigin: { vertical: 'top' as const, horizontal: 'center' as const },
        } : {
          anchorEl: buttonRef.current,
          anchorOrigin: { vertical: 'bottom' as const, horizontal: 'right' as const },
          transformOrigin: { vertical: 'top' as const, horizontal: 'right' as const },
        })}
        slotProps={{
          // centred it reads as a dialog, so the page behind is dimmed like one
          backdrop: { invisible: !centered },
          paper: { sx: { width: centered ? 520 : 400, maxWidth: 'calc(100vw - 32px)', maxHeight: centered ? '64vh' : '70vh', display: 'flex', flexDirection: 'column' } },
        }}
      >
        <Box sx={{ px: 2, py: 1.25, display: 'flex', alignItems: 'center', gap: 1 }}>
          <Star fontSize="small" sx={{ color: 'warning.main' }} />
          <Typography variant="subtitle2" sx={{ fontWeight: 700, flex: 1 }}>
            {t('containers.favorites.quickAccess')}
          </Typography>
          {open && containers === null && !loadError && <CircularProgress size={16} />}
          {centered && (
            <Box component="kbd" sx={{ px: 0.75, border: '1px solid', borderColor: 'divider', borderRadius: 0.75, color: 'text.secondary', fontFamily: MONO, fontSize: '0.7rem', lineHeight: 1.6 }}>
              Esc
            </Box>
          )}
        </Box>
        <Divider />

        <Box sx={{ overflowY: 'auto' }}>
          {loadError && (
            <Alert
              severity="error"
              sx={{ m: 1.5 }}
              action={<Button color="inherit" size="small" onClick={load}>{t('containers.loadFailedRetry')}</Button>}
            >
              {t('containers.loadFailed')}
            </Alert>
          )}

          {favorites.size === 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 3, textAlign: 'center' }}>
              {t('containers.favorites.empty')}
            </Typography>
          )}

          {present.map((c, index) => {
            const up = isContainerUp(c.status)
            const links = containerPortLinks(c, host)
            const stopping = actions.stoppingId === c.containerId
            // same rule as the table: no actions on a container in the middle of an operation
            const starting = startingId === c.containerId
            const locked = lockedIds.has(c.containerId) && !stopping && !starting
            return (
              <Box
                key={c.containerId}
                data-testid="favorite-row"
                sx={{ px: 2, py: 1, borderTop: index === 0 ? 0 : '1px solid', borderColor: 'divider' }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Tooltip title={c.status}>
                    <FiberManualRecord sx={{ fontSize: 10, color: up ? 'success.main' : 'error.main', flexShrink: 0 }} />
                  </Tooltip>
                  <Typography
                    noWrap
                    title={c.names}
                    sx={{ flex: 1, minWidth: 0, ml: 0.5, fontFamily: MONO, fontSize: '0.85rem', fontWeight: 600 }}
                  >
                    {c.names}
                  </Typography>

                  {locked && <CircularProgress size={16} sx={{ mx: 0.75 }} />}
                  {!locked && canOperate && up && !c.protectedFlag && (
                    <Tooltip title={stopping ? t('containers.stopping') : t('containers.stop')}>
                      <span>
                        <IconButton
                          size="small"
                          color="warning"
                          // the tooltip labels the wrapping span, not the button itself
                          aria-label={t('containers.stop')}
                          disabled={stopping}
                          onClick={() => actions.handleStop(c.containerId, c.names, c.protectedFlag)}
                        >
                          {stopping ? <CircularProgress size={16} color="inherit" /> : <Stop fontSize="small" />}
                        </IconButton>
                      </span>
                    </Tooltip>
                  )}
                  {!locked && canOperate && !up && (
                    <Tooltip title={t('containers.start')}>
                      <span>
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={t('containers.start')}
                          disabled={starting}
                          onClick={() => start(c)}
                        >
                          {starting ? <CircularProgress size={16} color="inherit" /> : <PlayArrow fontSize="small" />}
                        </IconButton>
                      </span>
                    </Tooltip>
                  )}
                  {!locked && !stopping && terminalEnabled && canTerminal && up && (
                    <Tooltip title={t('containers.terminal.openTerminal')}>
                      <IconButton size="small" onClick={() => handOff({ type: 'terminal', name: c.names })}>
                        <Code fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {canViewLogs && (
                    <Tooltip title={t('containers.logs.viewLogs')}>
                      <IconButton size="small" onClick={() => handOff({ type: 'logs', name: c.names })}>
                        <Terminal fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  <Tooltip title={t('containers.favorites.remove')}>
                    <IconButton size="small" onClick={() => toggleFavorite(c.names)} sx={{ color: 'warning.main' }}>
                      <Star fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>

                {links.length > 0 && (
                  <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5, ml: 2 }}>
                    {links.map(({ port, href }) => (
                      <Chip
                        key={port}
                        label={port}
                        size="small"
                        variant="outlined"
                        color="primary"
                        component="a"
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        clickable
                        sx={{ fontFamily: MONO, fontSize: '0.75rem', height: 22 }}
                      />
                    ))}
                  </Box>
                )}
              </Box>
            )
          })}

          {missing.length > 0 && (
            <>
              <Divider />
              <Typography sx={{ px: 2, pt: 1, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em', fontSize: '0.65rem', fontWeight: 600 }}>
                {t('containers.favorites.notAvailable')}
              </Typography>
              {missing.map((name) => (
                <Box key={name} data-testid="favorite-missing" sx={{ px: 2, display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography noWrap title={name} sx={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: '0.8rem', color: 'text.disabled' }}>
                    {name}
                  </Typography>
                  <Tooltip title={t('containers.favorites.remove')}>
                    <IconButton size="small" onClick={() => toggleFavorite(name)}>
                      <Star fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              ))}
              <Box sx={{ height: 8 }} />
            </>
          )}
        </Box>
      </Popover>
    </>
  )
}
