import { CalendarDays, CircleCheck, Inbox, Layers, type LucideIcon, OctagonAlert, Search } from 'lucide-react'
import { useState } from 'react'
import { localDate } from '../../domain/time'
import { Button } from '../components/button'
import { type NativeTask } from '../components/native'
import {
  InlineQuickAdd,
  TaskDetailDialog,
  WorkTaskRow,
  useNativeTaskList,
  type TaskViewKey,
} from '../components/work-tasks'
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
    iconClass: 'text-accent',
    empty: 'Inbox is clear.',
    canAdd: true,
    addPlaceholder: 'Capture a task in Inbox…',
  },
  upcoming: {
    title: 'Upcoming',
    subtitle: 'Tasks scheduled or due in the days ahead.',
    icon: CalendarDays,
    iconClass: 'text-danger',
    empty: 'No upcoming scheduled tasks.',
  },
  anytime: {
    title: 'Anytime',
    subtitle: 'Open project tasks ready to pick up whenever you have time.',
    icon: Layers,
    iconClass: 'text-accent',
    empty: 'No open tasks in Anytime.',
  },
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
    iconClass: 'text-ok',
    empty: 'No completed tasks yet.',
  },
}

function WorkListView({ view }: { view: Exclude<TaskViewKey, 'today' | 'all_open'> }) {
  const meta = META[view]
  const Icon = meta.icon
  const settings = useSettings().data
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), zone)
  const [q, setQ] = useState('')
  const [selectedTask, setSelectedTask] = useState<NativeTask | null>(null)
  const query = useNativeTaskList({ view, q: q.trim() || undefined, limit: 50 })

  const tasks = query.data?.pages.flatMap((page) => page.data) ?? []
  const total = query.data?.pages[0]?.total ?? 0
  const remaining = Math.max(0, total - tasks.length)

  return (
    <div className="mx-auto max-w-[780px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Icon aria-hidden="true" className={'size-6 shrink-0 ' + meta.iconClass} strokeWidth={2} />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">
              {meta.title}
              {total > 0 ? <span className="ml-2 text-sm font-normal tabular-nums text-ink-soft">{total}</span> : null}
            </h1>
            <p className="text-xs text-ink-soft">{meta.subtitle}</p>
          </div>
        </div>

        <div className="relative w-full min-[560px]:w-56">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-soft" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={'Filter ' + meta.title.toLowerCase() + '…'}
            aria-label={'Filter ' + meta.title}
            className="h-9 w-full rounded-control border border-line bg-surface/80 pr-3 pl-8 text-sm text-ink placeholder:text-ink-soft focus:border-accent focus:bg-surface focus:outline-none"
          />
        </div>
      </div>

      {meta.canAdd ? <InlineQuickAdd placeholder={meta.addPlaceholder} /> : null}

      {query.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          <span>Could not load {meta.title.toLowerCase()} tasks.</span>
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : query.isLoading ? (
        <div className="space-y-2 py-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface/70" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <div className="rounded-panel border border-dashed border-line px-5 py-8 text-center">
          <p className="text-sm font-medium text-ink">
            {q.trim() ? 'No tasks match “' + q.trim() + '”.' : meta.empty}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <ul aria-label={meta.title + ' tasks'} className="divide-y divide-line/60">
            {tasks.map((task) => (
              <WorkTaskRow
                key={task.id}
                task={task}
                today={today}
                showProject={view !== 'inbox'}
                onSelect={setSelectedTask}
              />
            ))}
          </ul>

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

      <TaskDetailDialog
        task={selectedTask}
        open={selectedTask !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedTask(null)
        }}
      />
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
