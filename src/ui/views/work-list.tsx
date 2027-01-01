import { CalendarDays, CircleCheck, Inbox, Layers, Moon, type LucideIcon, OctagonAlert, Search } from 'lucide-react'
import { useState } from 'react'
import { formatWeekdayDate,useNow } from '../lib/format'
import { addDays, localDate } from '../../domain/time'
import { Button } from '../components/button'
import { EventList, useCalendarEvents } from '../components/calendar'
import { PageHeader } from '../components/section'
import { SkeletonRows } from '../components/states'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import {
  InlineQuickAdd,
  useNativeTaskList,
  type TaskViewKey,
} from '../components/work-tasks'
import { ProjectTaskGroups, TaskRow } from '../components/work/task-row'
import { useSettings } from '../lib/queries'

type ViewMeta = {
  title: string
  subtitle: string
  icon: LucideIcon
  iconClass: string
  empty: string
  canAdd?: boolean
  addPlaceholder?: string
}

const META: Record<Exclude<TaskViewKey, 'today' | 'all_open'>, ViewMeta> = {
  inbox: {
    title: 'Inbox',
    subtitle: 'Capture tasks here first, then organize them into projects or Today.',
    icon: Inbox,
    iconClass: 'text-ink-soft',
    empty: 'Inbox is clear. Press N anywhere to capture a task.',
    canAdd: true,
    addPlaceholder: 'Capture a task in Inbox',
  },
  upcoming: {
    title: 'Upcoming',
    subtitle: 'Tasks scheduled or due in the days ahead.',
    icon: CalendarDays,
    iconClass: 'text-ink-soft',
    empty: 'Nothing is scheduled. Give a task a day and it waits here until then.',
  },
  anytime: {
    title: 'Anytime',
    subtitle: 'Open project tasks ready to pick up whenever you have time.',
    icon: Layers,
    iconClass: 'text-ink-soft',
    empty: 'Nothing is waiting. Open tasks without a date show up here.',
  },
  someday:{title:'Someday',subtitle:'Ideas on hold, away from the active plan.',icon:Moon,iconClass:'text-ink-soft',empty:'Nothing in Someday.'},
  blocked: {
    title: 'Blocked',
    subtitle: 'Tasks waiting on someone else or an external dependency.',
    icon: OctagonAlert,
    iconClass: 'text-danger',
    empty: 'Nothing is blocked right now.',
  },
  done: {
    title: 'Done',
    subtitle: 'Completed tasks, newest first.',
    icon: CircleCheck,
    iconClass: 'text-accent',
    empty: 'No completed tasks yet.',
  },
}

/** These lists have no dates to follow, so the project is what gives them an order. */
const BY_PROJECT: TaskViewKey[] = ['anytime', 'someday', 'blocked']

function WorkListView({ view }: { view: Exclude<TaskViewKey, 'today' | 'all_open'> }) {
  const meta = META[view]
  const Icon = meta.icon
  const settings = useSettings().data
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(useNow(15000), zone)
  const [q, setQ] = useState('')
  const query = useNativeTaskList({ view, q: q.trim() || undefined, limit: BY_PROJECT.includes(view) ? 100 : 50, planningDate: today })

  const tasks = query.data?.pages.flatMap((page) => page.data) ?? []
  const total = query.data?.pages[0]?.total ?? 0
  const remaining = Math.max(0, total - tasks.length)
  const dayOf = (task: (typeof tasks)[number]) =>
    view === 'done' ? (task.completedAt ? localDate(task.completedAt, zone) : '')
      : view === 'upcoming' ? (task.plannedForDate && task.plannedForDate > today ? task.plannedForDate : [task.startDate, task.dueDate].filter((d): d is string => !!d && d > today).sort()[0] ?? '') : ''
  const days = new Map<string, typeof tasks>()
  for (const task of tasks) { const day = dayOf(task); days.set(day, [...(days.get(day) ?? []), task]) }
  // Events join the days that are loaded. Later days wait for "Load more", so the order never lies.
  const agenda = useCalendarEvents(addDays(today, 1), addDays(today, 30), view === 'upcoming').data
  const events = new Map<string, NonNullable<typeof agenda>['data']>()
  if (agenda && view === 'upcoming' && !q.trim() && !query.isLoading) {
    const last = query.hasNextPage ? [...days.keys()].at(-1) ?? '' : '9999'
    for (const event of agenda.data) {
      const day = event.firstDate > today ? event.firstDate : addDays(today, 1)
      if (day <= last) events.set(day, [...(events.get(day) ?? []), event])
    }
    for (const day of events.keys()) if (!days.has(day)) days.set(day, [])
  }
  const ordered = view === 'upcoming' ? [...days.entries()].sort(([a], [b]) => (a || '9999').localeCompare(b || '9999')) : [...days.entries()]
  const dayName = (day: string) => !day ? 'No date' : day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : day === addDays(today, -1) ? 'Yesterday' : formatWeekdayDate(day)

  return (
    <div className="max-w-[var(--content-list-width)] space-y-5">
      <PageHeader title={meta.title} description={meta.subtitle} count={query.data?total:undefined}
        icon={<Icon aria-hidden="true" className={'size-6 shrink-0 '+meta.iconClass} strokeWidth={2} />}>
        <div className="w-full min-[560px]:w-56">
          <TextInput type="search" label={'Filter '+meta.title} isLabelHidden value={q} onChange={setQ}
            placeholder={'Filter '+meta.title.toLowerCase()} startIcon={<Search aria-hidden="true" className="size-4" />} width="100%" />
        </div>
      </PageHeader>

      {meta.canAdd ? <InlineQuickAdd placeholder={meta.addPlaceholder} /> : null}

      {query.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          <span>Could not load {meta.title.toLowerCase()} tasks.</span>
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : query.isLoading ? (
        <SkeletonRows rows={5} />
      ) : tasks.length === 0 && events.size === 0 ? (
        <div className="rounded-panel border border-dashed border-line px-5 py-8 text-center">
          <p className="text-sm font-medium text-ink">
            {q.trim() ? 'No tasks match “' + q.trim() + '”.' : meta.empty}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {BY_PROJECT.includes(view) ? <ProjectTaskGroups tasks={tasks} today={today} label={meta.title + ' tasks'} initial={Infinity} />
            : ordered.map(([day, rows]) => <section key={day} className="space-y-1">
              {view === 'inbox' ? null : <Stack direction="horizontal" align="center" gap={2} paddingInline={2} paddingBlockStart={2}><Heading level={2} className="text-sm font-semibold text-ink">{dayName(day)}</Heading>{rows.length ? <Text size="sm" color="secondary" hasTabularNumbers>{rows.length}</Text> : null}</Stack>}
              {agenda && events.has(day) ? <EventList events={events.get(day) ?? []} day={day} zone={agenda.zone} label={'Calendar events ' + day} /> : null}
              {rows.length ? <ul aria-label={meta.title + ' tasks' + (day ? ' ' + day : '')}>
                {rows.map((task) => <TaskRow key={task.id} task={task} today={today} showProject={view !== 'inbox'} />)}
              </ul> : null}
            </section>)}

          {query.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="quiet"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage
                  ? 'Loading more…'
                  : 'Load more (' + remaining + ' remaining)'}
              </Button>
            </div>
          ) : null}
        </div>
      )}


    </div>
  )
}

export function InboxView() {
  return <WorkListView view="inbox" />
}
export function UpcomingView() {
  return <WorkListView view="upcoming" />
}
export function AnytimeView() {
  return <WorkListView view="anytime" />
}
export function BlockedView() {
  return <WorkListView view="blocked" />
}
export function DoneView() {
  return <WorkListView view="done" />
}

export function SomedayView(){return <WorkListView view="someday"/>}
