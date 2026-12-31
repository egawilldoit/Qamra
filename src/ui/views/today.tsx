import { Link } from '@tanstack/react-router'
import { Bot, ChevronLeft, ChevronRight, Clock, Star, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatMadMinor } from '../../domain/money'
import { addDays, localDate } from '../../domain/time'
import type { PlanBlock } from '../../domain/types'
import type { TodayDto } from '../../shared/api'
import { Button, IconButton } from '../components/button'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { useEgaSync, useNativeToday } from '../components/native'
import { formatHoursShort } from '../components/timer'
import { PageHeader, Section } from '../components/section'
import { SkeletonRows } from '../components/states'
import { InlineQuickAdd, useNativeTaskCounts } from '../components/work-tasks'
import { formatInstant, formatPlanDate, formatWeekdayDate, useNow } from '../lib/format'
import { useOverview, useSettings, useToday } from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'
import { useMoneySummary } from '../lib/money-summary'
import { MorningPlan,NowCard,OverdueTriage,ShutdownPlan,TodayTaskSection } from '../components/today/daily-plan'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'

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
  const settingsQuery=useSettings()
  const settings=settingsQuery.data
  const countsQuery=useNativeTaskCounts()
  const counts=countsQuery.data
  const now=useNow(15000)
  const zone=settings?.planningZone??counts?.planningZone??'Africa/Casablanca'
  const today=localDate(now,zone)
  const selectedDate=search.date??today
  const isActualToday=selectedDate===today
  const dateReady=Boolean(selectedDate)
  const canRead=Boolean(search.date||settings||counts||(settingsQuery.isError&&countsQuery.isError))
  const nativeQuery=useNativeToday(selectedDate,canRead,isActualToday)
  const syncQuery=useEgaSync()
  const egaSyncEnabled=syncQuery.data?.egaSyncEnabled??nativeQuery.data?.egaSyncEnabled??false
  const egaQuery=useToday(selectedDate,egaSyncEnabled&&canRead)
  useEffect(()=>{
    if(counts && counts.date!==today) void countsQuery.refetch()
  },[counts?.date,today,zone])
  const moneyQuery = useMoneySummary()
  const overview = useOverview().data

  const [ritual,setRitual]=useState<'morning'|'shutdown'|null>(null)
  const data=nativeQuery.data
  const sections=data?.sections
  useEffect(()=>setRitual(null),[selectedDate,isActualToday])
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now)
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
    <div className="mx-auto max-w-[var(--content-list-width)] space-y-6">
      <PageHeader title={isActualToday?'Today':formatPlanDate(selectedDate)} description={formatWeekdayDate(selectedDate)}
        icon={<Star aria-hidden="true" className="size-6 shrink-0 text-warn" />}
        count={isActualToday&&counts?.date===today?counts.today:undefined}>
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
      </PageHeader>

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
            {needsMe > 0 ? needsMe + ' need you' : overview?.attention.count.exact ? 'All clear' : 'No known alerts'}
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

      {nativeQuery.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          <span>Could not load today’s tasks.</span>
          <Button variant="quiet" size="sm" onClick={() => void nativeQuery.refetch()}>Try again</Button>
        </div>
      ) : !canRead || nativeQuery.isLoading || !data || !sections ? (
        <SkeletonRows rows={5} />
      ) : (
        <Stack gap={4}>
          {isActualToday?<Stack gap={2}>
            <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
              <Button variant={!data.plan.plannedAt?'primary':'quiet'} disabled={!!data.plan.shutdownAt} onClick={()=>setRitual('morning')}>{data.plan.plannedAt?'Edit morning plan':'Morning plan'}</Button>
              <Button variant={clock>='17:30'&&!data.plan.shutdownAt?'primary':'quiet'} disabled={!!data.plan.shutdownAt} onClick={()=>setRitual('shutdown')}>{data.plan.shutdownAt?'Day shut down':'Shutdown'}</Button>
              {data.plan.plannedAt?<Text color="secondary">Plan saved</Text>:null}
              {data.plan.shutdownAt?<Text color="secondary">{data.plan.note||'Shutdown recorded'}</Text>:null}
            </Stack>
            <NowCard picks={sections.picks} also={sections.also}/>
          </Stack>:<Text color="secondary">Tasks currently associated with this date, not a historical snapshot.</Text>}
          <Section title={isActualToday?"Today's picks":"Picks for this date"} count={sections.picks.length}>
            {!sections.picks.length?<Text color="secondary">Choose 3–5 priorities for the day.</Text>:<TodayTaskSection title="Picks in order" rows={sections.picks} date={selectedDate}/>}
            {isActualToday&&!data.plan.shutdownAt?<Button size="sm" variant="quiet" onClick={()=>setRitual('morning')}>Add pick</Button>:null}
          </Section>
          <TodayTaskSection title="Also today" rows={sections.also} date={selectedDate}/>
          {isActualToday?<Section title={'Overdue: decide ('+sections.overdue.length+')'}><OverdueTriage tasks={sections.overdue} date={selectedDate}/></Section>:null}
          <TodayTaskSection title="This Evening" rows={sections.evening} date={selectedDate}/>
          <TodayTaskSection title="Done today" rows={sections.done} date={selectedDate} collapsed/>
          {data.truncated?<Text color="secondary">Showing the first 300 tasks. Use Work lists to see the rest.</Text>:null}
          {ritual==='morning'&&isActualToday?<MorningPlan data={data} close={()=>setRitual(null)}/>:null}
          {ritual==='shutdown'&&isActualToday?<ShutdownPlan data={data} close={()=>setRitual(null)}/>:null}
        </Stack>
      )}

      {egaSyncEnabled ? (
        <Loaded query={egaQuery}>{(data) => <EgaPlan data={data} />}</Loaded>
      ) : null}


    </div>
  )
}
