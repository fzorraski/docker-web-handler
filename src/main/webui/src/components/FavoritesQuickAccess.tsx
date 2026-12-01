// Navbar star: a panel with the user's favorite containers and their most common actions,
// reachable from every page.
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, Popover, Tooltip, Typography,
} from '@mui/material'
import type { SxProps, Theme } from '@mui/material'
import { Code, FiberManualRecord, KeyboardArrowDown, KeyboardArrowUp, PlayArrow, Star, Stop, Terminal } from '@mui/icons-material'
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
  const { favorites, toggleFavorite, swapFavoriteOrder } = useFavoriteContainers(currentUser?.username)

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
    // the stored order is the user's own
    const names = [...favorites]
    return {
      present: names.flatMap((name) => byName.get(name) ?? []),
      // only known once a list has arrived: before that every favorite would look missing
      missing: containers ? names.filter((name) => !byName.has(name)) : [],
    }
  }, [containers, favorites])

  const host = window.location.hostname

  // What can be done with a favorite right now; the buttons and the keys both go by it.
  function rowState(c: DockerContainer) {
    const up = isContainerUp(c.status)
    const stopping = actions.stoppingId === c.containerId
    const starting = startingId === c.containerId
    // same rule as the table: no actions on a container in the middle of an operation
    const locked = lockedIds.has(c.containerId) && !stopping && !starting
    return {
      up,
      links: containerPortLinks(c, host),
      stopping,
      starting,
      locked,
      // a refresh can show the new state before the request that caused it has returned
      canStop: !locked && !starting && canOperate && up && !c.protectedFlag,
      canStart: !locked && !stopping && canOperate && !up,
      canOpenTerminal: !locked && !stopping && terminalEnabled && canTerminal && up,
    }
  }

  // ---- keyboard: one favorite is highlighted and the keys act on it
  // The highlight follows the container, not the row number: the list is rebuilt on
  // every update, and a key must never land on whatever slid into that position.
  const [activeName, setActiveName] = useState<string | null>(null)
  const lastActiveIndex = useRef(0)
  const foundIndex = activeName === null ? -1 : present.findIndex((c) => c.names === activeName)
  // when the highlighted favorite is gone, the row that took its place gets the highlight
  const activeIndex = foundIndex >= 0 ? foundIndex : Math.max(0, Math.min(lastActiveIndex.current, present.length - 1))
  lastActiveIndex.current = activeIndex
  const setActiveIndex = (index: number) => setActiveName(present[index]?.names ?? null)

  const activeRowRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  // only a move made with the keys scrolls: scrolling on hover would slide the list under the pointer
  const scrollToActive = useRef(false)
  useEffect(() => {
    if (!open) return
    setActiveName(null)
    lastActiveIndex.current = 0
    lastG.current = 0
  }, [open])
  useEffect(() => {
    if (!scrollToActive.current) return
    scrollToActive.current = false
    activeRowRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex])

  // The row trades places with its neighbour among the favorites shown; the highlight
  // goes with it, since it follows the container.
  function moveRow(index: number, delta: number) {
    const moved = present[index]
    const neighbour = present[index + delta]
    if (!moved || !neighbour || delta === 0) return
    if (!swapFavoriteOrder(moved.names, neighbour.names)) return
    scrollToActive.current = true
    setActiveName(moved.names)
  }

  // The pointer only takes the highlight when it has really travelled. Rows slide
  // under a resting pointer when the list scrolls or two rows trade places, and
  // browsers report that as a mouse move too; after a click on a move button the
  // row has left the pointer, and the hand's jitter must not hand the highlight
  // to the row that arrived.
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const pointerHold = useRef<{ x: number; y: number } | null>(null)
  function onRowPointerMove(e: React.MouseEvent, index: number) {
    const last = lastPointer.current
    lastPointer.current = { x: e.clientX, y: e.clientY }
    if (last && last.x === e.clientX && last.y === e.clientY) return
    const hold = pointerHold.current
    if (hold) {
      if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 16) return
      pointerHold.current = null
    }
    if (index !== activeIndex) setActiveIndex(index)
  }
  function onMoveButton(e: React.MouseEvent, index: number, delta: number) {
    // a click made with the keyboard has no position
    if (e.detail > 0) pointerHold.current = { x: e.clientX, y: e.clientY }
    moveRow(index, delta)
  }

  // A favorite that vanished hands the highlight to the row that took its place for
  // good: if it comes back (an upgrade recreates it), the highlight does not jump back.
  useEffect(() => {
    if (activeName !== null && foundIndex < 0 && present.length > 0) setActiveName(present[activeIndex]?.names ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeName, foundIndex, present.length])

  const lastG = useRef(0)
  // always the latest closure, so the listener is attached once per opening
  const onPanelKey = useRef<(e: KeyboardEvent) => void>(() => {})
  onPanelKey.current = (e) => {
    // autofill and password managers send key events without a key
    if (!e.key || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return
    const target = e.target as HTMLElement | null
    if (target?.isContentEditable || target?.closest?.('input, textarea, select')) return
    // A confirmation or any other dialog on top of the panel owns the keyboard. The
    // panel itself may sit on top of one (the mobile drawer), so it is the topmost
    // open dialog that counts, not how many there are.
    const openModals = document.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden)')
    if (openModals[openModals.length - 1] !== popoverRef.current) return
    if (present.length === 0) return

    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (key !== 'g') lastG.current = 0

    // Shift+J / Shift+K (or Alt+arrows) carry the highlighted favorite down or up the list
    const down = key === 'j' || key === 'ArrowDown'
    const up = key === 'k' || key === 'ArrowUp'
    if ((e.shiftKey && (key === 'j' || key === 'k')) || (e.altKey && (key === 'ArrowDown' || key === 'ArrowUp'))) {
      e.preventDefault()
      // one step per press: a held key would rewrite the stored list thirty times a second
      if (e.repeat) return
      moveRow(Math.min(activeIndex, present.length - 1), down ? 1 : up ? -1 : 0)
      return
    }
    if (e.altKey) return
    const moving = ['ArrowDown', 'ArrowUp', 'j', 'k'].includes(key)
    // a held key may keep moving the highlight, but must not repeat an action
    if (e.repeat && !moving) return

    const move = (index: number) => {
      e.preventDefault()
      const next = Math.min(Math.max(index, 0), present.length - 1)
      if (next === activeIndex) return
      // A button of the row being left may still have the focus, and Enter or Space
      // would press it. Letting go of it keeps the keys on the highlighted row.
      const focused = document.activeElement as HTMLElement | null
      if (focused?.closest?.('[data-favorite-row]')) focused.blur()
      scrollToActive.current = true
      setActiveIndex(next)
    }
    const c = present[Math.min(activeIndex, present.length - 1)]
    const state = rowState(c)
    const act = (run: () => void) => { e.preventDefault(); run() }

    // Vim: G is the last row, gg the first
    if (key === 'g' && e.shiftKey) return move(present.length - 1)
    if (key === 'g') {
      const now = Date.now()
      if (now - lastG.current < 600) { lastG.current = 0; return move(0) }
      lastG.current = now
      return
    }
    switch (key) {
      case 'ArrowDown': case 'j': return move(activeIndex + 1)
      case 'ArrowUp': case 'k': return move(activeIndex - 1)
      case 'Home': return move(0)
      case 'End': return move(present.length - 1)
      case 'Enter':
        // Enter on a focused button or link is that control's own click
        if (target?.closest?.('button, a')) return
      // falls through
      case 'o':
        if (state.links.length > 0) act(() => window.open(state.links[0].href, '_blank', 'noopener,noreferrer'))
        return
      case 't':
        if (state.canOpenTerminal) act(() => handOff({ type: 'terminal', name: c.names }))
        return
      case 'l':
        if (canViewLogs) act(() => handOff({ type: 'logs', name: c.names }))
        return
      case 's':
        if (state.canStop && !state.stopping) act(() => actions.handleStop(c.containerId, c.names, c.protectedFlag))
        else if (state.canStart && !state.starting) act(() => start(c))
        return
      default:
        if (/^[1-9]$/.test(e.key) && Number(e.key) <= present.length) move(Number(e.key) - 1)
    }
  }
  useEffect(() => {
    if (!open) return
    const listener = (e: KeyboardEvent) => onPanelKey.current(e)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [open])

  function handOff(action: ContainerQuickAction) {
    close()
    onNavigate?.()
    const state: ContainerQuickActionState = { quickAction: action }
    // already on the containers page: no second history entry for the same page
    navigate('/', { state, replace: location.pathname === '/' })
  }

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
        ref={popoverRef}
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
          paper: { role: 'dialog', 'aria-label': t('containers.favorites.quickAccess'), sx: { width: centered ? 520 : 400, maxWidth: 'calc(100vw - 32px)', maxHeight: centered ? '64vh' : '70vh', display: 'flex', flexDirection: 'column' } },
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
            const { up, links, stopping, starting, locked, canStop, canStart, canOpenTerminal } = rowState(c)
            const active = index === activeIndex
            return (
              <Box
                key={c.containerId}
                data-testid="favorite-row"
                data-favorite-row
                ref={active ? activeRowRef : undefined}
                aria-current={active ? 'true' : undefined}
                onMouseMove={(e) => onRowPointerMove(e, index)}
                // tabbing to a button makes its row the one the keys act on
                onFocus={() => { if (!active) setActiveIndex(index) }}
                sx={{
                  px: 2,
                  py: 1,
                  borderTop: index === 0 ? 0 : '1px solid',
                  borderColor: 'divider',
                  // the row the keyboard acts on
                  boxShadow: active ? (theme) => `inset 3px 0 0 ${theme.palette.primary.main}` : 'none',
                  bgcolor: active ? 'action.hover' : 'transparent',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography component="span" aria-hidden sx={{ width: 12, mr: 0.25, fontFamily: MONO, fontSize: '0.7rem', color: 'text.disabled', flexShrink: 0 }}>
                    {index < 9 ? index + 1 : ''}
                  </Typography>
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

                  {/* Always there, so the row does not reflow and Tab reaches them; seen on the
                      highlighted row. At the edge a button is marked unavailable instead of
                      disabled: disabling the button that has the focus drops the focus, and
                      the next Enter would then open the row's port. */}
                  {present.length > 1 && (
                    <Box sx={{ display: 'flex', opacity: active ? 1 : 0, '&:focus-within': { opacity: 1 } }}>
                      {([[-1, 'moveUp', index === 0], [1, 'moveDown', index === present.length - 1]] as const).map(([delta, label, atEdge]) => (
                        <IconButton
                          key={label}
                          size="small"
                          aria-label={t(`containers.favorites.${label}`)}
                          title={t(`containers.favorites.${label}`)}
                          aria-disabled={atEdge || undefined}
                          onClick={(e) => { if (!atEdge) onMoveButton(e, index, delta) }}
                          sx={{ p: 0.125, ...(atEdge && { opacity: 0.38, cursor: 'default' }) }}
                        >
                          {delta < 0 ? <KeyboardArrowUp sx={{ fontSize: 18 }} /> : <KeyboardArrowDown sx={{ fontSize: 18 }} />}
                        </IconButton>
                      ))}
                    </Box>
                  )}
                  {locked && <CircularProgress size={16} sx={{ mx: 0.75 }} />}
                  {canStop && (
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
                  {canStart && (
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
                  {canOpenTerminal && (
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

        {present.length > 0 && (
          <>
            <Divider />
            <Box data-testid="favorite-keys" sx={{ px: 2, py: 0.75, display: 'flex', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.25, color: 'text.secondary', fontSize: '0.7rem' }}>
              {/* only the keys this user can actually use */}
              {([
                ['↑↓ j k', 'move', true],
                ['1–9', 'jump', true],
                ['Shift+J/K', 'reorder', present.length > 1],
                ['Enter', 'open', true],
                ['S', 'startStop', canOperate],
                ['T', 'terminal', terminalEnabled && canTerminal],
                ['L', 'logs', canViewLogs],
              ] as const).filter(([, , shown]) => shown).map(([keys, label]) => (
                <Box key={label} component="span" sx={{ whiteSpace: 'nowrap' }}>
                  <Box component="kbd" sx={{ fontFamily: MONO, color: 'text.primary' }}>{keys}</Box>
                  {' '}{t(`containers.favorites.keys.${label}`)}
                </Box>
              ))}
            </Box>
          </>
        )}
      </Popover>
    </>
  )
}
