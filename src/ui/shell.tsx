import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Dialog } from 'radix-ui'
import { Bot, CalendarClock, House, Inbox, Menu, PanelLeftClose, PanelLeftOpen, Timer, Wallet, X } from 'lucide-react'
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
import { Button } from './components/button'
import { Palette } from './components/palette'
import { Sidebar } from './components/sidebar'
import { storeFlag, storedFlag } from './lib/flags'
import { useWideLayout } from './detail-panel'
import { CreateButton } from './components/create'
import { useEgaSync } from './components/native'
import { NativeTimerMark, useNativeTimer } from './components/timer'
import { Announcer, useAnnounce } from './components/live-region'
import { syncAppBadge } from './lib/pwa'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

const TABS = [
  { to: '/', label: 'Overview', icon: House },
  { to: '/today', label: 'Today', icon: CalendarClock },
  { to: '/money', label: 'Money', icon: Wallet },
  { to: '/needs-me', label: 'Needs me', icon: Inbox },
  { to: '/bots', label: 'Bots', icon: Bot },
] as const
const TAB = 'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs no-underline'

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
      <SourceMark source={connection.id} compact="narrow" />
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
  const nativeTimer = useNativeTimer().data?.running ?? null
  const egaSyncEnabled = useEgaSync().data?.egaSyncEnabled ?? true
  const settings = useSettings()
  const now = useNow()
  const announce = useAnnounce()
  const wide = useWideLayout()
  // Null until the owner chooses. Then the choice wins over the window width.
  const [rail, setRailState] = useState<boolean | null>(() => storedFlag('qamra-rail'))
  const setRail = (open: boolean) => {
    setRailState(open)
    storeFlag('qamra-rail', open)
  }
  const slim = !(rail ?? wide)
  const [searching, setSearching] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [pathname])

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

  const attentionValue = overview.data?.connections.some((row) => row.state === 'connected')
    ? (overview.data.attention.count.value ?? 0)
    : null
  useEffect(() => {
    syncAppBadge(expired ? 0 : attentionValue)
  }, [attentionValue, expired])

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
          'hidden h-dvh shrink-0 flex-col bg-rail pt-safe pb-safe text-rail-ink min-[760px]:sticky min-[760px]:top-0 min-[760px]:flex',
          slim ? 'w-16' : 'w-[264px]',
        )}
      >
        <div className={cx('flex min-h-14 shrink-0 items-center px-2', slim ? 'justify-center' : 'justify-between pl-4.5')}>
          {slim ? null : <span className="text-lg font-semibold">Qamra</span>}
          <button
            type="button"
            onClick={() => setRail(slim)}
            aria-expanded={!slim}
            aria-label={slim ? 'Open the sidebar' : 'Close the sidebar'}
            title={slim ? 'Open the sidebar' : 'Close the sidebar'}
            className="inline-flex size-11 items-center justify-center rounded-control text-rail-ink/80 transition-colors duration-[160ms] ease-out hover:bg-rail-ink/8 hover:text-rail-ink"
          >
            {slim ? (
              <PanelLeftOpen aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
            )}
          </button>
        </div>
        <Sidebar slim={slim} needs={countText} onSearch={() => setSearching(true)} />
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
              {nativeTimer ? (
                <NativeTimerMark session={nativeTimer} />
              ) : egaSyncEnabled && timer ? (
                <TimerMark timer={timer} />
              ) : null}
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-0">
              {connections
                .filter((connection) => connection.id !== 'ega' || egaSyncEnabled)
                .map((connection) => (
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
        aria-label="Quick"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rail-ink/15 bg-rail pb-safe text-rail-ink min-[760px]:hidden"
      >
        <ul className="grid grid-cols-6">
          {TABS.map(({ to, label, icon: Icon }) => {
            const active = to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`)
            const count = to === '/needs-me' ? countText : null
            return (
              <li key={to}>
                <Link
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  className={cx(TAB, active ? 'font-semibold text-rail-ink' : 'text-rail-ink/75')}
                >
                  <Icon aria-hidden="true" className="size-5" strokeWidth={active ? 2.2 : 1.75} />
                  <span className="max-w-full truncate">{count && overview.data?.attention.count.value ? `${label} ${overview.data.attention.count.value}` : label}</span>
                </Link>
              </li>
            )
          })}
          <li>
            <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <Dialog.Trigger asChild>
                <button type="button" className={cx(TAB, 'w-full text-rail-ink/75')}>
                  <Menu aria-hidden="true" className="size-5" strokeWidth={1.75} />
                  <span>Menu</span>
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60 min-[760px]:hidden" />
                <Dialog.Content
                  data-rail
                  aria-describedby={undefined}
                  className="fixed inset-0 z-50 flex flex-col bg-rail pt-safe pb-safe text-rail-ink outline-none min-[760px]:hidden"
                >
                  <div className="flex min-h-14 shrink-0 items-center justify-between pl-4.5 pr-2">
                    <Dialog.Title className="text-lg font-semibold">Qamra</Dialog.Title>
                    <Dialog.Close
                      aria-label="Close"
                      className="inline-flex size-11 items-center justify-center rounded-control text-rail-ink/80 hover:bg-rail-ink/8"
                    >
                      <X aria-hidden="true" className="size-5" strokeWidth={1.8} />
                    </Dialog.Close>
                  </div>
                  <Sidebar
                    needs={countText}
                    onSearch={() => {
                      setMenuOpen(false)
                      setSearching(true)
                    }}
                  />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </li>
        </ul>
      </nav>

      <Palette open={searching} onOpenChange={setSearching} />
      <Announcer />
    </div>
  )
}
