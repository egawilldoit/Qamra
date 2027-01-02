import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Heading } from '@astryxdesign/core/Heading'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { formatMadMinor } from '../../../domain/money'
import { formatTimes } from '../../../domain/task-times'
import { addDays } from '../../../domain/time'
import { formatWeekdayDate } from '../../lib/format'
import { useMoneySummary } from '../../lib/money-summary'
import { useOverview } from '../../lib/queries'
import { useOpenTask } from '../../lib/task-navigation'
import { Button } from '../button'
import type { NativeTask, NativeTodayDto } from '../native'
import { formatHoursShort } from '../timer'
import { useNativeTaskList } from '../work-tasks'

const LINK = 'flex min-h-9 items-center justify-between gap-3 rounded-control px-2 text-sm text-ink-soft no-underline transition-colors duration-150 hover:bg-bubble/60 pointer-coarse:min-h-11'

function Fact({ label, value, tone = 'text-ink' }: { label: string; value: string; tone?: string }) {
  return <><Text as="span" size="sm" color="secondary">{label}</Text><Text as="span" size="sm" weight="medium" textWrap="nowrap" hasTabularNumbers className={'shrink-0 ' + tone}>{value}</Text></>
}

function nextDay(task: NativeTask, today: string): string {
  if (task.plannedForDate && task.plannedForDate > today) return task.plannedForDate
  return [task.startDate, task.dueDate].filter((d): d is string => !!d && d > today).sort()[0] ?? today
}

function ComingUp({ today }: { today: string }) {
  const open = useOpenTask()
  const query = useNativeTaskList({ view: 'upcoming', limit: 4, planningDate: today })
  const rows = query.data?.pages[0]?.data ?? []
  if (!rows.length) return null
  return <Stack gap={1}>
    <Heading level={2} weight="semibold" className="px-2">Coming up</Heading>
    <ul aria-label="Coming up">{rows.map((task) => {
      const day = nextDay(task, today)
      return <li key={task.id}><button type="button" onClick={() => open(task)} className="flex w-full min-w-0 flex-col rounded-control px-2 py-1.5 text-start transition-colors duration-150 hover:bg-bubble/60">
        <span className="line-clamp-2 max-w-full text-sm break-words text-ink">{task.title}</span>
        <span className="text-xs text-ink-soft">{day === addDays(today, 1) ? 'Tomorrow' : formatWeekdayDate(day)}{day === task.plannedForDate && task.startTime && task.endTime ? ', ' + formatTimes(task.startTime, task.endTime) : ''}</span>
      </button></li>
    })}</ul>
    <Link to="/upcoming" className={LINK}>All upcoming</Link>
  </Stack>
}

/** What surrounds the work, kept beside it: time, money, agents, the days ahead, and the way out. */
export function DayRail({ data, wrapUp, onShutdown }: { data: NativeTodayDto; wrapUp: 'none' | 'quiet' | 'due'; onShutdown: () => void }) {
  const money = useMoneySummary().data
  const attention = useOverview().data?.attention.count
  const target = data.capacity.targetMinutes
  const minutes = Math.round(data.trackedSeconds / 60)
  const allowance = money?.hasPeriod && money.dailyAllowance.available && money.dailyAllowance.allowanceAvailable ? money.dailyAllowance.dailyRemainingMinor : null
  const cash = money?.hasPeriod ? money.cash.recordedCashMinor : null
  let moneyFact: ReactNode = null
  if (allowance !== null) moneyFact = <Fact label="Left to spend today" value={formatMadMinor(allowance)} tone={allowance < 0 ? 'text-danger' : 'text-ink'} />
  else if (cash !== null && cash !== undefined) moneyFact = <Fact label="Cash balance" value={formatMadMinor(cash)} />
  return <aside aria-label="Your day"><Stack gap={5}>
    <Stack gap={0.5}>
      <Link to="/analytics" search={{ tab: 'work' }} className={LINK}><Fact label="Tracked today" value={formatHoursShort(data.trackedSeconds) + (target ? ' of ' + formatHoursShort(target * 60) : '')} /></Link>
      {target ? <Stack paddingInline={2} paddingBlockEnd={1}><ProgressBar label="Tracked time against the daily target" isLabelHidden value={Math.min(minutes, target)} max={target} /></Stack> : null}
      {moneyFact ? <Link to="/money" className={LINK}>{moneyFact}</Link> : null}
      <Link to="/needs-me" className={LINK}><Fact label="Agents" value={!attention ? 'Checking' : attention.value ? attention.value + ' need you' : attention.exact ? 'All clear' : 'No known alerts'} tone={attention?.value ? 'text-warn' : 'text-ink'} /></Link>
    </Stack>
    <ComingUp today={data.date} />
    {wrapUp !== 'none' ? <Stack gap={1.5} paddingInline={2}>
      <Button variant={wrapUp === 'due' ? 'primary' : 'quiet'} onClick={onShutdown}>Shut down the day</Button>
      <Text as="p" display="block" size="xsm" color="secondary">Decide what is left, write one line, and stop.</Text>
    </Stack> : null}
  </Stack></aside>
}
