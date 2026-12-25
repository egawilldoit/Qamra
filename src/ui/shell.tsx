import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Dialog } from 'radix-ui'
import {
  Activity,
  Bot,
  CalendarClock,
  CircleCheck,
  Ellipsis,
  FolderKanban,
  House,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Play,
  Settings,
  Timer,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ConnectionDto, TimerDto } from '../shared/api'
import { localDate } from '../domain/time'
import {
  useConnections,
  useOverview,
  useRevisionSync,
  useSessionExpired,
  useSettings,
  useUpdateSettings,
  applyThemePreference,
} from './lib/queries'
import type { Search } from './lib/search'
import {
  formatCount,
  formatDuration,
  formatPlanDate,
  useNow,
} from './lib/format'
import { Age } from './components/moon-phase'
import { SourceMark } from './components/state-mark'
import { Button, IconButton } from './components/button'
import { CreateButton } from './components/create'
import { Announcer, useAnnounce } from './components/live-region'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  needsCount?: boolean
}

const RAIL_NAV: readonly NavItem[] = [
  { to: '/', label: 'Overview', icon: House },
  { to: '/needs-me', label: 'Needs me', icon: Inbox, needsCount: true },
  { to: '/running', label: 'Running', icon: Play },
  { to: '/today', label: 'Today', icon: CalendarClock },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/bots', label: 'Bots', icon: Bot },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/completed', label: 'Completed', icon: CircleCheck },
  { to: '/pinned', label: 'Pinned', icon: Pin },
]

const MORE_NAV: readonly NavItem[] = [
  { to: '/needs-me', label: 'Needs me', icon: Inbox, needsCount: true },
  { to: '/running', label: 'Running', icon: Play },
  { to: '/today', label: 'Today', icon: CalendarClock },
  { to: '/bots', label: 'Bots', icon: Bot },
  { to: '/completed', label: 'Completed', icon: CircleCheck },
  { to: '/pinned', label: 'Pinned', icon: Pin },
  { to: '/settings', label: 'Settings', icon: Settings },
]

const SETTINGS_NAV: NavItem = {
  to: '/settings',
  label: 'Settings',
  icon: Settings,
}

function isActivePath(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

function RailLink({
  item,
  active,
  expanded,
  countText,
}: {
  item: NavItem
  active: boolean
  expanded: boolean
  countText?: string | null
}) {
  const Icon = item.icon
  const linkLayout = expanded
    ? 'gap-3 px-3'
    : 'justify-center gap-0 px-0 min-[1100px]:justify-start min-[1100px]:gap-3 min-[1100px]:px-3'
  const labelClass = expanded ? 'inline' : 'hidden min-[1100px]:inline'
  const countClass = expanded ? 'inline' : 'hidden min-[1100px]:inline'
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      aria-label={countText ? `${item.label}, ${countText}` : item.label}
      title={item.label}
      className={cx(
        'flex min-h-11 w-full min-w-0 items-center rounded-control text-sm font-medium no-underline transition-colors duration-[160ms] ease-out',
        linkLayout,
        active
          ? 'bg-rail-ink text-rail'
          : 'text-rail-ink hover:bg-rail-ink/10',
      )}
    >
      <Icon
        aria-hidden="true"
        className="size-[18px] shrink-0"
        strokeWidth={active ? 2 : 1.75}
      />
      <span aria-hidden="true" className={cx('min-w-0 flex-1 truncate', labelClass)}>
        {item.label}
      </span>
      {countText ? (
        <span
          aria-hidden="true"
          className={cx('shrink-0 tabular-nums text-xs', countClass)}
        >
          {countText}
        </span>
      ) : null}
    </Link>
  )
}

function TimerMark({ timer }: { timer: NonNullable<TimerDto> }) {
  const now = useNow(1000)
  // Stop the clock when the page itself has not been updated for a while.
  const fresh = timer.freshness === 'fresh' && now - timer.observedAt < 300_000
  // The running total at the source is not refreshed every minute. Derive the
  // clock from its start, and stop at the last observation once it is stale.
  const elapsed =
    timer.startedAt === null
      ? null
      : Math.max(0, Math.floor(((fresh ? now : timer.observedAt) - timer.startedAt) / 1000))

  const durationText = elapsed !== null ? formatDuration(elapsed) : null
  const stateText = fresh
    ? durationText ?? 'Running'
    : durationText
      ? `Last seen ${durationText}`
      : 'Last seen'
  const itemId = timer.itemId
  const content = (
    <>
      <Timer
        aria-hidden="true"
        className="size-3.5 shrink-0"
        strokeWidth={1.75}
      />
      {timer.title ? (
        <span className="max-w-[9rem] truncate text-ink-soft min-[760px]:max-w-[14rem]">
          {timer.title}
        </span>
      ) : null}
      <span
        className={cx(
          'tabular-nums whitespace-nowrap',
          fresh ? 'text-ink' : 'text-warn',
        )}
      >
        {stateText}
      </span>
    </>
  )

  if (itemId) {
    return (
      <Link
        to="."
        search={(previous: Search) => ({ ...previous, item: itemId })}
        resetScroll={false}
        className="inline-flex min-h-11 min-w-0 items-center gap-1.5 text-xs no-underline"
      >
        {content}
      </Link>
    )
  }

  return (
    <span className="inline-flex min-h-11 min-w-0 items-center gap-1.5 text-xs">
      {content}
    </span>
  )
}

function SourceFreshness({ connection }: { connection: ConnectionDto }) {
  const connected = connection.state === 'connected'
  return (
    <Link
      to="/settings/connections"
      className="inline-flex min-h-11 min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-ink-soft no-underline hover:text-ink"
    >
      <SourceMark source={connection.id} />
      {connected ? (
        <Age at={connection.lastSuccessAt} freshness={connection.freshness} />
      ) : (
        <span className="text-xs text-ink-soft">Not connected</span>
      )}
    </Link>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = useLocation().pathname
  const expired = useSessionExpired()
  const reachable = useRevisionSync()
  const overview = useOverview()
  const connectionsQuery = useConnections()
  const settings = useSettings()
  const now = useNow()
  const announce = useAnnounce()
  const [railExpanded, setRailExpanded] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  const connections =
    connectionsQuery.data?.data ?? overview.data?.connections ?? []
  const ownerZone = overview.data?.ownerZone ?? settings.data?.ownerZone ?? null
  const dateValue =
    overview.data?.date ?? (ownerZone ? localDate(now, ownerZone) : null)
  const dateText = dateValue ? formatPlanDate(dateValue) : null
  const timer = overview.data?.timer ?? null
  // Without a connected source there is nothing to count, not even a lower bound.
  const countText = overview.data?.connections.some((row) => row.state === 'connected')
    ? formatCount(overview.data.attention.count)
    : null

  // The stored preference follows the owner to a new browser.
  const theme = settings.data?.theme
  useEffect(() => {
    if (theme) applyThemePreference(theme)
  }, [theme])

  // A new deployment starts in UTC, which shifts "today" and "overdue". The browser
  // knows better, once. After that the choice in Settings stands.
  const updateSettings = useUpdateSettings()
  const { mutate: saveSettings } = updateSettings
  const stored = settings.data
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!stored || stored.ownerZone !== 'UTC' || stored.planningZone !== 'UTC' || !zone || zone === 'UTC') return
    try {
      if (window.localStorage.getItem('qamra-zone')) return
      window.localStorage.setItem('qamra-zone', zone)
    } catch {
      return
    }
    saveSettings({ ownerZone: zone, planningZone: zone, revision: stored.revision })
  }, [stored, saveSettings])

  const previousCountRef = useRef<string | null>(null)
  useEffect(() => {
    if (countText === null) return
    if (previousCountRef.current !== null && previousCountRef.current !== countText) {
      announce(`Needs me: ${countText}`)
    }
    previousCountRef.current = countText
  }, [countText, announce])

  if (expired) {
    return (
      <>
        <Announcer />
        <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-ground px-6 pt-safe pb-safe text-center text-ink">
          <div className="max-w-sm space-y-2">
            <p className="text-lg font-semibold text-ink">Session expired.</p>
            <p className="text-base text-ink-soft">Sign in again to continue.</p>
          </div>
          <Button onClick={() => window.location.reload()}>Sign in again</Button>
        </div>
      </>
    )
  }

  const railWidthClass = railExpanded
    ? 'min-[760px]:w-[216px]'
    : 'min-[760px]:w-16 min-[1100px]:w-[216px]'
  const brandClass = railExpanded ? 'block' : 'hidden min-[1100px]:block'
  const moreActive = MORE_NAV.some((item) => isActivePath(pathname, item.to))
  const railSettingsActive = isActivePath(pathname, SETTINGS_NAV.to)

  return (
    <div className="flex min-h-dvh bg-ground text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-base focus:font-medium focus:text-ink focus:no-underline focus:shadow-overlay"
      >
        Skip to content
      </a>

      <aside
        data-rail
        className={cx(
          'hidden shrink-0 flex-col overflow-y-auto bg-rail pt-safe pb-safe text-rail-ink transition-[width] duration-[160ms] ease-out min-[760px]:sticky min-[760px]:top-0 min-[760px]:flex min-[760px]:h-dvh',
          railWidthClass,
        )}
      >
        <div
          className={cx(
            'flex min-h-11 items-center gap-2 px-2 pt-2',
            railExpanded
              ? 'justify-between'
              : 'justify-center min-[1100px]:justify-start',
          )}
        >
          <span
            className={cx(
              'min-w-0 truncate text-base font-semibold text-rail-ink',
              brandClass,
            )}
          >
            Qamra
          </span>
          <button
            type="button"
            onClick={() => setRailExpanded((value) => !value)}
            aria-expanded={railExpanded}
            aria-label={railExpanded ? 'Collapse navigation' : 'Expand navigation'}
            title={railExpanded ? 'Collapse navigation' : 'Expand navigation'}
            className="hidden min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control text-rail-ink transition-colors duration-[160ms] ease-out hover:bg-rail-ink/10 min-[760px]:inline-flex min-[1100px]:hidden"
          >
            {railExpanded ? (
              <PanelLeftClose
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={1.75}
              />
            ) : (
              <PanelLeftOpen
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={1.75}
              />
            )}
          </button>
        </div>

        <nav
          aria-label="Primary"
          className="flex min-h-0 flex-1 flex-col gap-1 px-2 pb-2 pt-2"
        >
          {RAIL_NAV.map((item) => (
            <RailLink
              key={item.to}
              item={item}
              active={isActivePath(pathname, item.to)}
              expanded={railExpanded}
              countText={item.needsCount ? countText : null}
            />
          ))}
          <div className="mt-auto border-t border-rail-ink/15 pt-2">
            <RailLink
              item={SETTINGS_NAV}
              active={railSettingsActive}
              expanded={railExpanded}
            />
          </div>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-ground pt-safe">
          <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-4 gap-y-0 px-3 min-[760px]:px-4">
            <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-0">
              {dateText ? (
                <span className="tabular-nums whitespace-nowrap text-xs font-medium text-ink-soft">
                  {dateText}
                </span>
              ) : null}
              {timer ? <TimerMark timer={timer} /> : null}
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-0">
              {connections.map((connection) => (
                <SourceFreshness key={connection.id} connection={connection} />
              ))}
              <CreateButton />
            </div>
          </div>
        </header>

        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 px-3 py-4 pb-[calc(4.5rem_+_env(safe-area-inset-bottom))] min-[760px]:px-6 min-[760px]:py-5 min-[760px]:pb-8"
        >
          {reachable ? null : (
            <p role="alert" className="mb-4 rounded-panel bg-warn-soft px-3 py-2 text-sm">
              Qamra cannot be reached. This is the last data loaded and may be out of date.
            </p>
          )}
          {children}
        </main>
      </div>

      <nav
        data-rail
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rail-ink/15 bg-rail pb-safe text-rail-ink min-[760px]:hidden"
      >
        <ul className="grid grid-cols-4">
          <li>
            <Link
              to="/"
              aria-current={pathname === '/' ? 'page' : undefined}
              className={cx(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs no-underline transition-colors duration-[160ms] ease-out',
                pathname === '/'
                  ? 'bg-rail-ink/15 font-semibold text-rail-ink'
                  : 'text-rail-ink hover:bg-rail-ink/10',
              )}
            >
              <House aria-hidden="true" className="size-5" strokeWidth={1.75} />
              <span>Overview</span>
            </Link>
          </li>
          <li>
            <Link
              to="/projects"
              aria-current={
                isActivePath(pathname, '/projects') ? 'page' : undefined
              }
              className={cx(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs no-underline transition-colors duration-[160ms] ease-out',
                isActivePath(pathname, '/projects')
                  ? 'bg-rail-ink/15 font-semibold text-rail-ink'
                  : 'text-rail-ink hover:bg-rail-ink/10',
              )}
            >
              <FolderKanban
                aria-hidden="true"
                className="size-5"
                strokeWidth={1.75}
              />
              <span>Projects</span>
            </Link>
          </li>
          <li>
            <Link
              to="/activity"
              aria-current={
                isActivePath(pathname, '/activity') ? 'page' : undefined
              }
              className={cx(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs no-underline transition-colors duration-[160ms] ease-out',
                isActivePath(pathname, '/activity')
                  ? 'bg-rail-ink/15 font-semibold text-rail-ink'
                  : 'text-rail-ink hover:bg-rail-ink/10',
              )}
            >
              <Activity aria-hidden="true" className="size-5" strokeWidth={1.75} />
              <span>Activity</span>
            </Link>
          </li>
          <li>
            <Dialog.Root open={moreOpen} onOpenChange={setMoreOpen}>
              <Dialog.Trigger asChild>
                <button
                  type="button"
                  className={cx(
                    'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 text-xs transition-colors duration-[160ms] ease-out',
                    moreActive || moreOpen
                      ? 'bg-rail-ink/15 font-semibold text-rail-ink'
                      : 'text-rail-ink hover:bg-rail-ink/10',
                  )}
                >
                  <Ellipsis aria-hidden="true" className="size-5" strokeWidth={1.75} />
                  <span>More</span>
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60 transition-opacity duration-[160ms] ease-out data-[state=closed]:opacity-0 data-[state=open]:opacity-100 min-[760px]:hidden" />
                <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 rounded-t-panel border-t border-line bg-surface px-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))] pt-4 text-ink shadow-overlay transition-transform duration-[160ms] ease-out data-[state=closed]:translate-y-4 data-[state=open]:translate-y-0 min-[760px]:hidden">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <Dialog.Title className="text-lg font-semibold text-ink">
                      More
                    </Dialog.Title>
                    <Dialog.Close asChild>
                      <IconButton label="Close">
                        <X aria-hidden="true" className="size-4" strokeWidth={1.8} />
                      </IconButton>
                    </Dialog.Close>
                  </div>
                  <Dialog.Description className="sr-only">
                    Views and settings
                  </Dialog.Description>
                  <ul className="divide-y divide-line">
                    {MORE_NAV.map((item) => {
                      const Icon = item.icon
                      const active = isActivePath(pathname, item.to)
                      const itemCount = item.needsCount ? countText : null
                      return (
                        <li key={item.to}>
                          <Link
                            to={item.to}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => setMoreOpen(false)}
                            className={cx(
                              'flex min-h-11 items-center gap-3 py-2 text-base no-underline',
                              active
                                ? 'font-semibold text-accent'
                                : 'text-ink hover:text-accent',
                            )}
                          >
                            <Icon
                              aria-hidden="true"
                              className="size-[18px] shrink-0"
                              strokeWidth={1.75}
                            />
                            <span className="min-w-0 flex-1">{item.label}</span>
                            {itemCount ? (
                              <span className="tabular-nums text-xs text-ink-soft">
                                {itemCount}
                              </span>
                            ) : null}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </li>
        </ul>
      </nav>

      <Announcer />
    </div>
  )
}
