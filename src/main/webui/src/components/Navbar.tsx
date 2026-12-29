// Navbar — dark surface with accent-pill active states and monospace brand mark.
// Nav items: muted by default, accent color + subtle bg on active/hover.

import { useState, useEffect, useCallback } from 'react'
import {
  AppBar, Toolbar, Typography, Button, Box, IconButton, Tooltip,
  Drawer, List, ListItem, ListItemButton, ListItemText, ListItemIcon, ListSubheader, Divider,
  Menu, MenuItem, Chip, useMediaQuery, useTheme,
} from '@mui/material'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowDropDown, DarkMode, Language, LightMode, Logout, Menu as MenuIcon, AccountCircle, Password, Settings } from '@mui/icons-material'
import { useTranslation } from 'react-i18next'
import { isDumpEnabled } from '../services/dumpService'
import { isSchedulingEnabled } from '../services/scheduleService'
import { isLogAnalyzerEnabled } from '../services/logAnalyzerService'
import { isManagedDatabasesEnabled } from '../services/managedDatabaseService'
import { getScriptRepositories } from '../services/postRestoreScriptService'
import { usePageCommands } from '../utils/paletteRegistry'
import { buildSettingGroups } from '../utils/settingsTree'
import { listSettings } from '../services/settingsService'
import { ACTIVITY_VIEWS, adminTabs, databaseTabs, subPagePath } from '../utils/subPages'
import { useThemeMode } from './ThemeModeProvider'
import { useAuth } from './AuthProvider'
import { P } from '../utils/permissions'
import { LANGUAGES } from './LanguageSwitcher'
import FavoritesQuickAccess from './FavoritesQuickAccess'
import CommandPalette from './CommandPalette'
import type { PaletteCommand } from './CommandPalette'
import ChangePasswordDialog from './ChangePasswordDialog'
import TenantChip from './TenantChip'

/** A plain link, or a group that opens a menu of links. */
interface NavItem { label: string; path: string; children?: { label: string; path: string }[] }

export default function Navbar() {
  const location = useLocation()
  const navigate = useNavigate()
  const { mode, toggleMode } = useThemeMode()
  const { authEnabled, rbacEnabled, currentUser, logout, hasPermission } = useAuth()
  const { t, i18n } = useTranslation()
  const [dumpEnabled, setDumpEnabled] = useState(false)
  const [schedulingEnabled, setSchedulingEnabled] = useState(false)
  const [logAnalyzerEnabled, setLogAnalyzerEnabled] = useState(false)
  const [dbManagedEnabled, setDbManagedEnabled] = useState(false)
  const [scriptsEnabled, setScriptsEnabled] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null)
  const [changePwOpen, setChangePwOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const openPalette = useCallback(() => setPaletteOpen(true), [])
  const closePalette = useCallback(() => setPaletteOpen(false), [])

  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const isMobile = useMediaQuery(theme.breakpoints.down('md'))

  useEffect(() => {
    isDumpEnabled().then(setDumpEnabled).catch(() => setDumpEnabled(false))
    isSchedulingEnabled().then(setSchedulingEnabled).catch(() => setSchedulingEnabled(false))
    // the analyzer status endpoint requires LOGS_VIEW; without it the nav entry is hidden anyway
    if (hasPermission(P.LOGS_VIEW)) {
      isLogAnalyzerEnabled().then(setLogAnalyzerEnabled).catch(() => setLogAnalyzerEnabled(false))
    } else {
      setLogAnalyzerEnabled(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // What the Database page's tabs depend on, for the palette. Asked only by who can open the
  // page, and again when a permission changes mid-session, as the page itself does.
  const canDatabaseView = hasPermission(P.DATABASE_VIEW)
  const canManageScripts = rbacEnabled && hasPermission(P.POST_RESTORE_SCRIPTS_MANAGE)
  useEffect(() => {
    if (!canDatabaseView) {
      setDbManagedEnabled(false)
      return
    }
    isManagedDatabasesEnabled().then(setDbManagedEnabled).catch(() => setDbManagedEnabled(false))
  }, [canDatabaseView])
  useEffect(() => {
    if (!canDatabaseView || !canManageScripts) {
      setScriptsEnabled(false)
      return
    }
    getScriptRepositories().then((r) => setScriptsEnabled(r.enabled)).catch(() => setScriptsEnabled(false))
  }, [canDatabaseView, canManageScripts])

  // The sub-tabs of Administration > Settings are the groups the backend returns, so the
  // palette lists those and no fixed set. Asked when the palette opens, by who holds
  // SYSTEM_CONFIG: the list is of no use to the bar itself.
  const canSystemConfig = rbacEnabled && hasPermission(P.SYSTEM_CONFIG)
  const [settingsSections, setSettingsSections] = useState<string[]>([])
  useEffect(() => {
    if (!canSystemConfig) {
      setSettingsSections([])
      return
    }
    if (!paletteOpen) return
    listSettings()
      .then((settings) => setSettingsSections(buildSettingGroups(settings).map((group) => group.category)))
      .catch(() => setSettingsSections([]))
  }, [canSystemConfig, paletteOpen])

  // the compare page reads the analyses, so it needs LOGS_VIEW as well as its own permission
  const logItems = logAnalyzerEnabled && hasPermission(P.LOGS_VIEW) ? [
    { label: t('navbar.logs'), path: '/logs' },
    ...(hasPermission(P.LOGS_COMPARE) ? [{ label: t('navbar.compare'), path: '/compare' }] : []),
  ] : []

  const navItems: NavItem[] = [
    ...(hasPermission(P.CONTAINERS_VIEW) ? [{ label: t('navbar.containers'), path: '/' }] : []),
    ...(hasPermission(P.IMAGES_VIEW) ? [{ label: t('navbar.images'), path: '/images' }] : []),
    ...(dumpEnabled && hasPermission(P.DATABASE_VIEW) ? [{ label: t('navbar.database'), path: '/database' }] : []),
    ...(schedulingEnabled && hasPermission(P.SCHEDULES_VIEW) ? [{ label: t('navbar.schedules'), path: '/schedules' }] : []),
    // one entry for everything about logs; a single page needs no menu around it
    ...(logItems.length > 1 ? [{ label: t('navbar.logsGroup'), path: logItems[0].path, children: logItems }] : logItems),
    ...(rbacEnabled && hasPermission(P.USERS_MANAGE) ? [{ label: t('navbar.admin'), path: '/admin' }] : []),
  ]

  const handleDrawerToggle = () => {
    setDrawerOpen((prev) => !prev)
  }

  const handleDrawerClose = () => {
    setDrawerOpen(false)
  }

  const isActive = (path: string) => location.pathname === path
  // Only RBAC has an account (name, roles, own password); the menu is then headed by it.
  const hasAccount = authEnabled && rbacEnabled
  const settingsTitle = hasAccount ? (currentUser?.username ?? t('account.title')) : t('navbar.settings')
  const isItemActive = (item: NavItem) => item.children ? item.children.some(c => isActive(c.path)) : isActive(item.path)
  // The open group menu and the button it hangs from.
  const [groupMenu, setGroupMenu] = useState<{ anchor: HTMLElement; item: NavItem } | null>(null)

  // The tabs inside the pages, each under its page's name. A page that is not in the bar
  // (feature off, or no permission) brings none, and each tab passes the same rule its page
  // applies (utils/subPages): the palette is a shortcut, never a way around the menu.
  const pageCommands = usePageCommands()
  const pageInBar = (path: string) => navItems.some((item) => item.path === path)
  const subPageCommands: PaletteCommand[] = [
    ...(pageInBar('/database') ? databaseTabs({
      managedEnabled: dbManagedEnabled,
      canManageScripts,
      scriptsEnabled,
    }).map((tab) => ({
      id: `database:${tab}`, label: t(`navbar.palette.database.${tab}`), group: t('navbar.database'),
      run: () => navigate(subPagePath('/database', tab)),
    })) : []),
    ...(pageInBar('/admin') ? adminTabs(hasPermission).flatMap((tab) => [
      {
        id: `admin:${tab}`, label: t(`admin.tabs.${tab}`), group: t('navbar.admin'),
        run: () => navigate(subPagePath('/admin', tab)),
      },
      ...(tab === 'settings' ? settingsSections.map((section) => ({
        id: `admin:settings:${section}`,
        label: `${t('admin.tabs.settings')}: ${t(`settings.categories.${section}` as never, { defaultValue: section })}`,
        group: t('navbar.admin'),
        run: () => navigate(subPagePath('/admin', tab, section)),
      })) : []),
      ...(tab === 'activity' ? ACTIVITY_VIEWS.map((view) => ({
        id: `admin:activity:${view}`,
        label: `${t('admin.tabs.activity')}: ${t(`activity.views.${view}`)}`,
        group: t('navbar.admin'),
        run: () => navigate(subPagePath('/admin', tab, view)),
      })) : []),
    ]) : []),
  ]

  // What Ctrl+Space offers: every page of the bar (groups opened up), the tabs inside them
  // and the settings menu.
  const paletteCommands: PaletteCommand[] = [
    ...navItems.flatMap((item) => item.children ?? [item]).map((item) => ({
      id: `page:${item.path}`, label: item.label, group: t('navbar.palette.pages'), run: () => navigate(item.path),
    })),
    ...subPageCommands,
    // what the open page adds: the tabs that depend on what it has loaded
    ...pageCommands,
    ...LANGUAGES.map((lang) => ({
      id: `language:${lang.code}`, label: `${t('navbar.language')}: ${lang.label}`, group: t('navbar.settings'),
      run: () => { void i18n.changeLanguage(lang.code) },
    })),
    { id: 'theme', label: mode === 'light' ? t('navbar.darkMode') : t('navbar.lightMode'), group: t('navbar.settings'), run: toggleMode },
    ...(hasAccount ? [{ id: 'change-password', label: t('account.changePassword'), group: t('navbar.settings'), run: () => setChangePwOpen(true) }] : []),
    ...(authEnabled ? [{ id: 'logout', label: t('login.logout'), group: t('navbar.settings'), run: logout }] : []),
  ]

  const navButtonSx = (active: boolean) => ({
    color: active
      ? 'primary.main'
      : isDark ? 'rgba(255,255,255,0.55)' : 'text.secondary',
    fontWeight: 600,
    fontSize: '0.85rem',
    borderRadius: '8px',
    px: 2,
    py: 0.75,
    ...(active && {
      bgcolor: isDark ? 'rgba(255,109,0,0.12)' : 'rgba(230,81,0,0.08)',
    }),
    '&:hover': {
      color: 'primary.main',
      bgcolor: isDark ? 'rgba(255,109,0,0.07)' : 'rgba(230,81,0,0.05)',
    },
  })

  return (
    <>
      <AppBar position="static">
        <Toolbar>
          {/* Brand mark: 4-square grid icon + monospace title */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexGrow: 1 }}>
            <Box
              component="svg"
              viewBox="0 0 64 64"
              sx={{ width: 22, height: 22, flexShrink: 0 }}
            >
              <defs>
                <linearGradient id="nav-a" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FFAB40" />
                  <stop offset="100%" stopColor="#FF8F33" />
                </linearGradient>
                <linearGradient id="nav-b" x1="1" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FF6D00" />
                  <stop offset="100%" stopColor="#BF360C" />
                </linearGradient>
                <linearGradient id="nav-c" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FF8F33" />
                  <stop offset="100%" stopColor="#E65100" />
                </linearGradient>
              </defs>
              <g opacity={0.8}>
                <path d="M50 2L55 5L50 8L45 5Z" fill="#FFAB40" />
                <path d="M45 5L50 8L50 13L45 10Z" fill="#BF360C" />
                <path d="M55 5L50 8L50 13L55 10Z" fill="#E65100" />
              </g>
              <path d="M32 14L54 26L32 38L10 26Z" fill="url(#nav-a)" />
              <path d="M10 26L32 38L32 56L10 44Z" fill="url(#nav-b)" />
              <path d="M54 26L32 38L32 56L54 44Z" fill="url(#nav-c)" />
            </Box>
            <Typography
              variant="h6"
              component={Link}
              to="/"
              sx={{
                textDecoration: 'none',
                color: 'inherit',
                fontWeight: 700,
                fontFamily: "'JetBrains Mono', monospace",
                letterSpacing: '-0.02em',
                fontSize: '1rem',
              }}
            >
              {t('navbar.title')}
            </Typography>
          </Box>

          {/* Desktop nav */}
          <Box sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 0.5 }}>
            {navItems.map((item) => item.children ? (
              <Button
                key={item.path}
                aria-haspopup="menu"
                aria-expanded={groupMenu?.item.path === item.path}
                endIcon={<ArrowDropDown sx={{ ml: -0.75 }} />}
                onClick={(e) => setGroupMenu({ anchor: e.currentTarget, item })}
                sx={navButtonSx(isItemActive(item))}
              >
                {item.label}
              </Button>
            ) : (
              <Button key={item.path} component={Link} to={item.path} sx={navButtonSx(isActive(item.path))}>
                {item.label}
              </Button>
            ))}
            {hasPermission(P.CONTAINERS_VIEW) && (
              <FavoritesQuickAccess
                shortcut
                buttonSx={{
                  ml: 0.5,
                  color: isDark ? 'rgba(255,255,255,0.55)' : 'text.secondary',
                  '&:hover': { color: 'primary.main' },
                }}
              />
            )}
            <Tooltip title={settingsTitle} arrow>
              <IconButton
                aria-label={settingsTitle}
                onClick={(e) => setAccountAnchor(e.currentTarget)}
                sx={{
                  ml: 0.5,
                  color: isDark ? 'rgba(255,255,255,0.55)' : 'text.secondary',
                  '&:hover': { color: 'primary.main' },
                }}
              >
                {hasAccount ? <AccountCircle /> : <Settings />}
              </IconButton>
            </Tooltip>
            {authEnabled && !rbacEnabled && (
              <Tooltip title={t('login.logout')} arrow>
                <IconButton
                  onClick={logout}
                  sx={{
                    ml: 0.5,
                    color: isDark ? 'rgba(255,255,255,0.55)' : 'text.secondary',
                    '&:hover': { color: 'error.main' },
                  }}
                >
                  <Logout />
                </IconButton>
              </Tooltip>
            )}
          </Box>

          {/* Mobile hamburger button */}
          <Box sx={{ display: { xs: 'flex', md: 'none' } }}>
            <IconButton color="inherit" aria-label="open menu" onClick={handleDrawerToggle}>
              <MenuIcon />
            </IconButton>
          </Box>
        </Toolbar>
      </AppBar>

      {/* Mobile drawer */}
      <Drawer
        anchor="right"
        open={isMobile && drawerOpen}
        onClose={handleDrawerClose}
      >
        <Box sx={{ width: 250 }} role="presentation">
          <List>
            {navItems.flatMap((item) => item.children
              ? [{ heading: item.label, path: `group:${item.path}`, label: '', indent: false },
                ...item.children.map(c => ({ ...c, heading: null, indent: true }))]
              : [{ ...item, heading: null, indent: false }]
            ).map((item) => item.heading ? (
              <ListSubheader key={item.path} disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px', mt: 0.5 }}>
                {item.heading}
              </ListSubheader>
            ) : (
              <ListItem key={item.path} disablePadding>
                <ListItemButton
                  component={Link}
                  to={item.path}
                  selected={isActive(item.path)}
                  onClick={handleDrawerClose}
                  sx={{
                    ...(item.indent && { pl: 4 }),
                    ...(isActive(item.path) && {
                      bgcolor: isDark ? 'rgba(255,109,0,0.12)' : 'rgba(230,81,0,0.08)',
                      borderRight: '3px solid',
                      borderColor: 'primary.main',
                    }),
                    '&.Mui-selected': {
                      bgcolor: isDark ? 'rgba(255,109,0,0.12)' : 'rgba(230,81,0,0.08)',
                    },
                  }}
                >
                  <ListItemText
                    primary={item.label}
                    primaryTypographyProps={{
                      fontWeight: 600,
                      color: isActive(item.path) ? 'primary.main' : undefined,
                    }}
                  />
                </ListItemButton>
              </ListItem>
            ))}
          </List>
          <Divider sx={{ borderColor: isDark ? 'rgba(255,255,255,0.06)' : undefined }} />
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1 }}>
            {hasPermission(P.CONTAINERS_VIEW) && <FavoritesQuickAccess onNavigate={() => setDrawerOpen(false)} />}
            <Tooltip title={settingsTitle} arrow>
              <IconButton aria-label={settingsTitle} onClick={(e) => setAccountAnchor(e.currentTarget)} sx={{ '&:hover': { color: 'primary.main' } }}>
                {hasAccount ? <AccountCircle /> : <Settings />}
              </IconButton>
            </Tooltip>
            {authEnabled && !rbacEnabled && (
              <Tooltip title={t('login.logout')} arrow>
                <IconButton onClick={logout} sx={{ '&:hover': { color: 'error.main' } }}>
                  <Logout />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </Box>
      </Drawer>

      {/* Pages of a group (desktop) */}
      <Menu
        anchorEl={groupMenu?.anchor}
        open={Boolean(groupMenu)}
        onClose={() => setGroupMenu(null)}
        slotProps={{ paper: { sx: { minWidth: 180, mt: 0.5 } } }}
      >
        {groupMenu?.item.children?.map((child) => (
          <MenuItem key={child.path} component={Link} to={child.path} selected={isActive(child.path)}
            onClick={() => setGroupMenu(null)}
            sx={{ fontWeight: 600, fontSize: '0.85rem', ...(isActive(child.path) && { color: 'primary.main' }) }}>
            {child.label}
          </MenuItem>
        ))}
      </Menu>

      {/* Settings menu: language and theme for everybody, the account on top of them in RBAC mode */}
      <Menu
        anchorEl={accountAnchor}
        open={Boolean(accountAnchor)}
        onClose={() => setAccountAnchor(null)}
        slotProps={{ paper: { sx: { minWidth: 240 } } }}
      >
        {hasAccount && (
          <Box sx={{ px: 2, py: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, fontFamily: "'JetBrains Mono', monospace" }}>
              {currentUser?.username}
            </Typography>
            {currentUser && currentUser.roleNames.length > 0 && (
              <Typography variant="caption" color="text.secondary">{currentUser.roleNames.join(', ')}</Typography>
            )}
            {currentUser && currentUser.tenants.length > 0 && (
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.75 }}>
                {currentUser.tenants.map((tn) => (
                  <TenantChip key={tn.id} tenant={tn} fallbackLabel={tn.name} sx={{ height: 20, fontSize: '0.7rem' }} />
                ))}
              </Box>
            )}
          </Box>
        )}
        {hasAccount && <Divider />}
        {/* Menu items, so the arrow keys reach them; the menu stays open, like for the theme. */}
        <ListSubheader disableSticky sx={{ bgcolor: 'transparent', lineHeight: '28px', display: 'flex', alignItems: 'center', gap: 1 }}>
          <Language sx={{ fontSize: 16 }} /> {t('navbar.language')}
        </ListSubheader>
        {LANGUAGES.map((lang) => (
          <MenuItem key={lang.code} dense role="menuitemradio" aria-checked={i18n.resolvedLanguage === lang.code}
            selected={i18n.resolvedLanguage === lang.code} onClick={() => { void i18n.changeLanguage(lang.code) }}>
            <ListItemText inset>{lang.flag} {lang.label}</ListItemText>
          </MenuItem>
        ))}
        <Divider />
        {/* Stays open: the change is seen at once and can be undone with the same click. */}
        <MenuItem onClick={toggleMode}>
          <ListItemIcon>{mode === 'light' ? <DarkMode fontSize="small" /> : <LightMode fontSize="small" />}</ListItemIcon>
          <ListItemText>{mode === 'light' ? t('navbar.darkMode') : t('navbar.lightMode')}</ListItemText>
        </MenuItem>
        {hasAccount && <Divider />}
        {hasAccount && (
          <MenuItem onClick={() => { setAccountAnchor(null); setChangePwOpen(true) }}>
            <ListItemIcon><Password fontSize="small" /></ListItemIcon>
            <ListItemText>{t('account.changePassword')}</ListItemText>
          </MenuItem>
        )}
        {hasAccount && (
          <MenuItem onClick={() => { setAccountAnchor(null); logout() }}>
            <ListItemIcon><Logout fontSize="small" color="error" /></ListItemIcon>
            <ListItemText>{t('login.logout')}</ListItemText>
          </MenuItem>
        )}
      </Menu>

      <CommandPalette commands={paletteCommands} open={paletteOpen} onOpen={openPalette} onClose={closePalette} />
      <ChangePasswordDialog open={changePwOpen} onClose={() => setChangePwOpen(false)} />
    </>
  )
}
