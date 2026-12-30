import { Link } from '@tanstack/react-router'
import { Bot, ChevronLeft, ChevronRight, Clock, Star, Wallet } from 'lucide-react'
import { useState } from 'react'
import { formatMadMinor } from '../../domain/money'
import { addDays, localDate } from '../../domain/time'
import type { PlanBlock } from '../../domain/types'
import type { TodayDto } from '../../shared/api'
import { Button, IconButton } from '../components/button'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { useEgaSync, useNativeToday, type NativeTask } from '../components/native'
import { formatHoursShort } from '../components/timer'
import { Section } from '../components/section'
import { CoverageNote } from '../components/states'
import { InlineQuickAdd, TaskDetailDialog, WorkTaskRow } from '../components/work-tasks'
import { formatInstant, formatPlanDate, formatWeekdayDate } from '../lib/format'
import { useOverview, useSettings, useToday } from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'
import { useMoneySummary } from '../lib/money-summary'

const BLOCKS: { block: PlanBlock; title: string }[] = [
  { block: 'in_progress', title: 'In progress' },
  { block: 'planned', title: 'Planned' },
  { block: 'blocked', title: 'Blocked' },
  { block: 'completed', title: 'Completed' },
]

function EgaPlan({ data }: { data: TodayDto }) {
  const setSearch = useSetSearch()
  const { timer, selections, suggestions } = data
  if (!timer && selections.length === 0 && suggestions.length === 0 && data.coverage.length === 0) {
    return null
  }
  return (
    <div className="space-y-5 border-t border-line pt-5">
      {timer ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium">
            {timer.freshness === 'fresh' ? 'EGA timer running' : 'EGA timer last seen'}
            {timer.title ? ': ' + timer.title : ''}
          </span>
          {timer.startedAt === null ? null : (
            <span className="text-ink-soft">Started {formatInstant(timer.startedAt, data.planningZone)}</span>
          )}
          <Age at={timer.observedAt} freshness={timer.freshness} />
          {timer.itemId ? (
            <Button variant="quiet" size="sm" onClick={() => setSearch({ item: timer.itemId ?? undefined })}>
              Open task
            </Button>
          ) : null}
        </p>
      ) : null}
      {selections.length > 0
        ? BLOCKS.map(({ block, title }) => {
            const items = selections.filter((row) => row.block === block).map((row) => row.item)
            return items.length > 0 ? (
              <Section key={block} title={'EGA · ' + title} count={items.length}>
                <ItemList items={items} label={title} />
              </Section>
            ) : null
          })
        : null}
      {suggestions.length > 0 ? (
        <Section title="EGA · Suggested" count={suggestions.length}>
          <ItemList items={suggestions} label="Suggested" />
        </Section>
      ) : null}
    </div>
  )
}

export function TodayView() {
  const search = useAppSearch()
  const setSearch = useSetSearch()
  const settings = useSettings().data
  // Until settings are known, let the server pick its planning date instead of guessing a zone.
  const serverToday = useNativeToday(undefined)
  const today = settings ? localDate(Date.now(), settings.planningZone) : (serverToday.data?.date ?? '')
  const selectedDate = search.date ?? today
  const isActualToday = selectedDate === today
  const dateReady = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
  const requestDate = selectedDate || undefined

  const nativeQuery = useNativeToday(requestDate)
  const syncQuery = useEgaSync()
  const egaSyncEnabled =
    syncQuery.data?.egaSyncEnabled ?? nativeQuery.data?.egaSyncEnabled ?? serverToday.data?.egaSyncEnabled ?? true
  const egaQuery = useToday(requestDate)
  const moneyQuery = useMoneySummary()
  const overview = useOverview().data

  const [selectedTask, setSelectedTask] = useState<NativeTask | null>(null)

  const tasks = nativeQuery.data?.tasks ?? []
  const openTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'canceled' && t.status !== 'blocked')
  const blockedTasks = tasks.filter((t) => t.status === 'blocked')
  const doneTasks = tasks.filter((t) => t.status === 'done')

  const trackedSeconds = nativeQuery.data?.trackedSeconds ?? 0
  const moneyData = moneyQuery.data
  const dailyLeft =
    moneyData?.hasPeriod && moneyData.dailyAllowance.available && moneyData.dailyAllowance.allowanceAvailable
      ? formatMadMinor(moneyData.dailyAllowance.dailyRemainingMinor)
      : moneyData?.hasPeriod
        ? formatMadMinor(moneyData.cash.recordedCashMinor ?? 0)
        : '—'
  const needsMe = overview?.attention.count.value ?? 0

  return (
    <div className="mx-auto max-w-[780px] space-y-6">
      {overview ? <CoverageNote coverage={overview.coverage} /> : null}
      {/* Things-inspired Today Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Star aria-hidden="true" className="size-6 shrink-0 fill-warn/25 text-warn" strokeWidth={2} />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">
              {isActualToday ? 'Today' : formatPlanDate(selectedDate)}
            </h1>
            <p className="text-xs text-ink-soft tabular-nums">
              {formatWeekdayDate(selectedDate)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <IconButton
            label="Previous day"
            disabled={!dateReady}
            onClick={() => {
              if (dateReady) setSearch({ date: addDays(selectedDate, -1) })
            }}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
          </IconButton>
          {!isActualToday ? (
            <Button variant="quiet" size="sm" onClick={() => setSearch({ date: undefined })}>
              Today
            </Button>
          ) : null}
          <IconButton
            label="Next day"
            disabled={!dateReady}
            onClick={() => {
              if (dateReady) setSearch({ date: addDays(selectedDate, 1) })
            }}
          >
            <ChevronRight aria-hidden="true" className="size-4" />
          </IconButton>
        </div>
      </div>

      {/* Compact Daily Summary Strip: Hours, Money Left, Agents Needing You */}
      <div className="grid grid-cols-3 gap-2 min-[480px]:gap-2.5 [&>*]:min-w-0">
        <Link
          to="/analytics"
          search={{ tab: 'work' }}
          className="group flex flex-col justify-between rounded-panel border border-line bg-surface/80 px-2.5 py-2.5 min-[480px]:px-3.5 no-underline transition-colors hover:border-line-strong hover:bg-surface"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Clock aria-hidden="true" className="size-3.5 text-accent" />
            <span>Tracked</span>
          </span>
          <span className="mt-1 text-sm font-semibold min-[480px]:text-base tabular-nums text-ink">
            {trackedSeconds > 0 ? formatHoursShort(trackedSeconds) : '0m'}
          </span>
        </Link>

        <Link
          to="/money"
          className="group flex flex-col justify-between rounded-panel border border-line bg-surface/80 px-2.5 py-2.5 min-[480px]:px-3.5 no-underline transition-colors hover:border-line-strong hover:bg-surface"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Wallet aria-hidden="true" className="size-3.5 text-ok" />
            <span>Money left</span>
          </span>
          <span className="mt-1 truncate text-sm font-semibold min-[480px]:text-base tabular-nums text-ink">
            {dailyLeft}
          </span>
        </Link>

        <Link
          to="/needs-me"
          className={
            'group flex flex-col justify-between rounded-panel border px-2.5 py-2.5 min-[480px]:px-3.5 no-underline transition-colors ' +
            (needsMe > 0
              ? 'border-warn/40 bg-warn-soft/50 hover:border-warn/60'
              : 'border-line bg-surface/80 hover:border-line-strong hover:bg-surface')
          }
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Bot aria-hidden="true" className={'size-3.5 ' + (needsMe > 0 ? 'text-warn' : 'text-ink-soft')} />
            <span>Agents</span>
          </span>
          <span className={'mt-1 text-sm font-semibold min-[480px]:text-base tabular-nums ' + (needsMe > 0 ? 'text-warn' : 'text-ink')}>
            {needsMe > 0 ? needsMe + ' need you' : 'All clear'}
          </span>
        </Link>
      </div>

      {/* Inline Quick Add */}
      {dateReady ? (
        <InlineQuickAdd
          placeholder={isActualToday ? 'Add a task for today…' : 'Add a task for ' + selectedDate + '…'}
          plannedForDate={selectedDate}
        />
      ) : (
        <p className="px-2.5 py-2 text-sm text-ink-soft">Loading today’s date…</p>
      )}

      {/* Native Tasks List */}
      {nativeQuery.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          <span>Could not load today’s tasks.</span>
          <Button variant="quiet" size="sm" onClick={() => void nativeQuery.refetch()}>Try again</Button>
        </div>
      ) : nativeQuery.isLoading ? (
        <div className="space-y-2 py-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface/70" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {openTasks.length === 0 && blockedTasks.length === 0 && doneTasks.length === 0 ? (
            <div className="rounded-panel border border-dashed border-line px-5 py-8 text-center">
              <p className="text-sm font-medium text-ink">Nothing planned for {isActualToday ? 'today' : formatWeekdayDate(selectedDate)}.</p>
              <p className="mt-1 text-xs text-ink-soft">Type above or press N to add a task, or pick one from Inbox or Anytime.</p>
            </div>
          ) : null}

          {openTasks.length > 0 ? (
            <ul aria-label="Today's tasks" className="divide-y divide-line/60">
              {openTasks.map((task) => (
                <WorkTaskRow key={task.id} task={task} today={today} showProject onSelect={setSelectedTask} />
              ))}
            </ul>
          ) : null}

          {blockedTasks.length > 0 ? (
            <section aria-label="Blocked tasks" className="space-y-1.5">
              <h2 className="px-2.5 text-xs font-semibold tracking-wide text-danger uppercase">
                Blocked ({blockedTasks.length})
              </h2>
              <ul className="divide-y divide-line/60">
                {blockedTasks.map((task) => (
                  <WorkTaskRow key={task.id} task={task} today={today} showProject onSelect={setSelectedTask} />
                ))}
              </ul>
            </section>
          ) : null}

          {doneTasks.length > 0 ? (
            <section aria-label="Completed today" className="space-y-1.5">
              <h2 className="px-2.5 text-xs font-semibold tracking-wide text-ink-soft uppercase">
                Done today ({doneTasks.length})
              </h2>
              <ul className="divide-y divide-line/50 opacity-80">
                {doneTasks.map((task) => (
                  <WorkTaskRow key={task.id} task={task} today={today} showProject onSelect={setSelectedTask} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}

      {egaSyncEnabled ? (
        <Loaded query={egaQuery}>{(data) => <EgaPlan data={data} />}</Loaded>
      ) : null}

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
