import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { Dialog } from 'radix-ui'
import { Dialog as AstryxDialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Drawer } from '@astryxdesign/core/Drawer'
import { Breadcrumbs, BreadcrumbItem } from '@astryxdesign/core/Breadcrumbs'
import { Heading } from '@astryxdesign/core/Heading'
import { ToastViewport } from '@astryxdesign/core/Toast'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { breadcrumbs, shortcutAction, JUMP_ROUTES } from './lib/navigation'
import {
  Activity,
  ArrowLeft,
  Bot,
  ChartColumn,
  CheckSquare,
  ChevronDown,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Play,
  Search,
  Settings,
  Sun,
  Timer,
  Wallet,
  Wifi,
  X,
} from 'lucide-react'
import type { TimerDto } from '../shared/api'
import {
  useConnections,
  useItem,
  useOverview,
  useRevisionSync,
  useSessionExpired,
  useSettings,
  useUpdateSettings,
  applyThemePreference,
} from './lib/queries'
import { useAppSearch, type Search as AppSearch } from './lib/search'
import { formatDuration, useNow } from './lib/format'
import { storeFlag, storedFlag } from './lib/flags'
import { SPACE_CREATE_LABEL, SPACE_HOME, SPACE_LABEL, routeTitle, spaceForRoute, type Space } from './lib/spaces'
import { syncAppBadge } from './lib/pwa'
import { Button, IconButton } from './components/button'
import { DataHealth } from './components/data-health'
import { clientPlatform, shortcutHint } from './lib/platform'
import { Announcer, useAnnounce } from './components/live-region'
import { useEgaSync, useNativeProject } from './components/native'
const Palette=lazy(()=>import('./components/palette').then(module=>({default:module.Palette})))
import { QuickCreateDialog } from './components/quick-create'
import { WorkspaceSidebar } from './components/sidebar'
import { NativeTimerMark, StopTimerDialog, TimerPickerDialog, useNativeTimer } from './components/timer'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

function TimerMark({ timer }: { timer: NonNullable<TimerDto> }) {
  const now = useNow(1000)
  const fresh = timer.freshness === 'fresh' && now - timer.observedAt < 300_000
  const elapsed =
    timer.startedAt === null
      ? null
      : Math.max(0, Math.floor(((fresh ? now : timer.observedAt) - timer.startedAt) / 1000))
  const durationText = elapsed !== null ? formatDuration(elapsed) : null
  const stateText = fresh
    ? durationText ?? 'Running'
    : durationText
      ? 'Last seen ' + durationText
      : 'Last seen'
  const itemId = timer.itemId
  const content = (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs">
      <Timer aria-hidden="true" className="size-3.5 shrink-0 text-accent" strokeWidth={1.9} />
      {timer.title ? (
        <span className="hidden max-w-[8rem] truncate text-ink-soft min-[960px]:inline">
          {timer.title}
        </span>
      ) : null}
      <span className={cx('tabular-nums whitespace-nowrap font-medium', fresh ? 'text-ink' : 'text-warn')}>
        {stateText}
      </span>
    </span>
  )

  if (itemId) {
    return (
      <Link
        to="."
        search={(previous: AppSearch) => ({ ...previous, item: itemId })}
        resetScroll={false}
        className="inline-flex min-h-9 items-center no-underline"
      >
        {content}
      </Link>
    )
  }
  return <span className="inline-flex min-h-9 items-center">{content}</span>
}

/** Quiet single indicator when healthy; highlights in amber/red only on problems. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = useLocation().pathname
  const navigate=useNavigate(),router=useRouter()
  const search = useAppSearch()
  const expired = useSessionExpired()
  const reachable = useRevisionSync()
  const overview = useOverview()
  const connectionsQuery = useConnections()
  const nativeTimerQuery=useNativeTimer()
  const nativeTimer=nativeTimerQuery.data?.running??null
  const egaSyncEnabled = useEgaSync().data?.egaSyncEnabled ?? true
  const settings = useSettings().data
  const updateSettings = useUpdateSettings()
  const announce = useAnnounce()
  const phone = useMediaQuery('(max-width: 759px)')

  const derivedSpace = spaceForRoute(pathname, search.tab)
  const [rememberedSpace, setRememberedSpace] = useState<Space>(derivedSpace ?? 'work')
  useEffect(() => {
    if (derivedSpace) setRememberedSpace(derivedSpace)
  }, [derivedSpace])
  const space: Space = derivedSpace ?? rememberedSpace

  const [sidebarOpen, setSidebarOpen] = useState(() => storedFlag('qamra-sidebar-open') ?? true)
  const [phoneSpaceDrawer, setPhoneSpaceDrawer] = useState(false)
  const [phoneMoreOpen, setPhoneMoreOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteVisited,setPaletteVisited]=useState(false)
  useEffect(()=>{if(paletteOpen)setPaletteVisited(true)},[paletteOpen])
  const [createOpen, setCreateOpen] = useState(false)
  const [quickSpace,setQuickSpace]=useState<Space|undefined>(undefined)
  const [timerPickerOpen,setTimerPickerOpen]=useState(false)
  const [timerStopOpen,setTimerStopOpen]=useState(false)
  useEffect(()=>{setTimerStopOpen(false)},[nativeTimer?.id])
  const [helpOpen,setHelpOpen]=useState(false)
  const chord=useRef(0)

  // The theme actually on screen. It leads the saved setting while a save is in
  // flight, and goes back to the saved setting if the save fails.
  const [shownTheme, setShownTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
  )
  const theme = shownTheme

  const toggleTheme = () => {
    const previous = theme
    const next = theme === 'dark' ? 'light' : 'dark'
    applyThemePreference(next)
    setShownTheme(next)
    if (settings) {
      updateSettings.mutate(
        { theme: next, revision: settings.revision },
        {
          onError: () => {
            applyThemePreference(previous)
            setShownTheme(previous)
            announce('The theme was not saved.')
          },
        },
      )
    }
    announce(next === 'dark' ? 'Dark theme' : 'Light theme')
  }

  // A new deployment starts in UTC, which shifts "today" and "overdue". The browser
  // knows better, once. After that the choice in Settings stands.
  const { mutate: saveSettings } = updateSettings
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!settings || settings.ownerZone !== 'UTC' || settings.planningZone !== 'UTC' || !zone || zone === 'UTC') return
    try {
      if (window.localStorage.getItem('qamra-zone')) return
      window.localStorage.setItem('qamra-zone', zone)
    } catch {
      return
    }
    saveSettings({ ownerZone: zone, planningZone: zone, revision: settings.revision })
  }, [settings, saveSettings])

  const toggleSidebar = () => {
    const next = !sidebarOpen
    setSidebarOpen(next)
    storeFlag('qamra-sidebar-open', next)
  }

  useEffect(() => {
    if (!settings) return
    applyThemePreference(settings.theme)
    const applied = document.documentElement.getAttribute('data-theme')
    if (applied === 'light' || applied === 'dark') setShownTheme(applied)
  }, [settings?.theme])

  const needsMe = overview.data?.attention.count.value ?? 0

  // Announce changes to the Needs me count, as the previous shell did.
  const previousCountRef = useRef<number | null>(null)
  const attentionValue = overview.data ? needsMe : null
  useEffect(() => {
    if (attentionValue === null) return
    if (previousCountRef.current !== null && previousCountRef.current !== attentionValue) {
      announce('Needs me: ' + attentionValue)
    }
    previousCountRef.current = attentionValue
  }, [attentionValue, announce])

  useEffect(() => {
    syncAppBadge(expired ? 0 : needsMe)
  }, [needsMe, expired])

  // Close mobile drawers on navigation
  useEffect(() => {
    setPhoneSpaceDrawer(false)
    setPhoneMoreOpen(false)
  }, [pathname, search.section, search.tab])

  // Keyboard sequences are short lived and never steal input/dialog keystrokes.
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.repeat)return
      const dialog=paletteOpen||createOpen||helpOpen||phoneSpaceDrawer||phoneMoreOpen||timerPickerOpen||timerStopOpen||
        Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]')) ||
        Boolean(event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]'))
      const action=shortcutAction(event.key,event.metaKey||event.ctrlKey,event.altKey,isTypingTarget(event.target),dialog,Date.now()<chord.current)
      chord.current=0
      if(!action)return
      event.preventDefault()
      if(action==='chord')chord.current=Date.now()+1200
      else if(action==='search')setPaletteOpen(true)
      else if(action==='create')setCreateOpen(true)
      else if(action==='help')setHelpOpen(true)
      else void navigate({to:action})
    }
    window.addEventListener('keydown',handler)
    return()=>window.removeEventListener('keydown',handler)
  },[paletteOpen,createOpen,helpOpen,phoneSpaceDrawer,phoneMoreOpen,timerPickerOpen,timerStopOpen,navigate])

  const mainRef = useRef<HTMLElement>(null)
  const allConnections = connectionsQuery.data?.data ?? []
  const egaTimer = egaSyncEnabled ? (overview.data?.timer ?? null) : null
  const currentProjectId = pathname.startsWith('/projects/') ? pathname.slice('/projects/'.length).split('/')[0] : undefined
  const project=useNativeProject(currentProjectId??'',Boolean(currentProjectId&&currentProjectId!=='unmapped')).data?.project
  const itemId=pathname.startsWith('/items/')?pathname.slice('/items/'.length):undefined
  const item=useItem(itemId).data?.item
  const panelItem=useItem(phone?search.item:undefined).data?.item
  // On a phone the detail replaces the list. A conversation owns the bottom
  // action area; the global quick-create button belongs to list/workspace views.
  const visibleItem=search.item?panelItem:item
  const phoneConversation=phone&&Boolean(visibleItem&&!visibleItem.retired&&(visibleItem.kind==='bot'||visibleItem.kind==='thread'))
  const entity=currentProjectId==='unmapped'?'Unmapped':project?.name??item?.title
  const crumbs=breadcrumbs(pathname,search,entity)
  const pageTitle=entity??routeTitle(pathname,search)
  const onToday = pathname === '/' || pathname === '/today'

  const phoneTabs: { id: Space | 'more'; label: string; to?: string; icon: typeof CheckSquare; badge?: number }[] = [
    { id: 'work', label: 'Work', to: SPACE_HOME.work, icon: CheckSquare },
    { id: 'money', label: 'Money', to: SPACE_HOME.money, icon: Wallet },
    { id: 'agents', label: 'Agents', to: SPACE_HOME.agents, icon: Bot, badge: needsMe },
    { id: 'more', label: 'More', icon: Menu },
  ]

  return (
    <ToastViewport position="bottomStart" maxVisible={2} inset={{ bottom: phone ? (nativeTimer ? 120 : 72) : 20, start: phone ? 0 : 4 }}>
    <div className="flex min-h-[100dvh] w-full bg-ground text-ink" data-timer-running={nativeTimer?'true':'false'}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-accent-fill focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
      >
        Skip to content
      </a>

      <aside aria-label="Workspace sidebar" className={cx("hidden min-[760px]:sticky min-[760px]:top-0 min-[760px]:flex min-[760px]:h-[100dvh] min-[760px]:shrink-0 border-r border-line",sidebarOpen?"w-[248px]":"w-14")}>
        <WorkspaceSidebar space={space} collapsed={!sidebarOpen} needsMe={needsMe} theme={theme} onToggleTheme={toggleTheme}/>
      </aside>

      {/* Right Main Column */}
      <div className="flex min-h-[100dvh] min-w-0 flex-1 flex-col">
        {/* Slim Top Bar */}
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-ground/90 px-3 pt-safe backdrop-blur-md min-[760px]:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {/* Desktop sidebar collapse toggle */}
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              className="hidden size-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-bubble/70 hover:text-ink min-[760px]:inline-flex"
            >
              {sidebarOpen ? (
                <PanelLeftClose aria-hidden="true" className="size-4" strokeWidth={1.8} />
              ) : (
                <PanelLeftOpen aria-hidden="true" className="size-4" strokeWidth={1.8} />
              )}
            </button>

            {itemId?<IconButton label="Back" onClick={()=>router.history.canGoBack()?router.history.back():void navigate({to:'/agents'})}><ArrowLeft aria-hidden="true" className="size-4"/></IconButton>:null}
            {/* Phone space-navigation switcher */}
            <button
              type="button"
              onClick={() => setPhoneSpaceDrawer(true)}
              aria-label={pageTitle + ', open ' + SPACE_LABEL[space] + ' navigation'}
              className="inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-control px-2 text-sm font-semibold text-ink hover:bg-bubble/70 min-[760px]:hidden"
            >
              <span className="truncate">{pageTitle}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" />
            </button>

            <div className="hidden min-w-0 overflow-hidden min-[760px]:flex">
              <Breadcrumbs>
                {crumbs.map((crumb,index)=><BreadcrumbItem key={index} href={crumb.href} isCurrent={index===crumbs.length-1}
                  onClick={crumb.href?(event)=>{if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();void navigate({to:crumb.href})}:undefined}>{crumb.label}</BreadcrumbItem>)}
              </Breadcrumbs>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 min-[760px]:gap-2">
              {nativeTimer ? <section aria-label="Running timer" className="hidden min-[760px]:block"><NativeTimerMark session={nativeTimer} onStop={()=>setTimerStopOpen(true)}/></section> :
              <IconButton size="sm" label="Start timer" hint={nativeTimerQuery.isError?'Timer status unavailable':'Start timer'} disabled={!nativeTimerQuery.data} onClick={()=>setTimerPickerOpen(true)}><Play aria-hidden="true" className="size-4"/></IconButton>}
            {!nativeTimer&&egaTimer?<TimerMark timer={egaTimer}/>:null}

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex h-8 items-center gap-2 rounded-control border border-line px-2.5 text-xs text-ink-soft transition-colors hover:border-line-strong hover:text-ink pointer-coarse:size-11 pointer-coarse:justify-center pointer-coarse:border-transparent pointer-coarse:px-0 min-[900px]:min-w-48"
            >
              <Search aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="sr-only min-[900px]:not-sr-only min-[900px]:flex-1 min-[900px]:text-start">Search</span>{' '}
              <kbd className="hidden rounded font-sans bg-bubble px-1.5 py-0.5 text-xs font-medium text-ink-soft min-[900px]:inline">
                {shortcutHint(clientPlatform())}
              </kbd>
            </button>

            <DataHealth connections={allConnections} coverage={overview.data?.coverage??[]} egaSyncEnabled={egaSyncEnabled} loading={connectionsQuery.isLoading} unavailable={connectionsQuery.isError} />

            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              aria-label={SPACE_CREATE_LABEL[space]}
              title={SPACE_CREATE_LABEL[space] + ' (N)'}
              className="hidden h-8 items-center gap-1 rounded-control bg-accent-fill px-2.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-fill-hover min-[760px]:inline-flex"
            >
              <Plus aria-hidden="true" className="size-3.5" strokeWidth={2.2} />
              <span className="hidden min-[1020px]:inline">{SPACE_CREATE_LABEL[space]}</span>
            </button>
          </div>
        </header>

        {/* System notices */}
        {expired ? (
          <div role="alert" className="border-b border-danger/30 bg-danger-soft px-4 py-2 text-xs text-danger">
            Your session ended.{' '}
            <button type="button" onClick={() => window.location.reload()} className="font-semibold underline">
              Sign in again
            </button>
          </div>
        ) : !reachable ? (
          <div role="status" className="border-b border-warn/30 bg-warn-soft px-4 py-2 text-xs text-warn">
            Reconnecting to Qamra…
          </div>
        ) : null}

        {/* Page Content */}
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className={cx("mx-auto w-full max-w-[1160px] flex-1 px-4 py-5 min-[760px]:px-7 min-[760px]:py-6",phoneConversation?"qamra-phone-conversation":"pb-nav")}
        >
          {children}
        </main>
      </div>

      {nativeTimer?<section aria-label="Running timer" className="qamra-phone-now-playing fixed inset-x-0 z-30 border-t border-line bg-surface shadow-float min-[760px]:hidden"><NativeTimerMark session={nativeTimer} onStop={()=>setTimerStopOpen(true)}/></section>:null}
      {/* Phone Floating Action Button (+ for current space) */}
      {!phoneConversation?<button
        type="button"
        onClick={() => setCreateOpen(true)}
        aria-label={SPACE_CREATE_LABEL[space]}
        className="qamra-phone-fab fixed right-4 z-30 flex size-[var(--phone-fab-size)] items-center justify-center rounded-full bg-accent-fill text-accent-ink shadow-float transition-transform active:scale-95 min-[760px]:hidden"
      >
        <Plus aria-hidden="true" className="size-6" strokeWidth={2.3} />
      </button>:null}

      {/* Phone Bottom 4-Tab Bar */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-surface/95 pb-safe backdrop-blur-md min-[760px]:hidden"
      >
        {phoneTabs.map(({ id, label, to, icon: Icon, badge }) => {
          if (id === 'more') {
            const active = pathname === '/activity' || pathname.startsWith('/settings')
            return (
              <button
                key={id}
                type="button"
                onClick={() => setPhoneMoreOpen(true)}
                className={cx(
                  'flex min-h-[var(--phone-nav-height)] flex-col items-center justify-center gap-0.5 text-xs font-medium',
                  active ? 'text-accent' : 'text-ink-soft',
                )}
              >
                <Icon aria-hidden="true" className="size-5" strokeWidth={active ? 2.1 : 1.75} />
                <span>{label}</span>
              </button>
            )
          }
          const active = space === id && pathname !== '/activity' && !pathname.startsWith('/settings')
          return (
            <Link
              key={id}
              to={to!}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'relative flex min-h-[var(--phone-nav-height)] flex-col items-center justify-center gap-0.5 text-xs font-medium no-underline',
                active ? 'text-accent' : 'text-ink-soft',
              )}
            >
              <span className="relative">
                <Icon aria-hidden="true" className="size-5" strokeWidth={active ? 2.1 : 1.75} />
                {badge && badge > 0 ? (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-2 flex min-w-[16px] items-center justify-center rounded-full bg-warn px-1 text-xs font-bold leading-4 tabular-nums text-ground dark:text-rail"
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                ) : null}
              </span>
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>

      <Drawer isOpen={phoneSpaceDrawer} onOpenChange={setPhoneSpaceDrawer} side="start" width={280} padding={0} label="Workspace navigation">
        <div className="flex h-full min-h-[85dvh] flex-col">
          <div className="flex items-center justify-between border-b border-line px-3 py-2"><Heading level={2}>Navigation</Heading><Button variant="quiet" size="sm" onClick={()=>setPhoneSpaceDrawer(false)} aria-label="Close navigation"><X aria-hidden="true" className="size-4"/></Button></div>
          <div className="min-h-0 flex-1"><WorkspaceSidebar space={space} needsMe={needsMe} theme={theme} onToggleTheme={toggleTheme} onNavigate={()=>setPhoneSpaceDrawer(false)}/></div>
        </div>
      </Drawer>

      {/* Phone More Drawer */}
      <Dialog.Root open={phoneMoreOpen} onOpenChange={setPhoneMoreOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] min-[760px]:hidden" />
          <Dialog.Content className="dialog-in fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-line bg-surface p-4 pb-safe text-ink shadow-overlay focus:outline-none min-[760px]:hidden">
            <div className="mb-3 flex items-center justify-between">
              <Dialog.Title className="text-sm font-semibold text-ink">More</Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close menu" className="flex size-9 items-center justify-center rounded-control text-ink-soft hover:bg-bubble">
                  <X aria-hidden="true" className="size-4" />
                </button>
              </Dialog.Close>
            </div>
            <div className="space-y-1">
              <Link to="/analytics" onClick={() => setPhoneMoreOpen(false)} className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-bubble/70">
                <ChartColumn aria-hidden="true" className="size-4 text-ink-soft" />
                Analytics
              </Link>
              <Link to="/activity" onClick={() => setPhoneMoreOpen(false)} className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-bubble/70">
                <Activity aria-hidden="true" className="size-4 text-ink-soft" />
                Activity
              </Link>
              <Link to="/settings" onClick={() => setPhoneMoreOpen(false)} className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-bubble/70">
                <Settings aria-hidden="true" className="size-4 text-ink-soft" />
                Settings
              </Link>
              <Link to="/settings/connections" onClick={() => setPhoneMoreOpen(false)} className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-bubble/70">
                <Wifi aria-hidden="true" className="size-4 text-ink-soft" />
                Connections
              </Link>
              <div className="border-t border-line pt-2">
                <Button variant="quiet" className="w-full justify-start" onClick={toggleTheme}>
                  {theme === 'dark' ? <Sun aria-hidden="true" className="size-4" /> : <Moon aria-hidden="true" className="size-4" />}
                  {theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                </Button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <AstryxDialog isOpen={helpOpen} onOpenChange={setHelpOpen} width={440}>
        <DialogHeader title="Keyboard shortcuts"/>
        <dl className="grid grid-cols-[1fr_auto] gap-3 p-3 text-sm">
          <dt>Search</dt><dd>{shortcutHint(clientPlatform())} or /</dd>
          <dt>New item</dt><dd>N</dd>
          {Object.entries(JUMP_ROUTES).map(([key,route])=><div key={key} className="contents"><dt>{route==='/'?'Today':routeTitle(route)}</dt><dd>G then {key.toUpperCase()}</dd></div>)}
          <dt>Shortcut help</dt><dd>?</dd>
        </dl>
        <Button variant="quiet" onClick={()=>setHelpOpen(false)}>Close</Button>
      </AstryxDialog>

      {/* Command Palette */}
      {paletteOpen||paletteVisited?<Suspense fallback={paletteOpen?<div role="status" className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 rounded-panel bg-surface p-3 shadow-overlay">Opening search…</div>:null}><Palette open={paletteOpen} onOpenChange={setPaletteOpen} running={Boolean(nativeTimer)} onQuickCreate={target=>{setQuickSpace(target);setCreateOpen(true)}} onTimerAction={kind=>kind==='start'?setTimerPickerOpen(true):setTimerStopOpen(true)}/></Suspense>:null}
      <TimerPickerDialog open={timerPickerOpen} onOpenChange={setTimerPickerOpen}/>
      {nativeTimer?<StopTimerDialog key={nativeTimer.id} session={nativeTimer} open={timerStopOpen} onOpenChange={setTimerStopOpen}/>:null}

      {/* Space-aware Quick Create */}
      <QuickCreateDialog
        open={createOpen}
        onOpenChange={open=>{setCreateOpen(open);if(!open)setQuickSpace(undefined)}}
        space={quickSpace??space}
        defaultProjectId={(quickSpace??space)==='work'?currentProjectId:undefined}
        viewedDay={onToday ? search.date : undefined}
      />

      <Announcer />
    </div>
    </ToastViewport>
  )
}
