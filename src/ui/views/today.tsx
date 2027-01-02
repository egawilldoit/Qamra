import { ChevronLeft, ChevronRight } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { splitToday } from '../../domain/day-plan'
import { addDays, localDate } from '../../domain/time'
import type { PlanBlock } from '../../domain/types'
import type { TodayDto } from '../../shared/api'
import { Button, IconButton } from '../components/button'
import { DayAgenda } from '../components/calendar'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { useEgaSync, useNativeToday, type NativeTask } from '../components/native'
import { Section } from '../components/section'
import { ErrorState, SkeletonRows } from '../components/states'
import { useNativeTimer } from '../components/timer'
import { DayRail } from '../components/today/day-rail'
import { FocusPanel, FocusPanelLoading } from '../components/today/focus-panel'
import { ShutdownPlan } from '../components/today/shutdown'
import { OverdueTriage } from '../components/today/triage'
import { DayPlanProvider } from '../components/work/task-actions'
import { ProjectTaskGroups, TaskRow } from '../components/work/task-row'
import { InlineQuickAdd, useNativeTaskCounts } from '../components/work-tasks'
import { formatInstant, formatPlanDate, formatWeekdayDate, useNow } from '../lib/format'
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

function DaySection({ title, rows, date, children }: { title: string; rows: NativeTask[]; date: string; children?: ReactNode }) {
  if (!rows.length) return null
  // A few rows read best as one list. Past that, projects give them shape.
  const grouped = rows.length > 5 && new Set(rows.map((t) => t.projectId)).size > 1
  return <Section title={title} count={rows.length}>
    {children}
    {grouped ? <ProjectTaskGroups tasks={rows} today={date} label={title} showHours initial={20} />
      : <ul aria-label={title}>{rows.map((task) => <TaskRow key={task.id} task={task} today={date} showHours />)}</ul>}
  </Section>
}

function FoldedSection({ title, hint, rows, date }: { title: string; hint?: string; rows: NativeTask[]; date: string }) {
  if (!rows.length) return null
  return <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Stack as="span" direction="horizontal" align="center" gap={2}><Text weight="semibold">{title}</Text><Text color="secondary" hasTabularNumbers>{rows.length}</Text></Stack>}>
    <Stack gap={2} paddingBlockStart={1}>
      {hint ? <Text as="p" display="block" color="secondary">{hint}</Text> : null}
      <ProjectTaskGroups tasks={rows} today={date} label={title} showHours initial={20} />
    </Stack>
  </Collapsible>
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
  const canRead=Boolean(search.date||settings||counts||(settingsQuery.isError&&countsQuery.isError))
  const nativeQuery=useNativeToday(selectedDate,canRead,isActualToday)
  const syncQuery=useEgaSync()
  const egaSyncEnabled=syncQuery.data?.egaSyncEnabled??nativeQuery.data?.egaSyncEnabled??false
  const egaQuery=useToday(selectedDate,egaSyncEnabled&&canRead)
  useEffect(()=>{
    if(counts && counts.date!==today) void countsQuery.refetch()
  },[counts?.date,today,zone])
  const running=useNativeTimer().data?.running

  const [shutdownOpen,setShutdownOpen]=useState(false)
  useEffect(()=>setShutdownOpen(false),[selectedDate,isActualToday])
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now)
  const data=nativeQuery.data

  const header=<Stack as="header" direction="horizontal" align="center" justify="between" gap={3}>
    <Stack className="min-w-0"><Heading level={1} weight="semibold">{isActualToday?'Today':formatPlanDate(selectedDate)}</Heading><Text color="secondary">{formatWeekdayDate(selectedDate)}</Text></Stack>
    <Stack direction="horizontal" align="center" gap={1} className="shrink-0">
      {!isActualToday?<Button variant="quiet" size="sm" onClick={()=>setSearch({date:undefined})}>Today</Button>:null}
      <IconButton size="sm" label="Previous day" onClick={()=>setSearch({date:addDays(selectedDate,-1)})}><ChevronLeft aria-hidden="true" className="size-4"/></IconButton>
      <IconButton size="sm" label="Next day" onClick={()=>setSearch({date:addDays(selectedDate,1)})}><ChevronRight aria-hidden="true" className="size-4"/></IconButton>
    </Stack>
  </Stack>
  const quickAdd=<InlineQuickAdd placeholder={isActualToday?'Add a task for today':'Add a task for '+formatWeekdayDate(selectedDate)} plannedForDate={selectedDate}/>
  const ega=egaSyncEnabled?<Loaded query={egaQuery}>{(plan)=><EgaPlan data={plan}/>}</Loaded>:null

  if(nativeQuery.isError&&!data)return <Stack gap={4}>{header}<ErrorState error={nativeQuery.error} onRetry={()=>void nativeQuery.refetch()}/></Stack>
  if(!canRead||!data)return <Stack gap={4}>{header}<Stack className="qamra-day-grid"><Stack gap={6} className="min-w-0">{isActualToday?<FocusPanelLoading/>:null}<SkeletonRows rows={4}/></Stack></Stack></Stack>

  // Keep what was loaded on screen, but say when it could not be refreshed.
  const stale=nativeQuery.isError?<ErrorState error={nativeQuery.error} onRetry={()=>void nativeQuery.refetch()}/>:null
  const {picks,also,overdue,evening,done}=data.sections
  if(!isActualToday)return <DayPlanProvider data={data} isToday={false}><Stack gap={6}>
    {header}
    {stale}
    <Text color="secondary">{selectedDate<today?'Open tasks that still belong to this day, and what you finished on it.':'Tasks planned, starting or due on this day.'}</Text>
    <DayAgenda day={selectedDate}/>
    {quickAdd}
    {picks.length+also.length+evening.length+done.length===0?<Text color="secondary">Nothing on this day.</Text>:null}
    <DaySection title="Picked for this day" rows={picks} date={today}/>
    <DaySection title="Tasks" rows={also} date={today}/>
    <DaySection title="This evening" rows={evening} date={today}/>
    <DaySection title="Done" rows={done} date={today}/>
    {ega}
  </Stack></DayPlanProvider>

  // The panel already shows the running task and the next pick. Everything else appears once.
  const shownId=running?.taskId??picks[0]?.id
  const rest=picks.filter(t=>t.id!==shownId)
  const {today:chosen,started}=splitToday(also.filter(t=>t.id!==running?.taskId),today)
  const closed=data.plan.shutdownAt!==null
  // While the panel asks what to work on, it already suggests from this list. Do not print it twice.
  const choosing=!closed&&!running&&!picks.length&&!done.some(t=>t.todayPickDate===today)
  return <DayPlanProvider data={data} isToday>
    <Stack gap={4}>
      {header}
      {stale}
      <Stack className="qamra-day-grid">
        <Stack gap={6} className="min-w-0">
          <FocusPanel data={data} onShutdown={()=>setShutdownOpen(true)}/>
          <DayAgenda day={today}/>
          {rest.length?<Section title={running&&!picks.some(t=>t.id===running.taskId)?'Today’s plan':'After that'}>
            <ol aria-label="Picks in order">{rest.map(task=><TaskRow key={task.id} task={task} today={today} showHours position={picks.indexOf(task)+1}/>)}</ol>
          </Section>:null}
          {quickAdd}
          {choosing?<FoldedSection title="On today’s list" rows={chosen} date={today}/>:<DaySection title="Also today" rows={chosen} date={today}/>}
          <DaySection title="This evening" rows={evening.filter(t=>t.id!==running?.taskId)} date={today}/>
          <OverdueTriage tasks={overdue.filter(t=>t.id!==running?.taskId)} date={today}/>
          <Stack gap={2}>
            <FoldedSection title="Started, not finished" hint="Begun on another day and never closed. Finish them, or send them back to Anytime." rows={started} date={today}/>
            <FoldedSection title="Done today" rows={done} date={today}/>
          </Stack>
          {data.truncated?<Text color="secondary">Showing the first 300 tasks. The other Work lists have the rest.</Text>:null}
          {ega}
        </Stack>
        <DayRail data={data} wrapUp={closed?'none':clock>='17:30'?'due':'quiet'} onShutdown={()=>setShutdownOpen(true)}/>
      </Stack>
      {shutdownOpen?<ShutdownPlan data={data} close={()=>setShutdownOpen(false)}/>:null}
    </Stack>
  </DayPlanProvider>
}
