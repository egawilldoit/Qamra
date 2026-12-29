import { Link, useLocation } from '@tanstack/react-router'
import {
  Activity,
  Bot,
  CalendarDays,
  ChartColumn,
  CheckSquare,
  ChevronRight,
  CircleCheck,
  FolderKanban,
  Inbox,
  Layers,
  type LucideIcon,
  Moon,
  OctagonAlert,
  PieChart,
  Pin,
  Plus,
  Receipt,
  Search,
  Settings,
  Star,
  Sun,
  Wallet,
  CalendarCheck2,
  LayoutDashboard,
  Cpu,
} from 'lucide-react'
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { ItemDto } from '../../shared/api'
import { useBotBusy } from '../lib/bot-chat'
import { storeFlag, storedFlag } from '../lib/flags'
import { formatElapsed, useNow } from '../lib/format'
import { useBots, useItems, useOverview, useUnread } from '../lib/queries'
import { useAppSearch } from '../lib/search'
import { SPACE_CREATE_LABEL, SPACE_HOME, type MoneySection, type Space } from '../lib/spaces'
import { useMoneySummary } from '../lib/money-summary'
import { Face, MOOD_LABEL, botName, moodOf } from './face'
import { useNativeProjects } from './native'
import { NewDot } from './new-dot'
import { StateGlyph } from './state-mark'
import { useNativeTaskCounts } from './work-tasks'

const MAX_AGENT_ROWS = 6
const MAX_SIDEBAR_PROJECTS = 8

const ROW =
  'flex min-h-9 w-full min-w-0 items-center rounded-control text-[13.5px] no-underline transition-colors duration-150 ease-out pointer-coarse:min-h-11'
const rowTone = (active: boolean) =>
  active
    ? 'bg-accent-soft/80 font-semibold text-ink'
    : 'text-ink-soft hover:bg-bubble/70 hover:text-ink'

function SpaceNavRow({
  to,
  search,
  label,
  icon: Icon,
  iconClass,
  count,
  active,
  onNavigate,
}: {
  to: string
  search?: Record<string, string>
  label: string
  icon: LucideIcon
  iconClass?: string
  count?: number | string | null
  active: boolean
  onNavigate?: () => void
}) {
  const showCount = count !== undefined && count !== null && count !== 0 && count !== '0'
  return (
    <Link
      to={to}
      search={search}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-label={showCount ? label + ', ' + count : label}
      className={ROW + ' ' + rowTone(active) + ' gap-2.5 px-2.5'}
    >
      <Icon
        aria-hidden="true"
        className={'size-4 shrink-0 ' + (iconClass ?? (active ? 'text-accent' : 'text-ink-soft'))}
        strokeWidth={active ? 2.1 : 1.75}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {showCount ? (
        <span className="shrink-0 text-xs font-medium tabular-nums text-ink-soft">
          {count}
        </span>
      ) : null}
    </Link>
  )
}

/** Far-left desktop icon rail that switches between Work, Money, and Agents. */
export function SpaceRail({
  space,
  needsMe,
  theme,
  onToggleTheme,
}: {
  space: Space
  needsMe: number
  theme: 'light' | 'dark'
  onToggleTheme: () => void
}) {
  const pathname = useLocation().pathname
  const spaces: { id: Space; label: string; icon: LucideIcon; badge?: number }[] = [
    { id: 'work', label: 'Work', icon: CheckSquare },
    { id: 'money', label: 'Money', icon: Wallet },
    { id: 'agents', label: 'Agents', icon: Bot, badge: needsMe },
  ]

  return (
    <nav
      data-rail=""
      aria-label="Spaces"
      className="flex h-full w-14 shrink-0 flex-col items-center justify-between border-r border-white/8 bg-rail py-3 text-rail-ink select-none"
    >
      <div className="flex w-full flex-col items-center gap-2">
        <Link
          to="/"
          aria-label="Qamra home"
          title="Qamra"
          className="mb-1 flex size-9 items-center justify-center rounded-control text-rail-ink no-underline transition-colors hover:bg-rail-ink/10"
        >
          <span
            aria-hidden="true"
            className="flex size-7 items-center justify-center rounded-full border border-rail-ink/35 bg-rail-ink/10 text-xs font-bold tracking-tight"
          >
            Q
          </span>
        </Link>

        {spaces.map(({ id, label, icon: Icon, badge }) => {
          const active = space === id && !pathname.startsWith('/settings') && pathname !== '/activity'
          return (
            <Link
              key={id}
              to={SPACE_HOME[id]}
              aria-current={active ? 'page' : undefined}
              aria-label={badge && badge > 0 ? label + ', ' + badge + ' need you' : label}
              title={label}
              className={
                'relative flex size-10 items-center justify-center rounded-control no-underline transition-all duration-150 ' +
                (active
                  ? 'bg-rail-ink/16 text-rail-ink shadow-xs'
                  : 'text-rail-ink/65 hover:bg-rail-ink/10 hover:text-rail-ink')
              }
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute -left-2 top-2 bottom-2 w-[3px] rounded-r-full bg-accent"
                />
              ) : null}
              <Icon aria-hidden="true" className="size-[19px]" strokeWidth={active ? 2.1 : 1.75} />
              {badge && badge > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 flex min-w-[17px] items-center justify-center rounded-full bg-warn px-1 text-[10px] font-bold leading-[17px] tabular-nums text-rail"
                >
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </Link>
          )
        })}
      </div>

      <div className="flex w-full flex-col items-center gap-1.5">
        <Link
          to="/activity"
          aria-current={pathname === '/activity' ? 'page' : undefined}
          aria-label="Activity"
          title="Activity"
          className={
            'flex size-10 items-center justify-center rounded-control no-underline transition-colors ' +
            (pathname === '/activity'
              ? 'bg-rail-ink/16 text-rail-ink'
              : 'text-rail-ink/65 hover:bg-rail-ink/10 hover:text-rail-ink')
          }
        >
          <Activity aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
        </Link>
        <Link
          to="/settings"
          aria-current={pathname.startsWith('/settings') ? 'page' : undefined}
          aria-label="Settings"
          title="Settings"
          className={
            'flex size-10 items-center justify-center rounded-control no-underline transition-colors ' +
            (pathname.startsWith('/settings')
              ? 'bg-rail-ink/16 text-rail-ink'
              : 'text-rail-ink/65 hover:bg-rail-ink/10 hover:text-rail-ink')
          }
        >
          <Settings aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
        </Link>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          className="flex size-10 items-center justify-center rounded-control text-rail-ink/65 transition-colors hover:bg-rail-ink/10 hover:text-rail-ink"
        >
          {theme === 'dark' ? (
            <Sun aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
          ) : (
            <Moon aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
          )}
        </button>
      </div>
    </nav>
  )
}

function WorkSidebar({ onCreate, onNavigate }: { onCreate: () => void; onNavigate?: () => void }) {
  const pathname = useLocation().pathname
  const search = useAppSearch()
  const counts = useNativeTaskCounts().data
  const projects = useNativeProjects().data?.data ?? []
  const [filter, setFilter] = useState('')

  const activeProjects = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const list = projects.filter((p) => !p.archived && !p.isInbox && p.status !== 'done' && p.status !== 'archived')
    const filtered = q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list
    return [...filtered].sort((a, b) => b.tasks.open - a.tasks.open || b.trackedSeconds - a.trackedSeconds || a.name.localeCompare(b.name))
  }, [projects, filter])

  const totalActiveProjects = useMemo(
    () => projects.filter((p) => !p.archived && !p.isInbox && p.status !== 'done' && p.status !== 'archived').length,
    [projects],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">Work</span>
        <button
          type="button"
          onClick={onCreate}
          aria-label="New task"
          title="New task (N)"
          className="inline-flex size-7 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-bubble hover:text-ink"
        >
          <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
        </button>
      </div>

      <div className="space-y-0.5">
        <SpaceNavRow
          to="/inbox"
          label="Inbox"
          icon={Inbox}
          iconClass="text-accent"
          count={counts?.inbox}
          active={pathname === '/inbox'}
          onNavigate={onNavigate}
        />
        <SpaceNavRow
          to="/"
          label="Today"
          icon={Star}
          iconClass="text-warn"
          count={counts?.today}
          active={pathname === '/' || pathname === '/today'}
          onNavigate={onNavigate}
        />
        <SpaceNavRow
          to="/upcoming"
          label="Upcoming"
          icon={CalendarDays}
          iconClass="text-danger"
          count={counts?.upcoming}
          active={pathname === '/upcoming'}
          onNavigate={onNavigate}
        />
        <SpaceNavRow
          to="/anytime"
          label="Anytime"
          icon={Layers}
          iconClass="text-accent"
          count={counts?.anytime}
          active={pathname === '/anytime'}
          onNavigate={onNavigate}
        />
        <SpaceNavRow
          to="/blocked"
          label="Blocked"
          icon={OctagonAlert}
          iconClass="text-danger"
          count={counts?.blocked}
          active={pathname === '/blocked'}
          onNavigate={onNavigate}
        />
        <SpaceNavRow
          to="/done"
          label="Done"
          icon={CircleCheck}
          iconClass="text-ok"
          count={counts?.done}
          active={pathname === '/done' || pathname === '/completed'}
          onNavigate={onNavigate}
        />
      </div>

      <div className="border-t border-line pt-2.5">
        <SpaceNavRow
          to="/analytics"
          search={{ tab: 'work' }}
          label="Work analytics"
          icon={ChartColumn}
          active={pathname === '/analytics' && search.tab !== 'money'}
          onNavigate={onNavigate}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-line pt-2.5">
        <div className="flex items-center justify-between px-1">
          <Link
            to="/projects"
            onClick={onNavigate}
            className="text-xs font-semibold tracking-wide text-ink-soft uppercase no-underline hover:text-ink"
          >
            Projects {totalActiveProjects > 0 ? '(' + totalActiveProjects + ')' : ''}
          </Link>
          <Link
            to="/projects"
            onClick={onNavigate}
            className="text-xs font-medium text-accent no-underline hover:underline"
          >
            All
          </Link>
        </div>

        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-soft" />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter projects…"
            aria-label="Filter projects"
            className="h-8 w-full rounded-control border border-line bg-surface/80 pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-soft focus:border-accent focus:bg-surface focus:outline-none"
          />
        </div>

        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
          {activeProjects.slice(0, MAX_SIDEBAR_PROJECTS).map((p) => {
            const active = pathname === '/projects/' + p.id
            return (
              <li key={p.id}>
                <Link
                  to="/projects/$id"
                  params={{ id: p.id }}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  title={p.name}
                  className={ROW + ' ' + rowTone(active) + ' gap-2.5 px-2.5'}
                >
                  <FolderKanban aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" strokeWidth={1.8} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {p.tasks.open > 0 ? (
                    <span className="shrink-0 text-xs tabular-nums text-ink-soft">{p.tasks.open}</span>
                  ) : null}
                </Link>
              </li>
            )
          })}
          {activeProjects.length === 0 ? (
            <li className="px-2.5 py-2 text-xs text-ink-soft">
              {filter.trim() ? 'No matching projects.' : 'No active projects yet.'}
            </li>
          ) : null}
          {activeProjects.length > MAX_SIDEBAR_PROJECTS ? (
            <li>
              <Link
                to="/projects"
                onClick={onNavigate}
                className="flex min-h-8 items-center px-2.5 text-xs font-medium text-ink-soft no-underline hover:text-ink"
              >
                See all {activeProjects.length} projects →
              </Link>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  )
}

function MoneySidebar({ onCreate, onNavigate }: { onCreate: () => void; onNavigate?: () => void }) {
  const pathname = useLocation().pathname
  const search = useAppSearch()
  const summary = useMoneySummary().data
  const pendingBills = summary?.hasPeriod ? summary.pendingObligations.count : 0
  const currentSection: MoneySection = pathname === '/money' ? (search.section ?? 'overview') : 'overview'

  const items: { section: MoneySection; label: string; icon: LucideIcon; count?: number }[] = [
    { section: 'overview', label: 'Overview', icon: LayoutDashboard },
    { section: 'movements', label: 'Spending', icon: Receipt },
    { section: 'obligations', label: 'Bills', icon: CalendarCheck2, count: pendingBills },
    { section: 'budget', label: 'Budget', icon: PieChart },
    { section: 'close', label: 'Close month', icon: CircleCheck },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">Money</span>
        <button
          type="button"
          onClick={onCreate}
          aria-label="Add expense"
          title="Add expense (N)"
          className="inline-flex size-7 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-bubble hover:text-ink"
        >
          <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
        </button>
      </div>

      <div className="space-y-0.5">
        {items.map(({ section, label, icon, count }) => (
          <SpaceNavRow
            key={section}
            to="/money"
            search={section === 'overview' ? undefined : { section }}
            label={label}
            icon={icon}
            count={count}
            active={pathname === '/money' && currentSection === section}
            onNavigate={onNavigate}
          />
        ))}
      </div>

      <div className="border-t border-line pt-2.5">
        <SpaceNavRow
          to="/analytics"
          search={{ tab: 'money' }}
          label="Money analytics"
          icon={ChartColumn}
          active={pathname === '/analytics' && search.tab === 'money'}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  )
}

function AgentGroup({
  name,
  title,
  count,
  to,
  initial = true,
  children,
}: {
  name: string
  title: string
  count?: number
  to: string
  initial?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(() => storedFlag('qamra-agent-group-' + name) ?? initial)
  const toggle = () => {
    setOpen(!open)
    storeFlag('qamra-agent-group-' + name, !open)
  }
  return (
    <section aria-label={title} className="space-y-0.5">
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={open ? 'Close ' + title : 'Open ' + title}
          onClick={toggle}
          className="flex size-7 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-bubble/70 hover:text-ink"
        >
          <ChevronRight
            aria-hidden="true"
            className={'size-3.5 transition-transform duration-150 ' + (open ? 'rotate-90' : '')}
          />
        </button>
        <Link
          to={to}
          className="flex min-h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded-control pr-2 text-xs font-semibold text-ink-soft no-underline hover:text-ink"
        >
          <span>{title}</span>
          {count !== undefined ? <span className="font-normal tabular-nums">{count}</span> : null}
        </Link>
      </div>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </section>
  )
}

function AgentBotTile({ bot, onNavigate }: { bot: ItemDto; onNavigate?: () => void }) {
  const active = useLocation().pathname === '/items/' + bot.id
  const mood = moodOf(bot)
  const busy = useBotBusy(bot.id)
  const fresh = useUnread(bot.id).any
  const state = (busy ? 'Answering you' : MOOD_LABEL[mood]) + (fresh ? ', new messages' : '')

  return (
    <Link
      to="/items/$id"
      params={{ id: bot.id }}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-label={botName(bot.title) + ', ' + state}
      title={botName(bot.title) + ' — ' + state}
      className={
        'face-host relative flex flex-col items-center gap-1 rounded-panel border px-1.5 py-2 text-center no-underline transition-all duration-150 ' +
        (active
          ? 'border-line-strong bg-surface text-ink shadow-xs'
          : 'border-transparent text-ink-soft hover:border-line hover:bg-surface/60 hover:text-ink')
      }
    >
      <Face name={bot.title} mood={mood} size={28} busy={busy} />
      <span className="w-full truncate text-[11px] font-medium leading-tight">{botName(bot.title)}</span>
      {fresh ? <NewDot className="absolute top-1.5 right-1.5" /> : null}
    </Link>
  )
}

function AgentItemRow({ item, end, onNavigate }: { item: ItemDto; end?: ReactNode; onNavigate?: () => void }) {
  const active = useLocation().pathname === '/items/' + item.id
  return (
    <li>
      <Link
        to="/items/$id"
        params={{ id: item.id }}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        title={item.title}
        className={ROW + ' ' + rowTone(active) + ' gap-2 px-2.5'}
      >
        {item.kind === 'bot' ? (
          <Face name={item.title} mood={moodOf(item)} size={18} />
        ) : (
          <StateGlyph item={item} className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        {end}
      </Link>
    </li>
  )
}

function AgentsSidebar({ onCreate, onNavigate }: { onCreate: () => void; onNavigate?: () => void }) {
  const pathname = useLocation().pathname
  const overview = useOverview().data
  const bots = useBots()
  const needsMe = useItems({ view: 'attention', limit: MAX_AGENT_ROWS })
  const pinned = useItems({ view: 'pinned', limit: MAX_AGENT_ROWS })
  const running = useItems({ view: 'running', limit: MAX_AGENT_ROWS })
  const needsRows = needsMe.data?.pages[0]?.data ?? []
  const pinnedRows = pinned.data?.pages[0]?.data ?? []
  const runningRows = running.data?.pages[0]?.data ?? []
  const now = useNow(15_000)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">Sessions</span>
        <button
          type="button"
          onClick={onCreate}
          aria-label={SPACE_CREATE_LABEL.agents}
          title="New thread (N)"
          className="inline-flex size-7 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-bubble hover:text-ink"
        >
          <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
        </button>
      </div>

      {/* Bench-inspired bots grid at the top */}
      {bots.length > 0 ? (
        <div className="grid grid-cols-3 gap-1.5">
          {bots.slice(0, 9).map((bot) => (
            <AgentBotTile key={bot.id} bot={bot} onNavigate={onNavigate} />
          ))}
        </div>
      ) : (
        <Link
          to="/bots"
          onClick={onNavigate}
          className="flex items-center gap-2 rounded-panel border border-dashed border-line px-3 py-2.5 text-xs text-ink-soft no-underline hover:border-line-strong hover:text-ink"
        >
          <Cpu aria-hidden="true" className="size-4 shrink-0" />
          <span>No bots connected yet</span>
        </Link>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        <AgentGroup name="needs" title="Needs me" count={overview?.attention.count.value ?? needsRows.length} to="/needs-me">
          {needsRows.length > 0 ? (
            <ul className="space-y-0.5">
              {needsRows.map((item) => (
                <AgentItemRow
                  key={item.id}
                  item={item}
                  onNavigate={onNavigate}
                  end={<span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warn" />}
                />
              ))}
            </ul>
          ) : (
            <p className="px-2.5 py-1 text-xs text-ink-soft">All clear.</p>
          )}
        </AgentGroup>

        <AgentGroup name="pinned" title="Pinned" count={pinnedRows.length} to="/pinned" initial={pinnedRows.length > 0}>
          {pinnedRows.length > 0 ? (
            <ul className="space-y-0.5">
              {pinnedRows.map((item) => (
                <AgentItemRow
                  key={item.id}
                  item={item}
                  onNavigate={onNavigate}
                  end={<Pin aria-hidden="true" className="size-3 shrink-0 text-ink-soft" />}
                />
              ))}
            </ul>
          ) : (
            <p className="px-2.5 py-1 text-xs text-ink-soft">Nothing pinned.</p>
          )}
        </AgentGroup>

        <AgentGroup name="working" title="Working" count={overview?.running.count.value ?? runningRows.length} to="/running">
          {runningRows.length > 0 ? (
            <ul className="space-y-0.5">
              {runningRows.map((item) => (
                <AgentItemRow
                  key={item.id}
                  item={item}
                  onNavigate={onNavigate}
                  end={
                    item.runningSince ? (
                      <span className="shrink-0 text-[11px] tabular-nums text-ink-soft">
                        {formatElapsed(Math.max(0, now - item.runningSince))}
                      </span>
                    ) : null
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="px-2.5 py-1 text-xs text-ink-soft">Nothing running.</p>
          )}
        </AgentGroup>
      </div>

      <div className="border-t border-line pt-2">
        <SpaceNavRow
          to="/bots"
          label="All bots & jobs"
          icon={Bot}
          active={pathname === '/bots'}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  )
}

export function SpaceSidebar({
  space,
  onCreate,
  onNavigate,
}: {
  space: Space
  onCreate: () => void
  onNavigate?: () => void
}) {
  return (
    <div className="flex h-full w-full flex-col bg-sidebar p-3 text-ink select-none">
      {space === 'work' ? (
        <WorkSidebar onCreate={onCreate} onNavigate={onNavigate} />
      ) : space === 'money' ? (
        <MoneySidebar onCreate={onCreate} onNavigate={onNavigate} />
      ) : (
        <AgentsSidebar onCreate={onCreate} onNavigate={onNavigate} />
      )}
    </div>
  )
}
