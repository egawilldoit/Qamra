import { ChevronLeft, ChevronRight } from 'lucide-react'
import { NativeTodaySection } from '../components/native'
import { addDays } from '../../domain/time'
import type { PlanBlock } from '../../domain/types'
import type { TodayDto } from '../../shared/api'
import { Button, IconButton } from '../components/button'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { formatInstant, formatPlanDate } from '../lib/format'
import { useConnections, useToday } from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'

const BLOCKS: { block: PlanBlock; title: string }[] = [
  { block: 'in_progress', title: 'In progress' },
  { block: 'planned', title: 'Planned' },
  { block: 'blocked', title: 'Blocked' },
  { block: 'completed', title: 'Completed' },
]

function Plan({ data }: { data: TodayDto }) {
  const connections = useConnections().data?.data.filter((row) => row.id === 'ega')
  const isToday = useAppSearch().date === undefined
  const setSearch = useSetSearch()
  const { timer, selections, suggestions } = data
  return (
    <div className="space-y-8">
      <CoverageNote coverage={data.coverage} />
      {timer ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium">
            {timer.freshness === 'fresh' ? 'Timer running' : 'Timer last seen running'}
            {timer.title ? `: ${timer.title}` : ''}
          </span>
          {timer.startedAt === null ? null : (
            <span className="text-sm text-ink-soft">
              Started {formatInstant(timer.startedAt, data.planningZone)}
            </span>
          )}
          <Age at={timer.observedAt} freshness={timer.freshness} />
          {timer.itemId ? (
            <Button variant="quiet" size="sm" onClick={() => setSearch({ item: timer.itemId ?? undefined })}>
              Open task
            </Button>
          ) : null}
        </p>
      ) : null}
      {selections.length === 0 ? (
        data.observed ? (
          <p className="text-ink-soft">No tasks were selected for this day.</p>
        ) : isToday || data.coverage.length === 0 ? (
          <EmptyState
            kind={resolveEmpty(data.coverage, connections)}
            only="EGA House"
            clearTitle="No plan seen for today."
          />
        ) : (
          <p className="text-ink-soft">Qamra has not seen a plan for this day.</p>
        )
      ) : (
        BLOCKS.map(({ block, title }) => {
          const items = selections.filter((row) => row.block === block).map((row) => row.item)
          return items.length > 0 ? (
            <Section key={block} title={title} count={items.length}>
              <ItemList items={items} label={title} flat />
            </Section>
          ) : null
        })
      )}
      {suggestions.length > 0 ? (
        <Section title="Suggested, not selected" count={suggestions.length}>
          <ItemList items={suggestions} label="Suggested, not selected" flat />
        </Section>
      ) : null}
    </div>
  )
}

export function TodayView() {
  const { date } = useAppSearch()
  const setSearch = useSetSearch()
  const query = useToday(date)
  const shown = date ?? query.data?.date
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
      <div className="mb-8">
        <NativeTodaySection date={date} />
      </div>
      <Loaded query={query}>{(data) => <Plan data={data} />}</Loaded>
    </>
  )
}
