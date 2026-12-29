import { Link, useLocation } from '@tanstack/react-router'
import { Activity, CalendarClock, ChartColumn, ChevronRight, CircleCheck, House, Inbox, type LucideIcon, Search, Settings , Wallet } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import type { ItemDto } from '../../shared/api'
import { storeFlag, storedFlag } from '../lib/flags'
import { formatElapsed, useNow } from '../lib/format'
import { useBotBusy } from '../lib/bot-chat'
import { useBots, useItems, useOverview, useProjects, useUnread } from '../lib/queries'
import { Face, MOOD_LABEL, botName, moodOf } from './face'
import { NewDot } from './new-dot'
import { StateGlyph } from './state-mark'

const MAX_ROWS = 6

const isActive = (pathname: string, to: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`))

const ROW = 'flex min-h-9 w-full min-w-0 items-center rounded-control text-sm no-underline transition-colors duration-[160ms] ease-out pointer-coarse:min-h-11'
const rowTone = (active: boolean) => (active ? 'bg-rail-ink/16 font-semibold text-rail-ink' : 'text-rail-ink/85 hover:bg-rail-ink/8 hover:text-rail-ink')

function NavRow({ to, label, icon: Icon, count, slim }: {
  to: string
  label: string
  icon: LucideIcon
  count?: string | null
  slim: boolean
}) {
  const active = isActive(useLocation().pathname, to)
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      aria-label={count ? `${label}, ${count}` : label}
      title={slim ? label : undefined}
      className={`${ROW} ${rowTone(active)} ${slim ? 'min-h-11 justify-center' : 'gap-3 px-2.5'}`}
    >
      <Icon aria-hidden="true" className="size-[18px] shrink-0" strokeWidth={active ? 2.1 : 1.75} />
      {slim ? null : (
        <>
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {count ? <span className="shrink-0 text-xs tabular-nums">{count}</span> : null}
        </>
      )}
    </Link>
  )
}

function Group({ name, title, count, to, initial = true, children }: {
  name: string
  title: string
  count?: ReactNode
  to: string
  initial?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(() => storedFlag(`qamra-group-${name}`) ?? initial)
  const toggle = () => {
    setOpen(!open)
    storeFlag(`qamra-group-${name}`, !open)
  }
  return (
    <section aria-label={title}>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={open ? `Close ${title}` : `Open ${title}`}
          onClick={toggle}
          className="flex size-9 shrink-0 items-center justify-center rounded-control text-rail-ink/70 hover:bg-rail-ink/8 hover:text-rail-ink pointer-coarse:size-11"
        >
          <ChevronRight
            aria-hidden="true"
            className={`size-3.5 transition-transform duration-[160ms] ease-out ${open ? 'rotate-90' : ''}`}
          />
        </button>
        <Link
          to={to}
          className="flex min-h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-control pr-2.5 text-xs font-semibold text-rail-ink/75 no-underline hover:text-rail-ink pointer-coarse:min-h-11"
        >
          <span>{title}</span>
          {count === undefined ? null : <span className="font-normal tabular-nums">{count}</span>}
        </Link>
      </div>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </section>
  )
}

function ItemLink({ item, end }: { item: ItemDto; end?: ReactNode }) {
  const active = useLocation().pathname === `/items/${item.id}`
  return (
    <li>
      <Link
        to="/items/$id"
        params={{ id: item.id }}
        aria-current={active ? 'page' : undefined}
        title={item.title}
        className={`${ROW} ${rowTone(active)} gap-2.5 px-2.5`}
      >
        {item.kind === 'bot' ? (
          <Face name={item.title} mood={moodOf(item)} size={20} />
        ) : (
          <StateGlyph item={item} className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        {end}
      </Link>
    </li>
  )
}

function BotTile({ bot, slim }: { bot: ItemDto; slim: boolean }) {
  const active = useLocation().pathname === `/items/${bot.id}`
  const mood = moodOf(bot)
  const busy = useBotBusy(bot.id)
  const fresh = useUnread(bot.id).any
  const state = `${busy ? 'Answering you' : MOOD_LABEL[mood]}${fresh ? ', new messages' : ''}`
  return (
    <li>
      <Link
        to="/items/$id"
        params={{ id: bot.id }}
        aria-current={active ? 'page' : undefined}
        aria-label={`${botName(bot.title)}, ${state}`}
        title={`${bot.title}: ${state}`}
        className={`face-host flex flex-col items-center gap-1 rounded-control no-underline transition-colors duration-[160ms] ease-out ${rowTone(active)} ${slim ? 'min-h-11 justify-center' : 'h-full px-1 pb-1.5 pt-2'}`}
      >
        <span className="relative inline-flex">
          <Face name={bot.title} mood={mood} size={slim ? 28 : 38} busy={busy} />
          {fresh ? <NewDot className="absolute -right-1.5 -top-0.5 ring-2 ring-rail" /> : null}
        </span>
        {slim ? null : (
          <span className="line-clamp-2 w-full break-words text-center text-xs font-normal">
            {busy ? 'Answering…' : mood === 'awake' ? botName(bot.title) : `${botName(bot.title)} (${mood === 'asleep' ? 'paused' : 'problem'})`}
          </span>
        )}
      </Link>
    </li>
  )
}

function Working() {
  const now = useNow()
  const rows = useItems({ view: 'running' }).data?.pages.flatMap((page) => page.data)
  if (!rows) return null
  // Old sightings are only last known, so they stay on the Running page.
  const fresh = rows.filter((item) => item.freshness === 'fresh')
  const ids = new Set(fresh.map((item) => item.id))
  const top = fresh.filter((item) => item.parentId === null || !ids.has(item.parentId))
  return (
    <Group name="working" title="Working" count={top.length} to="/running">
      {top.length === 0 ? <p className="px-2.5 pb-1 text-xs text-rail-ink/70">Nothing is running.</p> : null}
      <ul>
        {top.slice(0, MAX_ROWS).map((item) => (
          <ItemLink
            key={item.id}
            item={item}
            end={
              item.runningSince === null ? null : (
                <span title="Since Qamra first saw this run" className="shrink-0 text-xs font-normal tabular-nums text-rail-ink/75">
                  {formatElapsed(now - item.runningSince)}
                </span>
              )
            }
          />
        ))}
      </ul>
    </Group>
  )
}

function Pinned() {
  const rows = useItems({ view: 'pinned' }).data?.pages.flatMap((page) => page.data).filter((item) => !item.retired)
  if (!rows?.length) return null
  return (
    <Group name="pinned" title="Pinned" count={rows.length} to="/pinned">
      <ul>
        {rows.slice(0, MAX_ROWS).map((item) => (
          <ItemLink key={item.id} item={item} />
        ))}
      </ul>
    </Group>
  )
}

function Projects() {
  const { pathname } = useLocation()
  const projects = (useProjects().data?.data ?? []).filter((project) => !project.archived)
  if (projects.length === 0) return null
  const size = (units: object) => Object.values(units).reduce((sum: number, value: number) => sum + value, 0)
  const busy = [...projects]
    .sort((a, b) => b.attention - a.attention || b.running - a.running || size(b.units) - size(a.units))
    .slice(0, MAX_ROWS)
  return (
    <Group name="projects" title="Projects" count={projects.length} to="/projects" initial={false}>
      <ul>
        {busy.map((project) => {
          const active = pathname === `/projects/${project.id}`
          return (
            <li key={project.id}>
              <Link
                to="/projects/$id"
                params={{ id: project.id }}
                aria-current={active ? 'page' : undefined}
                className={`${ROW} ${rowTone(active)} gap-2.5 px-2.5`}
              >
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {project.attention > 0 ? (
                  <span className="shrink-0 text-xs font-normal tabular-nums text-rail-ink/75">{project.attention} need you</span>
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </Group>
  )
}

/** The same content fills the rail and the phone menu. `slim` leaves only icons and faces. */
export function Sidebar({ slim = false, needs, onSearch }: { slim?: boolean; needs: string | null; onSearch: () => void }) {
  const bots = [...useBots()].sort((a, b) => a.title.localeCompare(b.title))
  const today = useOverview().data?.today
  return (
    <nav aria-label="Primary" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-2 pt-1">
      <div className="space-y-0.5">
        <button
          type="button"
          onClick={onSearch}
          title={slim ? 'Search' : undefined}
          aria-label="Search"
          className={`${ROW} ${rowTone(false)} ${slim ? 'min-h-11 justify-center' : 'gap-3 px-2.5'}`}
        >
          <Search aria-hidden="true" className="size-[18px] shrink-0" strokeWidth={1.75} />
          {slim ? null : (
            <>
              <span className="flex-1 text-left">Search</span>
              <kbd className="font-sans text-xs text-rail-ink/70 pointer-coarse:hidden">Ctrl K</kbd>
            </>
          )}
        </button>
        <NavRow to="/" label="Overview" icon={House} slim={slim} />
        <NavRow to="/needs-me" label="Needs me" icon={Inbox} count={needs} slim={slim} />
        <NavRow to="/today" label="Today" icon={CalendarClock} count={today?.count.value ? String(today.count.value) : null} slim={slim} />
        <NavRow to="/money" label="Money" icon={Wallet} slim={slim} />
        <NavRow to="/analytics" label="Analytics" icon={ChartColumn} slim={slim} />
      </div>
      {bots.length === 0 ? null : slim ? (
        <ul aria-label="Bots" className="space-y-0.5">
          {bots.map((bot) => (
            <BotTile key={bot.id} bot={bot} slim />
          ))}
        </ul>
      ) : (
        <Group name="bots" title="Bots" count={bots.length} to="/bots">
          <ul className="grid grid-cols-3 gap-0.5">
            {bots.map((bot) => (
              <BotTile key={bot.id} bot={bot} slim={false} />
            ))}
          </ul>
        </Group>
      )}
      {slim ? null : (
        <>
          <Working />
          <Pinned />
          <Projects />
        </>
      )}
      <div className="mt-auto space-y-0.5 border-t border-rail-ink/15 pt-2">
        <NavRow to="/activity" label="Activity" icon={Activity} slim={slim} />
        <NavRow to="/completed" label="Completed" icon={CircleCheck} slim={slim} />
        <NavRow to="/settings" label="Settings" icon={Settings} slim={slim} />
      </div>
    </nav>
  )
}
