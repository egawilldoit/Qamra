import { ChevronLeft, ChevronRight } from 'lucide-react'
import { NativeTaskRow, useEgaSync, useNativeToday } from '../components/native'
import { NativeTimerPanel } from '../components/timer'
import { addDays, localDate } from '../../domain/time'
import type { PlanBlock } from '../../domain/types'
import type { TodayDto } from '../../shared/api'
import { Button, IconButton } from '../components/button'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { PageHeader, Section } from '../components/section'
import { CoverageNote } from '../components/states'
import { formatInstant, formatPlanDate } from '../lib/format'
import { useSettings, useToday } from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'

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
    <div className="space-y-6">
      <CoverageNote coverage={data.coverage} />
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
                <ItemList items={items} label={title} flat />
              </Section>
            ) : null
          })
        : null}
      {suggestions.length > 0 ? (
        <Section title="EGA · Suggested" count={suggestions.length}>
          <ItemList items={suggestions} label="Suggested" flat />
        </Section>
      ) : null}
    </div>
  )
}

export function TodayView() {
  const { date } = useAppSearch()
  const setSearch = useSetSearch()
  const query = useToday(date)
  const nativeToday = useNativeToday(date)
  const settings = useSettings().data
  const egaSyncEnabled = useEgaSync().data?.egaSyncEnabled ?? true
  const shown = date ?? nativeToday.data?.date ?? query.data?.date
  const planningToday = settings ? localDate(Date.now(), settings.planningZone) : (shown ?? '')

  const nativeTasks = nativeToday.data?.tasks ?? []
  const availableTasks = nativeTasks.map((t) => ({
    id: t.id,
    title: t.title,
    projectName: t.projectName ?? 'Inbox',
  }))

  const inProgress = nativeTasks.filter((t) => t.status === 'in_progress')
  const blocked = nativeTasks.filter((t) => t.status === 'blocked')
  const planned = nativeTasks.filter((t) => t.status !== 'in_progress' && t.status !== 'blocked' && t.status !== 'done' && t.status !== 'canceled')
  const done = nativeTasks.filter((t) => t.status === 'done')

  return (
    <>
      <PageHeader title={date ? 'Plan' : 'Today'}>
        {shown ? (
          <div className="flex items-center gap-1">
            <IconButton label="Previous day" onClick={() => setSearch({ date: addDays(shown, -1) })}>
              <ChevronLeft aria-hidden="true" className="size-4" />
            </IconButton>
            <span className="tabular-nums text-sm font-medium">{formatPlanDate(shown)}</span>
            <IconButton label="Next day" onClick={() => setSearch({ date: addDays(shown, 1) })}>
              <ChevronRight aria-hidden="true" className="size-4" />
            </IconButton>
          </div>
        ) : null}
        {date ? (
          <Button variant="quiet" size="sm" onClick={() => setSearch({ date: undefined })}>
            Today
          </Button>
        ) : null}
      </PageHeader>

      <div className="space-y-8">
        <NativeTimerPanel availableTasks={availableTasks} />

        {nativeToday.isError ? (
          <div role="alert" className="rounded-panel border border-line bg-surface p-3 text-sm">
            Today tasks could not be loaded.{' '}
            <Button variant="quiet" size="sm" onClick={() => void nativeToday.refetch()}>Try again</Button>
          </div>
        ) : nativeToday.isPending ? (
          <p className="text-sm text-ink-soft">Loading tasks…</p>
        ) : nativeTasks.length === 0 ? (
          <p className="text-sm text-ink-soft">
            No tasks planned, pinned, or in progress for this day. Plan tasks from any project.
          </p>
        ) : (
          <>
            {inProgress.length > 0 ? (
              <Section title="In progress" count={inProgress.length}>
                <ul className="divide-y divide-line">
                  {inProgress.map((task) => (
                    <NativeTaskRow key={task.id} task={task} today={shown ?? planningToday} planningToday={planningToday} showProject />
                  ))}
                </ul>
              </Section>
            ) : null}
            {planned.length > 0 ? (
              <Section title="Planned & pinned" count={planned.length}>
                <ul className="divide-y divide-line">
                  {planned.map((task) => (
                    <NativeTaskRow key={task.id} task={task} today={shown ?? planningToday} planningToday={planningToday} showProject />
                  ))}
                </ul>
              </Section>
            ) : null}
            {blocked.length > 0 ? (
              <Section title="Blocked" count={blocked.length}>
                <ul className="divide-y divide-line">
                  {blocked.map((task) => (
                    <NativeTaskRow key={task.id} task={task} today={shown ?? planningToday} planningToday={planningToday} showProject />
                  ))}
                </ul>
              </Section>
            ) : null}
            {done.length > 0 ? (
              <Section title="Completed" count={done.length}>
                <ul className="divide-y divide-line">
                  {done.map((task) => (
                    <NativeTaskRow key={task.id} task={task} today={shown ?? planningToday} planningToday={planningToday} showProject />
                  ))}
                </ul>
              </Section>
            ) : null}
          </>
        )}

        {egaSyncEnabled ? (
          <Loaded query={query}>{(data) => <EgaPlan data={data} />}</Loaded>
        ) : null}
      </div>
    </>
  )
}
