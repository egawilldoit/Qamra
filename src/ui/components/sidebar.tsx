import { Link, useLocation } from '@tanstack/react-router'
import {
  Activity,
  Bot,
  CalendarDays,
  ChartColumn,
  CheckSquare,
  ChevronRight,
  CircleCheck,
  Inbox,
  Layers,
  type LucideIcon,
  Moon,
  OctagonAlert,
  PieChart,
  Pin,
  PinOff,
  Receipt,
  Search,
  Settings,
  Star,
  Sun,
  Wallet,
  CalendarCheck2,
  LayoutDashboard,
  Cpu,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import type { ItemDto } from '../../shared/api'
import { useBotBusy } from '../lib/bot-chat'
import { storeFlag, storedFlag, useSharedIds } from '../lib/flags'
import { formatElapsed, useNow } from '../lib/format'
import { useItems, useOverview, useProjects, useUnread } from '../lib/queries'
import { useAppSearch } from '../lib/search'
import { SPACE_HOME, type MoneySection, type Space } from '../lib/spaces'
import { useMoneySummary } from '../lib/money-summary'
import { Face, MOOD_LABEL, botName, moodOf } from './face'
import { useNativeProjects } from './native'
import { NewDot } from './new-dot'
import { StateGlyph } from './state-mark'
import { useNativeTaskCounts } from './work-tasks'
import { SkeletonRows } from './states'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { IconButton } from './button'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'

const MAX_AGENT_ROWS = 6
const MAX_SIDEBAR_PROJECTS = 8

const ROW =
  'flex min-h-8 w-full min-w-0 items-center rounded-control text-sm no-underline transition-colors duration-150 ease-out pointer-coarse:min-h-11'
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
function SpaceRail({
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
            <Tooltip key={id} content={label} placement="end"><Link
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
                  className="absolute -top-0.5 -right-0.5 flex min-w-[17px] items-center justify-center rounded-full bg-warn px-1 text-[10px] font-bold leading-[17px] tabular-nums text-ground dark:text-rail"
                >
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </Link></Tooltip>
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

function WorkSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useLocation().pathname
  const search = useAppSearch()
  const counts = useNativeTaskCounts().data
  const lists: { to: string; label: string; icon: LucideIcon; count?: number; iconClass?: string; active?: boolean }[] = [
    { to: '/', label: 'Today', icon: Star, iconClass: 'text-warn', count: counts?.today, active: pathname === '/' || pathname === '/today' },
    { to: '/inbox', label: 'Inbox', icon: Inbox, count: counts?.inbox },
    { to: '/upcoming', label: 'Upcoming', icon: CalendarDays, count: counts?.upcoming },
    { to: '/anytime', label: 'Anytime', icon: Layers, count: counts?.anytime },
    { to: '/someday', label: 'Someday', icon: Moon, count: counts?.someday },
    { to: '/blocked', label: 'Blocked', icon: OctagonAlert, count: counts?.blocked, ...(counts?.blocked ? { iconClass: 'text-danger' } : {}) },
    { to: '/done', label: 'Done', icon: CircleCheck },
  ]
  return (
    <Stack gap={0.5}>
      {lists.map(({ active, ...list }) => <SpaceNavRow key={list.to} {...list} active={active ?? pathname === list.to} onNavigate={onNavigate} />)}
      <SpaceNavRow to="/analytics" search={{ tab: 'work' }} label="Work analytics" icon={ChartColumn} active={pathname === '/analytics' && search.tab !== 'money'} onNavigate={onNavigate} />
    </Stack>
  )
}

/** Only projects worth a click: pinned, visited lately, or holding open tasks. The rest is one link away. */
function ProjectSidebar({onNavigate}:{onNavigate?:()=>void}) {
  const pathname=useLocation().pathname
  const projectsQuery=useNativeProjects()
  const projects = projectsQuery.data?.data ?? []
  const unmapped = useProjects().data?.unmapped
  const hasUnmapped = Boolean(
    unmapped && (Object.keys(unmapped.units).length > 0 || unmapped.attention > 0 || unmapped.running > 0),
  )
  const [filter, setFilter] = useState('')
  const [finding, setFinding] = useState(false)
  const [pins,setPins]=useSharedIds('qamra-project-pins')
  const [recent,setRecent]=useSharedIds('qamra-project-recents')
  useEffect(()=>{
    const id=pathname.startsWith('/projects/')?pathname.slice('/projects/'.length):null
    if(id&&id!=='unmapped'){setRecent(old=>{if(old[0]===id)return old;const next=[id,...old.filter(x=>x!==id)].slice(0,25);return next})}
  },[pathname,setRecent])
  const togglePin=(id:string)=>setPins(old=>{const next=old.includes(id)?old.filter(x=>x!==id):[id,...old];return next})
  const term = finding ? filter.trim().toLowerCase() : ''

  const live = useMemo(() => projects.filter((p) => !p.archived && !p.isInbox && p.status !== 'done' && p.status !== 'archived'), [projects])
  const shown = useMemo(() => {
    const fresh = recent.slice(0, 4)
    const list = term ? live.filter((p) => p.name.toLowerCase().includes(term)) : live.filter((p) => pins.includes(p.id) || fresh.includes(p.id) || p.tasks.open > 0)
    const rank=(id:string,ids:string[])=>{const i=ids.indexOf(id);return i<0?ids.length:i}
    // Recents hold their places by open work, so the list does not reshuffle on every visit.
    return [...list].sort((a,b)=>rank(a.id,pins)-rank(b.id,pins)||Number(fresh.includes(b.id))-Number(fresh.includes(a.id))||b.tasks.open-a.tasks.open||a.name.localeCompare(b.name)).slice(0, MAX_SIDEBAR_PROJECTS)
  }, [live, term, pins, recent])

  return (
    <section aria-label="Projects" className="mt-4 border-t border-line pt-3">
      <Stack gap={1}>
        <Stack direction="horizontal" align="center" justify="between" className="ps-2.5">
          <Text size="sm" weight="semibold">Projects</Text>
          <IconButton size="sm" label={finding ? 'Close project filter' : 'Find a project'} aria-expanded={finding} onClick={() => { setFinding((v) => !v); setFilter('') }}>
            {finding ? <X aria-hidden="true" className="size-3.5" /> : <Search aria-hidden="true" className="size-3.5" />}
          </IconButton>
        </Stack>
        {finding ? <TextInput type="search" hasAutoFocus value={filter} onChange={setFilter} label="Filter projects" isLabelHidden placeholder="Filter projects" width="100%"/> : null}
        <ul className="space-y-0.5">
          {shown.map((p) => {
            const active = pathname === '/projects/' + p.id
            const pinned = pins.includes(p.id)
            return (
              <li key={p.id} className="group/project relative flex items-center">
                <Link
                  to="/projects/$id"
                  params={{ id: p.id }}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  title={p.name}
                  className={ROW + ' ' + rowTone(active) + ' gap-2 px-2.5 pointer-coarse:pe-12'}
                >
                  {pinned ? <Pin aria-hidden="true" className="size-3 shrink-0 fill-accent text-accent" /> : null}
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {p.tasks.open > 0 ? <span className="shrink-0 text-xs font-medium tabular-nums transition-opacity duration-150 group-hover/project:opacity-0 group-has-[button:focus-visible]/project:opacity-0 pointer-coarse:opacity-100!">{p.tasks.open}<span className="sr-only"> open</span></span> : null}
                </Link>
                <IconButton size="sm" label={(pinned ? 'Unpin ' : 'Pin ') + p.name} hint={pinned ? 'Unpin' : 'Pin to the top'} onClick={() => togglePin(p.id)}
                  className="absolute end-0 opacity-0 transition-opacity duration-150 group-hover/project:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100">
                  {pinned ? <PinOff aria-hidden="true" className="size-3.5" /> : <Pin aria-hidden="true" className="size-3.5" />}
                </IconButton>
              </li>
            )
          })}
        </ul>
        {projectsQuery.isPending ? <SkeletonRows rows={3}/> : shown.length === 0 ? (
          <Text size="xsm" color="secondary" className="px-2.5 py-1">{term ? 'No matching projects.' : 'No project has open work.'}</Text>
        ) : null}
        {hasUnmapped && !term ? (
          <Link to="/projects/$id" params={{ id: 'unmapped' }} onClick={onNavigate} aria-current={pathname === '/projects/unmapped' ? 'page' : undefined}
            className={ROW + ' ' + rowTone(pathname === '/projects/unmapped') + ' px-2.5'}>Unmapped</Link>
        ) : null}
        <Link to="/projects" onClick={onNavigate} aria-current={pathname === '/projects' ? 'page' : undefined} className={ROW + ' ' + rowTone(pathname === '/projects') + ' px-2.5'}>
          {'All projects' + (live.length > 0 ? ' (' + live.length + ')' : '')}
        </Link>
      </Stack>
    </section>
  )
}

/** The three spaces side by side. Marked by an underline of light, so the page below keeps the only filled row. */
function SpaceSwitch({ space, needsMe, onNavigate }: { space: Space | null; needsMe: number; onNavigate?: () => void }) {
  const spaces = [{ id: 'work', label: 'Work', icon: CheckSquare }, { id: 'money', label: 'Money', icon: Wallet }, { id: 'agents', label: 'Agents', icon: Bot }] as const
  return <ul className="grid shrink-0 grid-cols-3 gap-1 rounded-panel bg-bubble/70 p-1">
    {spaces.map(({ id, label, icon: Icon }) => {
      const active = space === id
      const count = id === 'agents' ? needsMe : 0
      return <li key={id}><Link to={SPACE_HOME[id]} onClick={onNavigate} aria-current={active ? 'location' : undefined} aria-label={count ? label + ' ' + count : label}
        className={'relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-control text-xs no-underline transition-colors duration-150 ' + (active ? 'bg-ground font-semibold text-ink shadow-xs' : 'text-ink-soft hover:text-ink')}>
        <Icon aria-hidden="true" className={'size-4 ' + (active ? 'text-accent' : '')} strokeWidth={active ? 2.1 : 1.75} />
        {label}
        {count ? <span aria-hidden="true" className="absolute top-0.5 end-1.5 rounded-full bg-warn px-1 text-[10px] leading-4 font-bold tabular-nums text-ground">{count > 99 ? '99+' : count}</span> : null}
      </Link></li>
    })}
  </ul>
}

function MoneySidebar({ onNavigate }: { onNavigate?: () => void }) {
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

function AgentsSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useLocation().pathname
  const overview = useOverview().data
  const botsQuery=useItems({view:'all',source:'hermes',kind:'bot'})
  const bots=botsQuery.data?.pages.flatMap(page=>page.data)??[]
  const needsMe = useItems({ view: 'attention', limit: MAX_AGENT_ROWS })
  const pinned = useItems({ view: 'pinned', limit: MAX_AGENT_ROWS })
  const running = useItems({ view: 'running', limit: MAX_AGENT_ROWS })
  const needsRows = needsMe.data?.pages[0]?.data ?? []
  const pinnedRows = pinned.data?.pages[0]?.data ?? []
  const runningRows = running.data?.pages[0]?.data ?? []
  const now = useNow(15_000)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex min-h-7 items-center px-1">
        <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">Bots</span>
      </div>

      {/* Bench-inspired bots grid at the top */}
      {botsQuery.isPending ? <SkeletonRows rows={2}/> : botsQuery.isError && !bots.length ? <p className="text-xs text-ink-soft">Bots could not be loaded.</p> : bots.length > 0 ? (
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
            <p className="px-2.5 py-1 text-xs text-ink-soft">{needsMe.isPending?"Checking…":overview?.attention.count.exact?"All clear.":"No known alerts."}</p>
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
        <SpaceNavRow
          to="/completed"
          label="Completed runs"
          icon={CircleCheck}
          active={pathname === '/completed'}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  )
}

export function WorkspaceSidebar({space,collapsed=false,needsMe,theme,onToggleTheme,onNavigate}:{
  space:Space;collapsed?:boolean;needsMe:number;theme:'light'|'dark';onToggleTheme:()=>void;onNavigate?:()=>void
}){
  const pathname=useLocation().pathname
  if(collapsed)return <SpaceRail space={space} needsMe={needsMe} theme={theme} onToggleTheme={onToggleTheme}/>
  return <nav aria-label="Workspace navigation" className="flex h-full min-h-0 w-full flex-col bg-sidebar p-3 text-ink">
    <SpaceSwitch space={pathname.startsWith('/settings')||pathname==='/activity'?null:space} needsMe={needsMe} onNavigate={onNavigate}/>
    <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-3">
      {space==='work'?<><WorkSidebar onNavigate={onNavigate}/><ProjectSidebar onNavigate={onNavigate}/></>:space==='money'?<MoneySidebar onNavigate={onNavigate}/>:<><AgentsSidebar onNavigate={onNavigate}/><ProjectSidebar onNavigate={onNavigate}/></>}
    </div>
    <Stack direction="horizontal" align="center" gap={0.5} className="shrink-0 border-t border-line pt-2">
      <SpaceNavRow to="/settings" label="Settings" icon={Settings} active={pathname.startsWith('/settings')} onNavigate={onNavigate}/>
      <Tooltip content="Activity" touchTrigger="none"><Link to="/activity" onClick={onNavigate} aria-label="Activity" aria-current={pathname==='/activity'?'page':undefined} className={'inline-flex size-8 shrink-0 items-center justify-center rounded-control transition-colors duration-150 pointer-coarse:size-11 '+rowTone(pathname==='/activity')}><Activity aria-hidden="true" className="size-4" strokeWidth={1.75}/></Link></Tooltip>
      <IconButton size="sm" label={theme==='dark'?'Light theme':'Dark theme'} onClick={onToggleTheme}>{theme==='dark'?<Sun aria-hidden="true" className="size-4"/>:<Moon aria-hidden="true" className="size-4"/>}</IconButton>
    </Stack>
  </nav>
}
