import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import dayjs from 'dayjs'
import customParseFormat from 'dayjs/plugin/customParseFormat'
import type { DockerContainer } from '../types'
import {
  getContainers,
  getAllowedRepositories,
  isDatabaseListingEnabled,
  isMigrationEnabled as checkMigrationEnabled,
  getMigratedDatabases,
  getFeatures,
  type FeatureFlags,
  getMemoryStatus,
  type HostMemoryStatus,
  type MigratedDatabase,
} from '../services/containerService'

dayjs.extend(customParseFormat)
import { isDumpEnabled, getActiveRestores, type ActiveRestore } from '../services/dumpService'
import NewContainerModal from '../components/NewContainerModal'
import UpgradeContainerModal from '../components/UpgradeContainerModal'
import QuickScheduleDialog from '../components/QuickScheduleDialog'
import CreateSnapshotModal from '../components/CreateSnapshotModal'
import ContainerLogsDialog from '../components/ContainerLogsDialog'
import ContainerStatsDialog from '../components/ContainerStatsDialog'
import ContainerTerminalDialog from '../components/ContainerTerminalDialog'
import PasswordConfirmDialog from '../components/PasswordConfirmDialog'
import ExpirationChip from '../components/ExpirationChip'
import EditContainerExpirationDialog from '../components/EditContainerExpirationDialog'
import OperationProgress, { REMOVE_STEPS, REMOVE_WITH_DB_STEPS } from '../components/OperationProgress'
import RemoveContainerDialog from '../components/RemoveContainerDialog'
import { useNotification } from '../components/NotificationProvider'
import { useAuth } from '../components/AuthProvider'
import { P } from '../utils/permissions'
import { useTenants } from '../hooks/useTenants'
import TenantCell from '../components/TenantCell'
import HeroBanner from '../components/HeroBanner'
import RestoreAttribution from '../components/RestoreAttribution'
import { useTranslation } from 'react-i18next'
import { formatBackendDate, formatDate, parseBackendDate } from '../utils/format'
import TruncatedText from '../components/TruncatedText'
import { useTableHeaderTheme } from '../hooks/useTableHeaderTheme'
import { useStickyHeader } from '../hooks/useStickyHeader'
import { useContainerActions } from '../hooks/useContainerActions'
import { useContainerDialogs } from '../hooks/useContainerDialogs'
import { useTerminalAuth } from '../hooks/useTerminalAuth'
import { useActionMenu } from '../hooks/useActionMenu'
import { useTablePagination } from '../hooks/useTablePagination'
import { useFavoriteContainers } from '../hooks/useFavoriteContainers'
import { useCoalescedRefresh } from '../hooks/useCoalescedRefresh'
import { favoritesFirst, favoritesOnlyKey, readFavoritesOnly, writeFavoritesOnly } from '../utils/containerFavorites'
import { loadViewState, saveViewState, type StatusFilter } from '../utils/containerViewState'
import { copyToClipboard } from '../utils/clipboard'
import { containerPortLinks, isContainerUp } from '../utils/containerPorts'
import { readQuickAction, type ContainerQuickAction } from '../utils/containerQuickAction'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Box,
  Typography,
  Button,
  TextField,
  InputAdornment,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  Paper,
  ButtonBase,
  Chip,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Tooltip,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  Divider,
  FormControlLabel,
  Checkbox,
  Switch,
  Slider,
  Alert,
  AlertTitle,
  TablePagination,
  LinearProgress,
} from '@mui/material'
import { Search, AddCircleOutline, Stop, PlayArrow, Delete, ViewColumn, Warning, MoreTime, CameraAlt, Terminal, Dns, CheckCircle, StopCircle, Schedule, SwapHoriz, AccessTime, Monitor, MoreVert, CleaningServices, FiberManualRecord, Code, Memory, Timer, SystemUpdateAlt, Lock, DeleteForever, Star, StarBorder, ContentCopy, Clear, FilterAltOff } from '@mui/icons-material'
import { isSchedulingEnabled, listSchedules } from '../services/scheduleService'
import { subscribeContainerUpdates } from '../services/sseService'
import type { ContainerSchedule } from '../types'

interface ColumnDef {
  key: string
  label: string
  defaultVisible: boolean
}

const STORAGE_KEY = 'containerColumnsVisibility'

/** Hover behaviour of the per-row star and copy buttons, declared once for the whole table body. */
const ROW_CONTROLS_SX = {
  // an empty star stays faint until the row is hovered or the button focused
  '& .favorite-toggle': { opacity: 0.3, transition: 'opacity 120ms' },
  '& .favorite-toggle.is-favorite, & tr:hover .favorite-toggle, & .favorite-toggle:focus-visible': { opacity: 1 },
  // copy buttons appear with the pointer; where there is no hover they stay faintly visible
  '& .row-copy': { opacity: 0, transition: 'opacity 120ms', '@media (hover: none)': { opacity: 0.5 } },
  '& tr:hover .row-copy, & .row-copy:focus-visible': { opacity: 1 },
}

const OVERVIEW_COUNT_SX = { fontWeight: 700, lineHeight: 1.2, fontFamily: "'JetBrains Mono', monospace" }
const OVERVIEW_LABEL_SX = { color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em', fontSize: '0.65rem', fontWeight: 600 }

/**
 * The secondary chips under a countdown (database deletion warnings). Smaller
 * and lighter than the countdown itself on purpose: the expiry time is what the
 * column is for, and a filled chip below it out-shouted the very thing it
 * qualifies. The full sentence lives in each chip's tooltip.
 */
/**
 * The "drops the database too" marker. Neutral, with only its icon tinted: the
 * countdown beside it already carries the urgency, and a permanently red badge
 * on half the rows is an alarm nobody hears any more. When time runs short the
 * countdown turns red and this reads as part of that warning.
 */
const DB_MARKER_SX = {
  height: 22,
  fontSize: '0.7rem',
  color: 'text.secondary',
  borderColor: 'divider',
  '& .MuiChip-label': { px: 0.75 },
  '& .MuiChip-icon': { fontSize: 14, ml: '6px', color: 'error.main' },
  '& .MuiChip-deleteIcon': { fontSize: 15, mr: '4px' },
}

const DENSE_CHIP_SX = {
  // 22 rather than smaller: the delete icon is the only way to cancel a pending
  // database deletion, so it stays a real click target
  height: 22,
  fontSize: '0.7rem',
  '& .MuiChip-label': { px: 0.75 },
  '& .MuiChip-icon': { fontSize: 14, ml: '6px' },
  '& .MuiChip-deleteIcon': { fontSize: 15, mr: '4px' },
}

import { DAY_MARKS } from '../utils/constants'
import { fileAttachmentProps } from '../utils/terminalAttachments'
import { pageContainerSx } from '../utils/pageLayout'

/** A copy icon that only shows while its row is hovered (see the row's `.row-copy` rules). */
function CopyButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip title={label}>
      <IconButton className="row-copy" size="small" aria-label={label} onClick={onClick} sx={{ p: 0.25 }}>
        <ContentCopy sx={{ fontSize: 14 }} />
      </IconButton>
    </Tooltip>
  )
}

function loadVisibility(columns: ColumnDef[]): Record<string, boolean> {
  const defaults = Object.fromEntries(columns.map((c) => [c.key, c.defaultVisible]))
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored) as Record<string, boolean>
      // Merge: use stored value for known columns, defaults for new ones, ignore removed ones
      return Object.fromEntries(columns.map((c) => [c.key, c.key in parsed ? parsed[c.key] : c.defaultVisible]))
    }
  } catch { /* ignore */ }
  return defaults
}

export default function ContainersPage() {
  const { notify, confirm } = useNotification()
  const { rbacEnabled, hasPermission, currentUser } = useAuth()
  const { favorites, isFavorite, toggleFavorite } = useFavoriteContainers(currentUser?.username)
  const favoriteRank = useMemo(() => new Map([...favorites].map((name, index) => [name, index])), [favorites])
  const tenants = useTenants()
  const canOperate = hasPermission(P.CONTAINERS_OPERATE)
  const canRun = hasPermission(P.CONTAINERS_RUN)
  const canTerminal = hasPermission(P.TERMINAL_ACCESS)
  const canViewLogs = hasPermission(P.LOGS_VIEW)
  const canManageSchedules = hasPermission(P.SCHEDULES_MANAGE)
  const canViewSchedules = hasPermission(P.SCHEDULES_VIEW)
  const canDbOperate = hasPermission(P.DATABASE_OPERATE)
  const canDbView = hasPermission(P.DATABASE_VIEW)
  const { t } = useTranslation()
  const { theadBg, theadColor, theadSortSx, theadCheckboxSx } = useTableHeaderTheme()
  const tableRef = useRef<HTMLDivElement>(null)
  useStickyHeader(tableRef)

  const [containers, setContainers] = useState<DockerContainer[]>([])
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [featuresLoaded, setFeaturesLoaded] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const [hasRepos, setHasRepos] = useState(false)
  const [dbListingEnabled, setDbListingEnabled] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [columnMenuAnchor, setColumnMenuAnchor] = useState<null | HTMLElement>(null)
  const [savedView] = useState(loadViewState)
  const [sortKey, setSortKey] = useState<string>(savedView.sortKey)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(savedView.sortDir)
  const searchRef = useRef<HTMLInputElement>(null)
  const [activeRestores, setActiveRestores] = useState<ActiveRestore[]>([])
  const [dumpEnabled, setDumpEnabled] = useState(false)
  const [migratedDatabases, setMigratedDatabases] = useState<MigratedDatabase[]>([])
  const [migrationFeatureEnabled, setMigrationFeatureEnabled] = useState(false)
  const [terminalFeatureEnabled, setTerminalFeatureEnabled] = useState(false)
  const [terminalPasswordRequired, setTerminalPasswordRequired] = useState(true)
  const [terminalUploadEnabled, setTerminalUploadEnabled] = useState(false)
  const [terminalUploadMaxSizeMb, setTerminalUploadMaxSizeMb] = useState(100)
  const [terminalUploadDefaultPath, setTerminalUploadDefaultPath] = useState('/tmp')
  const [terminalImageUploadEnabled, setTerminalImageUploadEnabled] = useState(false)
  const [terminalAttachmentsPath, setTerminalAttachmentsPath] = useState('/tmp')
  const [terminalImagePathTemplate, setTerminalImagePathTemplate] = useState('{path}')
  const [terminalImageMaxSizeMb, setTerminalImageMaxSizeMb] = useState(10)
  const [terminalFileAttachment, setTerminalFileAttachment] = useState(() => fileAttachmentProps(null))

  const [schedulingPwRequired, setSchedulingPwRequired] = useState(true)
  const [schedulingFeatureEnabled, setSchedulingFeatureEnabled] = useState(false)
  const [containerSchedules, setContainerSchedules] = useState<Map<string, ContainerSchedule[]>>(new Map())
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(savedView.statusFilter)
  // remembered per user; re-read if the user behind the page changes
  const username = currentUser?.username
  // The value is held together with the user it was read for, and read again during
  // render when that user changes, so no frame shows somebody else's choice.
  const [favoritesOnly, setFavoritesOnly] = useState(() => ({ username, enabled: readFavoritesOnly(username) }))
  if (favoritesOnly.username !== username) setFavoritesOnly({ username, enabled: readFavoritesOnly(username) })
  const showFavoritesOnly = favoritesOnly.enabled
  const setShowFavoritesOnly = useCallback((enabled: boolean) => {
    setFavoritesOnly({ username, enabled })
    // with RBAC but no user yet (a session that just expired) there is nobody to remember it for
    if (!rbacEnabled || username) writeFavoritesOnly(username, enabled)
  }, [username, rbacEnabled])
  // another tab changed it
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === favoritesOnlyKey(username)) setFavoritesOnly({ username, enabled: readFavoritesOnly(username) })
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [username])
  const [memoryGuardEnabled, setMemoryGuardEnabled] = useState(false)
  const [memoryStatus, setMemoryStatus] = useState<HostMemoryStatus | null>(null)
  const [dbDeletionEnabled, setDbDeletionEnabled] = useState(false)
  const [opsPwRequired, setOpsPwRequired] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [remoteLockIds, setRemoteLockIds] = useState<Set<string>>(new Set())
  const [removeDialogTarget, setRemoveDialogTarget] = useState<DockerContainer | null>(null)
  const [removingWithDb, setRemovingWithDb] = useState(false)

  // Extracted hooks
  // Also runs whenever anybody changes a container, so it refreshes in place: no
  // spinner after the first load, and the selection survives except for rows that
  // are gone.
  // Responses can come back out of order, so only the newest request is applied.
  const loadSeq = useRef(0)
  const refreshMemoryRef = useRef<() => void>(() => {})
  const loadContainers = useCallback(() => {
    const seq = ++loadSeq.current
    return getContainers()
      .then((data) => {
        if (seq !== loadSeq.current) return
        setLoadError(false)
        // memory use moves even when the list itself comes back identical
        refreshMemoryRef.current()
        // an identical payload keeps the old array, so nothing downstream re-runs
        setContainers((prev) => JSON.stringify(prev) === JSON.stringify(data) ? prev : data)
        const present = new Set(data.map((c) => c.containerId))
        setSelected((prev) => {
          const kept = [...prev].filter((id) => present.has(id))
          return kept.length === prev.size ? prev : new Set(kept)
        })
      })
      // without this an unreachable backend would look like an empty host
      .catch(() => { if (seq === loadSeq.current) setLoadError(true) })
      .finally(() => setLoading(false))
  }, [])

  // One bulk action elsewhere sends an update per container; they collapse into one fetch.
  const { schedule: scheduleRefresh } = useCoalescedRefresh(loadContainers)

  const refreshMemoryStatus = useCallback(() => {
    if (!memoryGuardEnabled) return
    getMemoryStatus()
      .then((status) => setMemoryStatus((prev) => JSON.stringify(prev) === JSON.stringify(status) ? prev : status))
      .catch(() => {})
  }, [memoryGuardEnabled])
  useEffect(() => { refreshMemoryRef.current = refreshMemoryStatus }, [refreshMemoryStatus])

  const actions = useContainerActions({ notify, confirm, t, loadContainers })

  // a finished bulk action has dealt with the checked rows, so it releases them
  const bulkRunning = !!actions.bulkProgress
  const wasBulkRunning = useRef(false)
  useEffect(() => {
    if (wasBulkRunning.current && !bulkRunning) setSelected(new Set())
    wasBulkRunning.current = bulkRunning
  }, [bulkRunning])
  const dialogs = useContainerDialogs()
  // Every runtime-editable flag on this page, applied on mount, whenever a terminal opens,
  // and when the tab regains focus, so an admin's change in the Settings tab is not stale here.
  const applyFeatures = useCallback((f: FeatureFlags) => {
    setFeaturesLoaded(true)
    setTerminalFeatureEnabled(f.terminal)
    setTerminalPasswordRequired(f.terminalPasswordRequired)
    setSchedulingPwRequired(f.schedulingPasswordRequired)
    setMemoryGuardEnabled(f.memoryGuard)
    setTerminalUploadEnabled(f.terminalUpload)
    setTerminalUploadMaxSizeMb(f.terminalUploadMaxSizeMb)
    setTerminalUploadDefaultPath(f.terminalUploadDefaultPath)
    setTerminalImageUploadEnabled(f.terminalImageUpload)
    setTerminalAttachmentsPath(f.terminalAttachmentsPath)
    setTerminalImagePathTemplate(f.terminalImagePathTemplate)
    setTerminalImageMaxSizeMb(f.terminalImageMaxSizeMb)
    setTerminalFileAttachment(fileAttachmentProps(f))
    setDbDeletionEnabled(f.deletionOnExpiration)
    setOpsPwRequired(f.operationsPasswordRequired)
  }, [])

  const terminal = useTerminalAuth({ notify, t })

  useEffect(() => {
    if (!terminal.ticket) return
    getFeatures().then(applyFeatures).catch(() => {})
  }, [terminal.ticket, applyFeatures])

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') getFeatures().then(applyFeatures).catch(() => {})
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [applyFeatures])
  const actionMenu = useActionMenu<DockerContainer>()

  // The menu holds a snapshot of its row: close it when somebody starts operating
  // on that container or it disappears, so a stale menu cannot send a conflicting action.
  const menuTargetId = actionMenu.target?.containerId
  const closeActionMenu = actionMenu.close
  useEffect(() => {
    if (!menuTargetId) return
    const gone = !containers.some((c) => c.containerId === menuTargetId)
    if (gone || remoteLockIds.has(menuTargetId) || actions.bulkOperatingIds.has(menuTargetId)) closeActionMenu()
  }, [menuTargetId, containers, remoteLockIds, actions.bulkOperatingIds, closeActionMenu])

  // A terminal or logs request handed over by the navbar's favorites panel. It is
  // taken out of the history entry the moment it arrives: left there, pressing Back
  // to this page later would open a terminal nobody asked for.
  const arrivingAction = readQuickAction(location.state)
  const [quickAction, setQuickAction] = useState<ContainerQuickAction | null>(null)
  useEffect(() => {
    if (!arrivingAction) return
    setQuickAction(arrivingAction)
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivingAction?.type, arrivingAction?.name])

  // Carried out once the list and the feature flags are here. Permissions are checked again.
  useEffect(() => {
    if (!quickAction || loading || !featuresLoaded) return
    setQuickAction(null)
    // the alert above the table already says the list could not be loaded
    if (loadError) return
    const { type, name } = quickAction
    const c = containers.find((x) => x.names === name)
    if (!c) {
      notify(t('containers.favorites.unavailable', { name }), 'warning')
    } else if (type === 'logs') {
      if (canViewLogs) dialogs.openLogs(c)
    } else if (
      terminalFeatureEnabled && canTerminal && isContainerUp(c.status)
      // the table offers no terminal on a container in the middle of an operation
      && !remoteLockIds.has(c.containerId) && !actions.bulkOperatingIds.has(c.containerId)
    ) {
      terminal.requestTerminal(c.containerId, c.names, terminalPasswordRequired)
    } else {
      notify(t('containers.favorites.terminalUnavailable', { name }), 'warning')
    }
    // only the arrival of a request (or of the data it waits for) should run this
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction, loading, featuresLoaded])

  useEffect(() => {
    saveViewState({ sortKey, sortDir, statusFilter })
  }, [sortKey, sortDir, statusFilter])

  // "/" jumps to the search box, unless the person is typing somewhere or a dialog or menu is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target?.isContentEditable) return
      if (target?.closest?.('input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"]')) return
      if (document.querySelector('.MuiModal-root:not(.MuiModal-hidden)')) return
      e.preventDefault()
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const copyValue = useCallback((value: string) => {
    copyToClipboard(value)
      .then((copied) => copied
        ? notify(t('containers.copy.done', { value }))
        : notify(t('containers.copy.failed'), 'error'))
      .catch(() => notify(t('containers.copy.failed'), 'error'))
  }, [notify, t])

  function clearFilters() {
    setFilter('')
    setStatusFilter('all')
    setShowFavoritesOnly(false)
  }

  // A click on a row checks it. The cells that hold controls are left out whole
  // (data-no-row-select): a disabled button lets its click fall through to the
  // cell, and that must not select the row.
  function handleRowClick(e: React.MouseEvent<HTMLElement>, id: string) {
    // tooltips and menus render outside the row but their clicks still bubble here through React
    if (!e.currentTarget.contains(e.target as Node)) return
    if ((e.target as HTMLElement).closest('[data-no-row-select], button, a, input, [role="button"], .MuiChip-root')) return
    // a double-click is for selecting a word: its second click undoes the first
    if (e.detail === 2) { toggleSelect(id); return }
    if (e.detail > 2) return
    if (window.getSelection()?.toString()) return
    toggleSelect(id)
  }

  const isUp = isContainerUp
  const machineIp = window.location.hostname

  const toggleSelect = useCallback((id: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }, [])

  const BASE_COLUMNS: ColumnDef[] = useMemo(() => [
    { key: 'names', label: t('containers.columns.name'), defaultVisible: true },
    { key: 'status', label: t('containers.columns.status'), defaultVisible: true },
    { key: 'image', label: t('containers.columns.image'), defaultVisible: true },
    { key: 'tag', label: t('containers.columns.tag'), defaultVisible: true },
    { key: 'ports', label: t('containers.columns.ports'), defaultVisible: true },
    { key: 'ipAddress', label: t('containers.columns.ipAddress'), defaultVisible: false },
    { key: 'database', label: t('containers.columns.database'), defaultVisible: true },
    { key: 'expires', label: t('containers.columns.expires'), defaultVisible: true },
    { key: 'created', label: t('containers.columns.created'), defaultVisible: true },
    { key: 'createdBy', label: t('containers.columns.createdBy'), defaultVisible: true },
    { key: 'tenantId', label: t('tenants.tenant'), defaultVisible: true },
    { key: 'containerId', label: t('containers.columns.containerId'), defaultVisible: false },
    { key: 'command', label: t('containers.columns.command'), defaultVisible: false },
    { key: 'actions', label: t('containers.columns.actions'), defaultVisible: true },
  ], [t])

  const canViewAudit = hasPermission(P.AUDIT_VIEW)
  const columns = useMemo(() =>
    BASE_COLUMNS
      .filter((c) => dbListingEnabled || c.key !== 'database')
      // creator visibility is its own permission (AUDIT_VIEW); backend omits the field without it
      .filter((c) => canViewAudit || c.key !== 'createdBy')
      .filter((c) => rbacEnabled || c.key !== 'tenantId'),
  [dbListingEnabled, canViewAudit, rbacEnabled, BASE_COLUMNS])

  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() => loadVisibility(BASE_COLUMNS))
  const visibleColumns = columns.filter((c) => columnVisibility[c.key])
  const vis = new Set(visibleColumns.map((c) => c.key))
  // a remembered sort on a column that is now hidden would reorder rows with no arrow to explain it
  const activeSortKey = vis.has(sortKey) ? sortKey : ''
  const colSpan = visibleColumns.length + 2 // +2 for the checkbox and favorite columns

  function toggleColumn(key: string) {
    setColumnVisibility((prev) => {
      const updated = { ...prev, [key]: !prev[key] }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return updated
    })
  }

  function loadContainerSchedules() {
    // the schedules list requires SCHEDULES_VIEW; without it the schedule chips just stay hidden
    if (!canViewSchedules) return
    listSchedules().then((all) => {
      const map = new Map<string, ContainerSchedule[]>()
      for (const s of all) {
        if (s.containerId && s.enabled) {
          const list = map.get(s.containerId) || []
          list.push(s)
          map.set(s.containerId, list)
        }
      }
      setContainerSchedules(map)
    }).catch(() => setContainerSchedules(new Map()))
  }

  useEffect(() => {
    loadContainers()
    getAllowedRepositories().then((repos) => setHasRepos(repos.length > 0)).catch(() => {})
    isDatabaseListingEnabled().then(setDbListingEnabled).catch(() => {})
    isDumpEnabled().then(setDumpEnabled).catch(() => {})
    getMigratedDatabases().then(setMigratedDatabases).catch(() => setMigratedDatabases([]))
    checkMigrationEnabled().then(setMigrationFeatureEnabled).catch(() => setMigrationFeatureEnabled(false))
    getFeatures().then(applyFeatures).catch(() => { setTerminalFeatureEnabled(false); setFeaturesLoaded(true) })
    isSchedulingEnabled().then((enabled) => {
      setSchedulingFeatureEnabled(enabled)
      if (enabled) loadContainerSchedules()
    }).catch(() => setSchedulingFeatureEnabled(false))
  }, [loadContainers])

  useEffect(() => subscribeContainerUpdates(
    scheduleRefresh,
    (ids) => setRemoteLockIds(prev => new Set([...prev, ...ids])),
    (ids) => setRemoteLockIds(prev => {
      const next = new Set(prev)
      ids.forEach(id => next.delete(id))
      return next
    }),
  ), [scheduleRefresh])

  useEffect(() => { refreshMemoryStatus() }, [refreshMemoryStatus])

  useEffect(() => {
    // the active-restores endpoint requires DATABASE_VIEW; skip polling (and 403 noise) without it
    if (!canDbView) return
    // same answer, same array: this poll must not re-render the table every three seconds
    const apply = (next: ActiveRestore[]) => setActiveRestores((prev) => JSON.stringify(prev) === JSON.stringify(next) ? prev : next)
    const check = () => getActiveRestores().then(apply).catch(() => apply([]))
    check()
    const interval = setInterval(check, 3000)
    return () => clearInterval(interval)
  }, [canDbView])

  useEffect(() => {
    const now = Date.now()
    const expirations = containers
      .filter((c) => c.expiresAt)
      .map((c) => new Date(c.expiresAt!).getTime())
    if (expirations.length === 0) return

    const nearest = Math.min(...expirations)
    const fireAt = nearest > now ? nearest + 6000 : now + 6000
    const delay = fireAt - now

    // Through loadContainers, so this fetch obeys the same ordering as every other.
    // An unchanged list does not re-run this effect, hence the interval: it keeps
    // asking until the expired container is actually gone.
    let poll: ReturnType<typeof setInterval> | undefined
    const timer = setTimeout(() => {
      loadContainers()
      poll = setInterval(loadContainers, 6000)
    }, delay)
    return () => { clearTimeout(timer); clearInterval(poll) }
  }, [containers, loadContainers])

  const cleanupCandidates = useMemo(
    () => containers.filter(c => !isUp(c.status) && getContainerIdleDays(c) >= dialogs.cleanup.minDays),
    [containers, dialogs.cleanup.minDays]
  )

  function handleSort(key: string) {
    if (key === 'actions') return
    // ascending, descending, then no sort at all: without the third step there was no
    // way back to the natural order, in which the favorites follow the user's own
    if (activeSortKey === key && sortDir === 'desc') {
      setSortKey('')
      setSortDir('asc')
      return
    }
    setSortDir(activeSortKey === key && sortDir === 'asc' ? 'desc' : 'asc')
    setSortKey(key)
  }

  function getContainerValue(c: DockerContainer, key: string): string {
    switch (key) {
      case 'containerId': return c.containerId
      case 'image': return c.image
      case 'tag': return c.image.split(':')[1] ?? ''
      case 'command': return c.command
      // dd/MM/yyyy sorts by day-of-month lexicographically; rearrange to a
      // sortable yyyyMMdd form (invalid/legacy values sort first, unchanged)
      case 'created': {
        const d = parseBackendDate(c.created)
        return d.isValid() ? d.format('YYYYMMDDHHmmss') : ''
      }
      case 'status': return c.status
      case 'ports': return c.ports
      case 'ipAddress': return c.ipAddress ?? ''
      case 'names': return c.names
      case 'database': return c.databaseName ?? ''
      case 'expires': return c.expiresAt ?? ''
      // the column displays the resolved tenant name, so sort by it too
      case 'tenantId': return c.tenantId ? (tenants.get(c.tenantId)?.name ?? c.tenantId) : ''
      case 'createdBy': return c.createdBy ?? ''
      default: return ''
    }
  }

  function matchesStatus(c: DockerContainer, status: StatusFilter): boolean {
    switch (status) {
      case 'running': return isUp(c.status)
      case 'stopped': return !isUp(c.status)
      case 'expiring': return !!c.expiresAt
      default: return true
    }
  }

  function getContainerIdleDays(c: DockerContainer): number {
    // Parse idle time from Docker status string, e.g. "Exited (0) 3 days ago"
    const match = c.status.match(/Exited\s*\(\d+\)\s+(.+)\s+ago/)
    if (match) {
      const elapsed = match[1].toLowerCase()
      const num = parseInt(elapsed, 10) || 0
      if (elapsed.includes('second') || elapsed.includes('minute') || elapsed.includes('hour')) return 0
      if (elapsed.includes('day')) return num
      if (elapsed.includes('week')) return num * 7
      if (elapsed.includes('month')) return num * 30
      if (elapsed.includes('year')) return num * 365
    }
    // Fallback: use creation date
    const created = parseBackendDate(c.created)
    if (!created.isValid()) return 0
    return dayjs().diff(created, 'day')
  }

  const filteredByStatus = useMemo(
    () => containers.filter(c => matchesStatus(c, statusFilter) && (!showFavoritesOnly || isFavorite(c.names))),
    [containers, statusFilter, showFavoritesOnly, isFavorite]
  )

  const filtered = useMemo(() => {
    const lc = filter.toLowerCase()
    const result = filteredByStatus.filter((c) =>
      Object.values(c).some((v) => String(v ?? '').toLowerCase().includes(lc))
        || (c.tenantId ? (tenants.get(c.tenantId)?.name ?? '').toLowerCase().includes(lc) : false)
    )
    const sorted = !activeSortKey ? result : [...result].sort((a, b) => {
      const va = getContainerValue(a, activeSortKey).toLowerCase()
      const vb = getContainerValue(b, activeSortKey).toLowerCase()
      const cmp = va.localeCompare(vb)
      return sortDir === 'asc' ? cmp : -cmp
    })
    // favorites stay on top whatever the sort, and the chosen order applies inside each group
    // ...and with no column sort, the favorites come in the order the user gave them
    const rank = activeSortKey ? undefined : (c: DockerContainer) => favoriteRank.get(c.names) ?? 0
    return favoritesFirst(sorted, (c) => isFavorite(c.names), rank)
  }, [filteredByStatus, filter, activeSortKey, sortDir, tenants, isFavorite, favoriteRank])

  // Rows somebody is operating on (here or in another session) cannot be acted
  // on: they stay out of the bulk selection until the operation ends.
  const selectable = useMemo(
    () => filtered.filter(c => !actions.bulkOperatingIds.has(c.containerId) && !remoteLockIds.has(c.containerId)),
    [filtered, actions.bulkOperatingIds, remoteLockIds],
  )

  const toggleSelectAll = useCallback(() => {
    setSelected(prev =>
      selectable.length > 0 && selectable.every(c => prev.has(c.containerId)) ? new Set() : new Set(selectable.map(c => c.containerId))
    )
  }, [selectable])

  const selectedContainers = useMemo(
    () => selectable.filter(c => selected.has(c.containerId)),
    [selectable, selected],
  )

  const pagination = useTablePagination(filtered, { storageKey: 'containers' })

  const dbsScheduledForDeletion = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of containers) {
      if (c.databaseName && c.deleteDatabaseOnExpiration) {
        map.set(c.databaseName, c.names)
      }
    }
    return map
  }, [containers])

  const runningCount = useMemo(() => containers.filter(c => isUp(c.status)).length, [containers])
  const stoppedCount = useMemo(() => containers.filter(c => !isUp(c.status)).length, [containers])
  const expiringCount = useMemo(() => containers.filter(c => c.expiresAt).length, [containers])
  const overviewTiles: { key: StatusFilter; count: number; label: string; icon: React.ReactNode }[] = [
    { key: 'all', count: containers.length, label: t('containers.overview.total'), icon: <Dns color="primary" sx={{ fontSize: 32 }} /> },
    { key: 'running', count: runningCount, label: t('containers.overview.running'), icon: <CheckCircle color="success" sx={{ fontSize: 32 }} /> },
    { key: 'stopped', count: stoppedCount, label: t('containers.overview.stopped'), icon: <StopCircle color={stoppedCount > 0 ? 'error' : 'disabled'} sx={{ fontSize: 32 }} /> },
    { key: 'expiring', count: expiringCount, label: t('containers.overview.expiring'), icon: <Schedule color={expiringCount > 0 ? 'warning' : 'disabled'} sx={{ fontSize: 32 }} /> },
  ]
  const favoriteCount = useMemo(() => containers.filter(c => isFavorite(c.names)).length, [containers, isFavorite])

  // "Favorites only" with no favorite left would open the page on an empty table on
  // every visit, so the switch turns itself off once a loaded list shows there is none.
  useEffect(() => {
    if (showFavoritesOnly && !loading && !loadError && favoriteCount === 0) setShowFavoritesOnly(false)
  }, [showFavoritesOnly, loading, loadError, favoriteCount, setShowFavoritesOnly])

  return (
    <>
      <HeroBanner linkTo="/images" linkLabel={t('hero.exploreImages')} />

      <Box sx={{ ...pageContainerSx, mt: { xs: 3, md: 5 }, mb: 4 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 3 }}>
          <Typography variant="h4" fontWeight="bold">{t('containers.title')}</Typography>
          {hasRepos && canRun && (
            <Button
              variant="contained"
              color="success"
              startIcon={<AddCircleOutline />}
              onClick={() => setModalOpen(true)}
            >
              {t('containers.newContainer')}
            </Button>
          )}
        </Box>

        {!loading && containers.length > 0 && (
          <Paper elevation={2} sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', justifyContent: 'space-around', alignItems: 'center' }}>
              {overviewTiles.map((tile) => {
                const active = statusFilter === tile.key
                return (
                  <ButtonBase
                    key={tile.key}
                    aria-pressed={active}
                    // an empty group cannot be picked, but an active one can always be released
                    disabled={tile.count === 0 && !active}
                    onClick={() => setStatusFilter(active ? 'all' : tile.key)}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1.5,
                      px: 1.5,
                      py: 0.75,
                      borderRadius: 1.5,
                      textAlign: 'left',
                      border: '1px solid',
                      borderColor: active ? 'primary.main' : 'transparent',
                      bgcolor: active ? 'action.selected' : 'transparent',
                      transition: 'background-color 120ms, border-color 120ms',
                      '&:hover': { bgcolor: active ? 'action.selected' : 'action.hover' },
                      '&.Mui-focusVisible': { borderColor: 'primary.main' },
                    }}
                  >
                    {tile.icon}
                    <Box>
                      <Typography variant="h5" sx={OVERVIEW_COUNT_SX}>{tile.count}</Typography>
                      <Typography sx={OVERVIEW_LABEL_SX}>{tile.label}</Typography>
                    </Box>
                  </ButtonBase>
                )
              })}
              {memoryGuardEnabled && memoryStatus?.supported && (
                <Tooltip title={t('containers.overview.memoryTooltip', { available: memoryStatus.availableMb, threshold: memoryStatus.thresholdMb })} arrow>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, cursor: 'default' }}>
                    <Memory color={!memoryStatus.available ? 'error' : memoryStatus.availableMb < memoryStatus.thresholdMb * 2 ? 'warning' : 'success'} sx={{ fontSize: 32 }} />
                    <Box>
                      <Typography variant="h5" sx={{ ...OVERVIEW_COUNT_SX, fontSize: '1.1rem' }}>
                        {(memoryStatus.usedMb / 1024).toFixed(1)} / {(memoryStatus.totalMb / 1024).toFixed(1)} GB
                      </Typography>
                      <Typography sx={OVERVIEW_LABEL_SX}>{t('containers.overview.memory')}</Typography>
                    </Box>
                  </Box>
                </Tooltip>
              )}
            </Box>
          </Paper>
        )}

        {activeRestores.length > 0 && (
          <Alert severity="info" variant="outlined" sx={{ mb: 3 }}>
            <AlertTitle>{t('containers.restoreInProgress')}</AlertTitle>
            {activeRestores.map((r, i) => (
              <Box key={i} sx={{ mb: 0.5 }}>
                <Typography variant="body2">
                  <span dangerouslySetInnerHTML={{ __html: t('containers.restoringInto', { filename: r.dumpFilename, database: r.targetDatabase, repository: r.repository }) }} />
                </Typography>
                <RestoreAttribution restore={r} tenants={tenants} />
              </Box>
            ))}
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 2, mb: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <TextField
            placeholder={t('containers.searchPlaceholder')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            size="small"
            variant="outlined"
            sx={{ flex: 1, minWidth: 200 }}
            inputRef={searchRef}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              setFilter('')
              searchRef.current?.blur()
            }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <Search color="action" />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    {filter ? (
                      <Tooltip title={t('containers.empty.clearSearch')}>
                        <IconButton size="small" edge="end" onClick={() => { setFilter(''); searchRef.current?.focus() }}>
                          <Clear fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    ) : (
                      <Tooltip title={t('containers.searchShortcut')}>
                        <Box
                          component="kbd"
                          sx={{
                            px: 0.75,
                            border: '1px solid',
                            borderColor: 'divider',
                            borderRadius: 0.75,
                            color: 'text.secondary',
                            fontFamily: "'JetBrains Mono', monospace",
                            fontSize: '0.7rem',
                            lineHeight: 1.6,
                          }}
                        >
                          /
                        </Box>
                      </Tooltip>
                    )}
                  </InputAdornment>
                ),
              },
            }}
          />
          {(favoriteCount > 0 || showFavoritesOnly) && (
            <FormControlLabel
              control={
                <Switch
                  checked={showFavoritesOnly}
                  onChange={(e) => setShowFavoritesOnly(e.target.checked)}
                  size="small"
                />
              }
              label={
                <Typography variant="body2">
                  {t('containers.favorites.showOnly')} ({favoriteCount})
                </Typography>
              }
            />
          )}
          {(selectedContainers.length > 0 || bulkRunning) && (
            <>
              {canOperate && (
                <Button
                  variant="contained"
                  color="success"
                  startIcon={<PlayArrow />}
                  onClick={() => actions.handleBulkStart(selectedContainers)}
                  disabled={!!actions.bulkProgress || selectedContainers.every(c => isUp(c.status))}
                  size="small"
                >
                  {t('containers.start')} ({selectedContainers.filter(c => !isUp(c.status)).length})
                </Button>
              )}
              {canOperate && (
                <Button
                  variant="contained"
                  color="warning"
                  startIcon={<Stop />}
                  onClick={() => actions.handleBulkStop(selectedContainers)}
                  disabled={!!actions.bulkProgress || selectedContainers.every(c => !isUp(c.status))}
                  size="small"
                >
                  {t('containers.stop')} ({selectedContainers.filter(c => isUp(c.status)).length})
                </Button>
              )}
              {canRun && (
                <Button
                  variant="contained"
                  color="error"
                  startIcon={<Delete />}
                  onClick={() => actions.handleBulkRemove(selectedContainers)}
                  disabled={!!actions.bulkProgress}
                  size="small"
                >
                  {t('common.delete')} ({selectedContainers.length})
                </Button>
              )}
            </>
          )}
          {canRun && (
            <Tooltip title={t('containers.cleanup.description')}>
              <span>
                <Button
                  variant="contained"
                  color="warning"
                  startIcon={<CleaningServices />}
                  onClick={dialogs.openCleanup}
                  disabled={stoppedCount === 0}
                  size="small"
                >
                  {t('containers.cleanup.button')}
                </Button>
              </span>
            </Tooltip>
          )}
          <Tooltip title={t('containers.toggleColumns')}>
            <IconButton onClick={(e) => setColumnMenuAnchor(e.currentTarget)} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
              <ViewColumn />
            </IconButton>
          </Tooltip>
          <Menu
            anchorEl={columnMenuAnchor}
            open={Boolean(columnMenuAnchor)}
            onClose={() => setColumnMenuAnchor(null)}
          >
            <Box sx={{ px: 2, py: 1 }}>
              {columns.map((col) => (
                <FormControlLabel
                  key={col.key}
                  control={
                    <Checkbox
                      checked={columnVisibility[col.key] ?? col.defaultVisible}
                      onChange={() => toggleColumn(col.key)}
                      size="small"
                    />
                  }
                  label={col.label}
                  sx={{ display: 'block' }}
                />
              ))}
            </Box>
          </Menu>
        </Box>

        {actions.bulkProgress && (
          <Box sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              {actions.bulkProgress.action} {actions.bulkProgress.current}/{actions.bulkProgress.total}...
            </Typography>
            <LinearProgress
              variant="determinate"
              value={(actions.bulkProgress.current / actions.bulkProgress.total) * 100}
            />
          </Box>
        )}

        {loadError && (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            action={
              <Button
                color="inherit"
                size="small"
                disabled={retrying}
                startIcon={retrying ? <CircularProgress size={14} color="inherit" /> : undefined}
                onClick={() => {
                  setRetrying(true)
                  loadContainers().finally(() => setRetrying(false))
                }}
              >
                {t('containers.loadFailedRetry')}
              </Button>
            }
          >
            {t('containers.loadFailed')}
          </Alert>
        )}

        <Paper elevation={0} sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
          <TableContainer ref={tableRef}>
            <Table stickyHeader aria-label="Containers" size="small">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" sx={{ bgcolor: theadBg }}>
                  <Checkbox
                    size="small"
                    checked={selectable.length > 0 && selectedContainers.length === selectable.length}
                    indeterminate={selectedContainers.length > 0 && selectedContainers.length < selectable.length}
                    onChange={toggleSelectAll}
                    sx={theadCheckboxSx}
                  />
                </TableCell>
                <TableCell padding="none" sx={{ bgcolor: theadBg, width: 32 }} />
                {visibleColumns.map((col) => (
                  <TableCell key={col.key} sx={{ bgcolor: theadBg, color: theadColor, fontWeight: 600 }}>
                    {col.key !== 'actions' ? (
                      <TableSortLabel
                        active={activeSortKey === col.key}
                        direction={activeSortKey === col.key ? sortDir : 'asc'}
                        onClick={() => handleSort(col.key)}
                        sx={theadSortSx}
                      >
                        {col.label}
                      </TableSortLabel>
                    ) : col.label}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody sx={ROW_CONTROLS_SX}>
              {loading && (
                <TableRow>
                  <TableCell colSpan={colSpan} align="center" sx={{ py: 4 }}>
                    <CircularProgress size={28} />
                  </TableCell>
                </TableRow>
              )}
              {!loading && !loadError && containers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan} align="center" sx={{ py: 6 }}>
                    <Dns sx={{ fontSize: 44, color: 'text.disabled', mb: 1 }} />
                    <Typography variant="h6" sx={{ fontWeight: 600 }}>{t('containers.empty.title')}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: hasRepos && canRun ? 2 : 0 }}>
                      {t('containers.empty.description')}
                    </Typography>
                    {hasRepos && canRun && (
                      <Button variant="contained" color="success" startIcon={<AddCircleOutline />} onClick={() => setModalOpen(true)}>
                        {t('containers.newContainer')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              )}
              {!loading && containers.length > 0 && filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan} align="center" sx={{ py: 5 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                      {t('containers.empty.noMatch')}
                    </Typography>
                    <Button size="small" variant="outlined" color="inherit" startIcon={<FilterAltOff />} onClick={clearFilters}>
                      {t('containers.empty.clearFilters')}
                    </Button>
                  </TableCell>
                </TableRow>
              )}
              {pagination.paginatedData.map((c, index, rows) => {
                const isBulkOperating = actions.bulkOperatingIds.has(c.containerId) || remoteLockIds.has(c.containerId)
                const favorite = isFavorite(c.names)
                const portLinks = containerPortLinks(c, machineIp)
                // a heavier rule under the last favorite, so the pinned block reads as a group
                const endsFavorites = favorite && index < rows.length - 1 && !isFavorite(rows[index + 1].names)
                return (
                <TableRow
                  key={c.containerId}
                  hover={!isBulkOperating}
                  selected={!isBulkOperating && selected.has(c.containerId)}
                  sx={{
                    ...(isBulkOperating ? { opacity: 0.5 } : { cursor: 'pointer' }),
                    ...(endsFavorites && { '& > td': { borderBottomWidth: 2 } }),
                  }}
                  onClick={isBulkOperating ? undefined : (e) => handleRowClick(e, c.containerId)}
                  onContextMenu={isBulkOperating ? undefined : (e) => {
                    e.preventDefault()
                    actionMenu.openByPosition({ top: e.clientY, left: e.clientX }, c)
                  }}
                >
                  <TableCell padding="checkbox" data-no-row-select>
                    {isBulkOperating
                      ? <CircularProgress size={20} />
                      : <Checkbox size="small" checked={selected.has(c.containerId)} onChange={() => toggleSelect(c.containerId)} />
                    }
                  </TableCell>
                  <TableCell padding="none" sx={{ width: 32 }} data-no-row-select>
                    <Tooltip title={favorite ? t('containers.favorites.remove') : t('containers.favorites.add')}>
                      <IconButton
                        className={favorite ? 'favorite-toggle is-favorite' : 'favorite-toggle'}
                        size="small"
                        aria-pressed={favorite}
                        onClick={() => toggleFavorite(c.names)}
                        sx={{ p: 0.5, color: favorite ? 'warning.main' : 'text.secondary' }}
                      >
                        {favorite ? <Star fontSize="small" /> : <StarBorder fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                  {vis.has('names') && (
                    <TableCell sx={{ fontWeight: 600, fontFamily: "'JetBrains Mono', monospace", fontSize: '0.85rem' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        {c.names}
                        <CopyButton label={t('containers.copy.name')} onClick={() => copyValue(c.names)} />
                        {schedulingFeatureEnabled && containerSchedules.has(c.containerId) && (() => {
                          const schedules = containerSchedules.get(c.containerId)!
                          const summary = schedules.map(s => `${s.name} (${s.action})`).join(', ')
                          return (
                            <Tooltip title={t('containers.activeSchedules', { count: schedules.length, summary })}>
                              <Chip
                                icon={<AccessTime />}
                                label={schedules.length}
                                size="small"
                                color="info"
                                variant="outlined"
                                sx={{ height: 20, fontSize: '0.7rem', '& .MuiChip-icon': { fontSize: 14 } }}
                                onClick={() => dialogs.openSchedule(c, 1)}
                              />
                            </Tooltip>
                          )
                        })()}
                      </Box>
                    </TableCell>
                  )}
                  {vis.has('status') && (
                    <TableCell>
                      <Chip
                        icon={
                          <FiberManualRecord
                            sx={{
                              fontSize: 10,
                              ...(isUp(c.status) && {
                                animation: 'pulse 2s ease-in-out infinite',
                                '@keyframes pulse': {
                                  '0%, 100%': { opacity: 1 },
                                  '50%': { opacity: 0.4 },
                                },
                              }),
                            }}
                          />
                        }
                        label={c.status}
                        size="small"
                        color={isUp(c.status) ? 'success' : 'error'}
                        variant="outlined"
                        sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.75rem', height: 24 }}
                      />
                    </TableCell>
                  )}
                  {vis.has('image') &&<TableCell sx={{ fontSize: '0.85rem' }}>{c.image.split(':')[0]}</TableCell>}
                  {vis.has('tag') &&<TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.85rem' }}><TruncatedText value={c.image.split(':')[1] ?? '-'} /></TableCell>}
                  {vis.has('ports') && (
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {portLinks.length > 0
                          ? portLinks.map(({ port, href }) => (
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
                                // the chip's trailing icon slot, used here to copy host:port instead of opening it
                                deleteIcon={<ContentCopy titleAccess={t('containers.copy.address')} />}
                                onDelete={(e: React.SyntheticEvent) => {
                                  e.preventDefault()
                                  copyValue(`${machineIp}:${port}`)
                                }}
                                sx={{
                                  fontFamily: "'JetBrains Mono', monospace",
                                  fontSize: '0.75rem',
                                  height: 24,
                                  '& .MuiChip-deleteIcon': { fontSize: 13, mr: '6px', color: 'inherit', opacity: 0.45, '&:hover': { color: 'inherit', opacity: 1 } },
                                }}
                              />
                            ))
                          : <Typography variant="body2" color="text.secondary">-</Typography>}
                      </Box>
                    </TableCell>
                  )}
                  {vis.has('ipAddress') && (
                    <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }}>
                      {c.ipAddress || <Typography variant="body2" color="text.secondary">-</Typography>}
                    </TableCell>
                  )}
                  {vis.has('database') && (
                    <TableCell>
                      {c.databaseName ? (() => {
                        const migration = migratedDatabases.find(
                          (m) => m.databaseName === c.databaseName
                        )
                        return (
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Typography variant="body2">{c.databaseName}</Typography>
                            {c.databaseRepository && (
                              <Tooltip title={t('containers.dbFromRepository', { repository: c.databaseRepository })}>
                                <Dns sx={{ fontSize: 16, color: 'warning.main' }} />
                              </Tooltip>
                            )}
                            {migration && (
                              <Tooltip title={
                                (migration.mode === 'API' && migration.sourceVersion && migration.targetVersion
                                  ? t('containers.dbMigrated') + ` (${migration.sourceVersion} \u2192 ${migration.targetVersion})`
                                  : t('containers.dbMigrated'))
                                + (migration.migratedAt ? ` — ${formatDate(migration.migratedAt)}` : '')
                                + (migration.migratedBy ? ` — ${t('database.byUser', { user: migration.migratedBy })}` : '')
                              }>
                                <SwapHoriz sx={{ fontSize: 16, color: 'info.main' }} />
                              </Tooltip>
                            )}
                          </Box>
                        )
                      })() : (
                        <Typography variant="body2" color="text.secondary">-</Typography>
                      )}
                    </TableCell>
                  )}
                  {vis.has('expires') && (
                    <TableCell data-no-row-select>
                      {c.protectedFlag ? (
                        c.expiresAt ? (
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <ExpirationChip expiresAt={c.expiresAt} onCancel={canOperate ? () => actions.handleCancelExpiration(c.containerId, c.names) : undefined} onExpired={loadContainers} />
                            <Tooltip title={t('containers.protectedNoExpiration')}>
                              <Lock fontSize="small" color="disabled" />
                            </Tooltip>
                          </Box>
                        ) : (
                          <Tooltip title={t('containers.protectedNoExpiration')}>
                            <Lock fontSize="small" color="disabled" />
                          </Tooltip>
                        )
                      ) : c.expiresAt ? (
                        // flex-start, or the column's default stretch blows each chip
                        // out to the cell width and centres its label inside the pill
                        // one line, wrapping only when the column is too narrow: two
                        // stacked chips made every row twice as tall as its content
                        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <ExpirationChip expiresAt={c.expiresAt} onCancel={canOperate ? () => actions.handleCancelExpiration(c.containerId, c.names) : undefined} onExpired={loadContainers} onClick={canOperate ? () => dialogs.openEditExpiration(c) : undefined} />
                            {canOperate && (
                              <Tooltip title={t('containers.extendBy10')}>
                                <IconButton size="small" onClick={() => actions.handleExtendExpiration(c.containerId)} sx={{ p: 0.25 }}>
                                  <MoreTime fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            )}
                          </Box>
                          {c.databaseName && c.deleteDatabaseOnExpiration && (
                            <Tooltip title={t('containers.dbWillBeDeleted', { database: c.databaseName })}>
                              <Chip
                                label={t('containers.dbWillBeDeletedShort')}
                                size="small"
                                icon={<DeleteForever />}
                                variant="outlined"
                                sx={DB_MARKER_SX}
                                onDelete={canOperate ? () => actions.handleCancelDbDeletion(c.containerId, c.names) : undefined}
                              />
                            </Tooltip>
                          )}
                          {c.databaseName && !c.deleteDatabaseOnExpiration && dbsScheduledForDeletion.has(c.databaseName) && (
                            <Tooltip title={t('containers.dbScheduledByContainer', { database: c.databaseName, container: dbsScheduledForDeletion.get(c.databaseName) })}>
                              <Chip
                                label={t('containers.dbScheduledByContainerShort')}
                                size="small"
                                color="error"
                                icon={<Warning />}
                                variant="outlined"
                                sx={DENSE_CHIP_SX}
                              />
                            </Tooltip>
                          )}
                        </Box>
                      ) : canOperate ? (
                        <Tooltip title={t('containers.addExpiration')}>
                          <Chip
                            icon={<Timer />}
                            label={t('containers.addExpiration')}
                            size="small"
                            variant="outlined"
                            onClick={() => dialogs.openEditExpiration(c)}
                            clickable
                          />
                        </Tooltip>
                      ) : (
                        <Typography variant="body2" color="text.secondary">-</Typography>
                      )}
                    </TableCell>
                  )}
                  {vis.has('created') &&<TableCell sx={{ fontSize: '0.85rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>{formatBackendDate(c.created)}</TableCell>}
                  {vis.has('createdBy') &&<TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.85rem' }}>{c.createdBy || '-'}</TableCell>}
                  {vis.has('tenantId') &&<TableCell><TenantCell tenantId={c.tenantId} sharedWithTenants={c.sharedWithTenants} tenants={tenants} /></TableCell>}
                  {vis.has('containerId') && (
                    <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        {c.containerId}
                        <CopyButton label={t('containers.copy.id')} onClick={() => copyValue(c.containerId)} />
                      </Box>
                    </TableCell>
                  )}
                  {vis.has('command') &&<TableCell>{c.command}</TableCell>}
                  {vis.has('actions') && (
                    <TableCell data-no-row-select>
                      {isBulkOperating ? (
                        <Tooltip title={t('containers.logs.title', { name: c.names })}>
                          <IconButton size="small" onClick={() => dialogs.openLogs(c)} sx={{ opacity: 1 }}>
                            <Monitor />
                          </IconButton>
                        </Tooltip>
                      ) : (
                        <Box sx={{ display: 'flex', gap: 0.25, alignItems: 'center' }}>
                          {c.protectedFlag && (
                            <Tooltip title={t('containers.protected')}>
                              <Lock fontSize="small" color="disabled" sx={{ mr: 0.25 }} />
                            </Tooltip>
                          )}
                          {!canOperate ? null : isUp(c.status) ? (
                            c.protectedFlag ? null : (
                            <Tooltip title={actions.stoppingId === c.containerId ? t('containers.stopping') : t('containers.stop')}>
                              <span>
                                <IconButton
                                  size="small"
                                  color="warning"
                                  onClick={() => actions.handleStop(c.containerId, c.names, c.protectedFlag)}
                                  disabled={actions.stoppingId === c.containerId}
                                >
                                  {actions.stoppingId === c.containerId ? <CircularProgress size={18} color="inherit" /> : <Stop />}
                                </IconButton>
                              </span>
                            </Tooltip>
                            )
                          ) : (
                            <Tooltip title={t('containers.start')}>
                              <IconButton
                                size="small"
                                color="primary"
                                onClick={() => actions.handleStart(c.containerId, c.names)}
                              >
                                <PlayArrow />
                              </IconButton>
                            </Tooltip>
                          )}
                          <IconButton
                            size="small"
                            onClick={(e) => actionMenu.openByAnchor(e.currentTarget, c)}
                          >
                            <MoreVert />
                          </IconButton>
                        </Box>
                      )}
                    </TableCell>
                  )}
                </TableRow>
                )
              })}
            </TableBody>
          </Table>
          </TableContainer>
        </Paper>
        <TablePagination
          component="div"
          count={pagination.totalCount}
          page={pagination.page}
          onPageChange={pagination.handleChangePage}
          rowsPerPage={pagination.rowsPerPage}
          onRowsPerPageChange={pagination.handleChangeRowsPerPage}
          rowsPerPageOptions={[10, 25, 50, 100]}
          labelRowsPerPage={t('common.rowsPerPage')}
        />

        <Menu
          anchorEl={actionMenu.anchorEl}
          open={actionMenu.menuOpen && actionMenu.target !== null}
          onClose={actionMenu.close}
          {...(actionMenu.contextMenuPos && !actionMenu.anchorEl ? {
            anchorReference: 'anchorPosition' as const,
            anchorPosition: actionMenu.contextMenuPos,
          } : {
            transformOrigin: { horizontal: 'right', vertical: 'top' },
            anchorOrigin: { horizontal: 'right', vertical: 'bottom' },
          })}
          slotProps={{ ...actionMenu.menuSlotProps, paper: { sx: { minWidth: 200 } } }}
        >
          {actionMenu.target && [
            !canOperate ? null : isUp(actionMenu.target.status) ? (
              actionMenu.target.protectedFlag ? null : (
                <MenuItem
                  key="stop"
                  onClick={() => {
                    if (!actionMenu.target) return
                    actions.handleStop(actionMenu.target.containerId, actionMenu.target.names, actionMenu.target.protectedFlag)
                    actionMenu.close()
                  }}
                  disabled={actions.stoppingId === actionMenu.target?.containerId}
                >
                  <ListItemIcon><Stop fontSize="small" color="warning" /></ListItemIcon>
                  <ListItemText>{t('containers.stop')}</ListItemText>
                </MenuItem>
              )
            ) : (
              <MenuItem
                key="start"
                onClick={() => {
                  if (!actionMenu.target) return
                  actions.handleStart(actionMenu.target.containerId, actionMenu.target.names)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><PlayArrow fontSize="small" color="primary" /></ListItemIcon>
                <ListItemText>{t('containers.start')}</ListItemText>
              </MenuItem>
            ),

            (!canOperate || (isUp(actionMenu.target.status) && actionMenu.target.protectedFlag)) ? null : <Divider key="action-divider" />,

            canViewLogs && (
              <MenuItem
                key="logs"
                onClick={() => {
                  if (!actionMenu.target) return
                  dialogs.openLogs(actionMenu.target)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><Terminal fontSize="small" /></ListItemIcon>
                <ListItemText>{t('containers.logs.viewLogs')}</ListItemText>
              </MenuItem>
            ),

            isUp(actionMenu.target.status) && (
              <MenuItem
                key="stats"
                onClick={() => {
                  dialogs.openStats(actionMenu.target!)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><Monitor fontSize="small" /></ListItemIcon>
                <ListItemText>{t('containers.stats.viewStats')}</ListItemText>
              </MenuItem>
            ),

            terminalFeatureEnabled && canTerminal && isUp(actionMenu.target.status) && (
              <MenuItem
                key="terminal"
                onClick={() => {
                  const cId = actionMenu.target!.containerId
                  const cName = actionMenu.target!.names
                  actionMenu.close()
                  terminal.requestTerminal(cId, cName, terminalPasswordRequired)
                }}
              >
                <ListItemIcon><Code fontSize="small" /></ListItemIcon>
                <ListItemText>{t('containers.terminal.openTerminal')}</ListItemText>
              </MenuItem>
            ),

            (dumpEnabled && canDbOperate && actionMenu.target.repository && actionMenu.target.databaseName) || (migrationFeatureEnabled && canRun && actionMenu.target.repository && actionMenu.target.databaseName)
              ? <Divider key="db-divider" />
              : null,

            dumpEnabled && canDbOperate && actionMenu.target.repository && actionMenu.target.databaseName && (
              <Tooltip title={t('containers.snapshotDatabase', { database: actionMenu.target.databaseName })} placement="left" arrow>
                <MenuItem
                  key="snapshot"
                  onClick={() => {
                    if (!actionMenu.target) return
                    dialogs.openSnapshot(actionMenu.target)
                    actionMenu.close()
                  }}
                >
                  <ListItemIcon><CameraAlt fontSize="small" /></ListItemIcon>
                  <ListItemText>{t('containers.snapshot')}</ListItemText>
                </MenuItem>
              </Tooltip>
            ),

            canRun && !actionMenu.target.protectedFlag && (actionMenu.target.upgradeEnabled || (migrationFeatureEnabled && actionMenu.target.databaseName)) && actionMenu.target.repository && (
              <MenuItem
                key="upgrade"
                onClick={() => {
                  dialogs.openMigration(actionMenu.target!)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><SystemUpdateAlt fontSize="small" /></ListItemIcon>
                <ListItemText>{t('containers.upgradeContainer')}</ListItemText>
              </MenuItem>
            ),

            schedulingFeatureEnabled && canManageSchedules && (
              <MenuItem
                key="schedule"
                onClick={() => {
                  dialogs.openSchedule(actionMenu.target!)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><AccessTime fontSize="small" /></ListItemIcon>
                <ListItemText>{t('schedules.title')}</ListItemText>
              </MenuItem>
            ),

            <Divider key="favorite-divider" />,

            <MenuItem
              key="favorite"
              onClick={() => {
                if (!actionMenu.target) return
                toggleFavorite(actionMenu.target.names)
                actionMenu.close()
              }}
            >
              <ListItemIcon>
                {isFavorite(actionMenu.target.names) ? <Star fontSize="small" sx={{ color: 'warning.main' }} /> : <StarBorder fontSize="small" />}
              </ListItemIcon>
              <ListItemText>{isFavorite(actionMenu.target.names) ? t('containers.favorites.remove') : t('containers.favorites.add')}</ListItemText>
            </MenuItem>,

            (!canOperate || actionMenu.target.protectedFlag) ? null : <Divider key="exp-divider" />,

            (!canOperate || actionMenu.target.protectedFlag) ? null : (
              <MenuItem
                key="edit-expiration"
                onClick={() => {
                  dialogs.openEditExpiration(actionMenu.target!)
                  actionMenu.close()
                }}
              >
                <ListItemIcon><Timer fontSize="small" /></ListItemIcon>
                <ListItemText>{actionMenu.target.expiresAt ? t('containers.editExpiration') : t('containers.addExpiration')}</ListItemText>
              </MenuItem>
            ),

            (!canRun || actionMenu.target.protectedFlag) ? null : <Divider key="delete-divider" />,

            (!canRun || actionMenu.target.protectedFlag) ? null : (
              <MenuItem
                key="delete"
                onClick={() => {
                  if (!actionMenu.target) return
                  setRemoveDialogTarget(actionMenu.target)
                  actionMenu.close()
                }}
                sx={{ color: 'error.main' }}
              >
                <ListItemIcon><Delete fontSize="small" color="error" /></ListItemIcon>
                <ListItemText>{t('common.remove')}</ListItemText>
              </MenuItem>
            ),
          ]}
        </Menu>
      </Box>

      <NewContainerModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={() => {
          loadContainers()
          getMigratedDatabases().then(setMigratedDatabases).catch(() => {})
        }}
      />

      <RemoveContainerDialog
        open={!!removeDialogTarget}
        container={removeDialogTarget}
        dbDeletionEnabled={dbDeletionEnabled}
        opsPwRequired={opsPwRequired}
        onClose={() => setRemoveDialogTarget(null)}
        onConfirm={(deleteDatabase, password) => {
          if (!removeDialogTarget) return
          setRemoveDialogTarget(null)
          setRemovingWithDb(deleteDatabase)
          if (deleteDatabase && removeDialogTarget.repository && removeDialogTarget.databaseName) {
            actions.handleRemoveWithDatabase(
              removeDialogTarget.containerId,
              removeDialogTarget.names,
              // a borrowed database is dropped on the server that holds it
              removeDialogTarget.databaseRepository ?? removeDialogTarget.repository,
              removeDialogTarget.databaseName,
              password,
            )
          } else {
            actions.handleRemove(removeDialogTarget.containerId, removeDialogTarget.names)
          }
        }}
      />

      <Dialog open={actions.removeSse.events.length > 0} onClose={actions.handleRemoveDialogClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ bgcolor: 'error.main', color: 'white' }}>
          <Delete sx={{ mr: 1, verticalAlign: 'middle' }} /> {t('containers.removingContainer')}
        </DialogTitle>
        <DialogContent dividers sx={{ pt: 3 }}>
          <OperationProgress events={actions.removeSse.events} steps={removingWithDb ? REMOVE_WITH_DB_STEPS : REMOVE_STEPS} />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          {(actions.removeSse.hasError || actions.removeSse.isDone) && (
            <Button onClick={actions.handleRemoveDialogClose} color="inherit">{t('common.close')}</Button>
          )}
        </DialogActions>
      </Dialog>

      <CreateSnapshotModal
        open={dialogs.snapshot.open}
        onClose={dialogs.closeSnapshot}
        onCreated={() => {}}
        initialRepository={dialogs.snapshot.repo}
        initialDatabase={dialogs.snapshot.db}
        containerName={dialogs.snapshot.containerName}
      />

      <ContainerLogsDialog
        open={dialogs.logs.containerId !== null}
        containerId={dialogs.logs.containerId ?? ''}
        containerName={dialogs.logs.containerName}
        onClose={dialogs.closeLogs}
      />

      <ContainerStatsDialog
        open={dialogs.stats.containerId !== null}
        containerId={dialogs.stats.containerId ?? ''}
        containerName={dialogs.stats.containerName}
        onClose={dialogs.closeStats}
      />

      <EditContainerExpirationDialog
        open={dialogs.editExpiration.open}
        container={dialogs.editExpiration.container}
        dbDeletionEnabled={dbDeletionEnabled}
        operationsPasswordRequired={opsPwRequired}
        onClose={dialogs.closeEditExpiration}
        onSave={actions.handleUpdateExpiration}
      />

      <PasswordConfirmDialog
        open={terminal.authDialogOpen}
        title={t('containers.terminal.openTerminal')}
        message={t('containers.terminal.enterPassword')}
        confirmLabel={t('containers.terminal.connect')}
        loadingLabel={t('containers.terminal.connecting')}
        confirmColor="primary"
        icon={<Code />}
        onConfirm={terminal.confirmAuth}
        onClose={terminal.cancelAuth}
      />

      <ContainerTerminalDialog
        open={!!terminal.ticket}
        ticket={terminal.ticket}
        containerName={terminal.containerName}
        containerId={terminal.containerId}
        onClose={terminal.closeTerminal}
        uploadEnabled={terminalUploadEnabled}
        uploadMaxSizeMb={terminalUploadMaxSizeMb}
        uploadDefaultPath={terminalUploadDefaultPath}
        imageUploadEnabled={terminalImageUploadEnabled}
        attachmentsPath={terminalAttachmentsPath}
        imagePathTemplate={terminalImagePathTemplate}
        imageMaxSizeMb={terminalImageMaxSizeMb}
        {...terminalFileAttachment}
        terminalPassword={terminal.terminalPassword}
      />

      <UpgradeContainerModal
        open={dialogs.migration.open}
        containerId={dialogs.migration.containerId}
        containerName={dialogs.migration.containerName}
        currentTag={dialogs.migration.image?.split(':')[1] ?? ''}
        repository={dialogs.migration.repo}
        databaseName={dialogs.migration.db || undefined}
        upgradeEnabled={dialogs.migration.upgradeEnabled}
        migrationFeatureEnabled={migrationFeatureEnabled}
        onClose={dialogs.closeMigration}
        onCompleted={() => {
          loadContainers()
          getMigratedDatabases().then(setMigratedDatabases).catch(() => {})
        }}
      />

      <Dialog open={dialogs.cleanup.open} onClose={() => !dialogs.cleanup.running && dialogs.closeCleanup()} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ bgcolor: 'warning.main', color: 'white' }}>
          <CleaningServices sx={{ mr: 1, verticalAlign: 'middle' }} /> {t('containers.cleanup.title')}
        </DialogTitle>
        <DialogContent dividers sx={{ pt: 3 }}>
          <Typography sx={{ mb: 2 }}>
            {t('containers.cleanup.description')}
          </Typography>

          <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>
            {t('containers.cleanup.minDaysLabel')}
          </Typography>
          <Box sx={{ px: 2, mb: 3 }}>
            <Slider
              value={dialogs.cleanup.minDays}
              onChange={(_, v) => dialogs.setCleanupMinDays(v as number)}
              min={0}
              max={90}
              step={1}
              marks={DAY_MARKS}
              valueLabelDisplay="auto"
              valueLabelFormat={(v) => v === 0 ? t('containers.cleanup.allStopped') : t('containers.cleanup.daysValue', { count: v })}
            />
          </Box>

          <Alert severity="info" sx={{ mb: 2 }}>
            {t('containers.cleanup.matchCount', { count: cleanupCandidates.length })}
          </Alert>

          {cleanupCandidates.length > 0 && (
            <Box sx={{ maxHeight: 150, overflowY: 'auto', mb: 1 }}>
              {cleanupCandidates.map(c => (
                <Typography key={c.containerId} variant="body2" sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem', py: 0.25 }}>
                  {c.names} — {getContainerIdleDays(c) === 0 ? '<1' : getContainerIdleDays(c)}d
                </Typography>
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={dialogs.closeCleanup} color="inherit" disabled={dialogs.cleanup.running}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="contained"
            color="warning"
            onClick={async () => {
              dialogs.setCleanupRunning(true)
              await actions.handleCleanup(cleanupCandidates)
              dialogs.setCleanupRunning(false)
              dialogs.closeCleanup()
            }}
            disabled={dialogs.cleanup.running || cleanupCandidates.length === 0}
            startIcon={dialogs.cleanup.running ? <CircularProgress size={20} /> : <CleaningServices />}
          >
            {dialogs.cleanup.running ? t('containers.cleanup.running') : t('containers.cleanup.confirm', { count: cleanupCandidates.length })}
          </Button>
        </DialogActions>
      </Dialog>

      <QuickScheduleDialog
        open={dialogs.schedule.open}
        containerId={dialogs.schedule.containerId}
        containerName={dialogs.schedule.containerName}
        expiresAt={dialogs.schedule.expiresAt}
        protectedFlag={dialogs.schedule.protectedFlag}
        passwordRequired={schedulingPwRequired}
        initialTab={dialogs.schedule.initialTab}
        onClose={() => {
          dialogs.closeSchedule()
          if (schedulingFeatureEnabled) loadContainerSchedules()
        }}
      />
    </>
  )
}
