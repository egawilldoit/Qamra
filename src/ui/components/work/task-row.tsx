import { Link } from '@tanstack/react-router'
import {
  ArrowUpToLine, Calendar, CalendarDays, CalendarPlus, Check, CircleAlert, CircleX, Clock, Flag, Layers, ListChecks, ListMinus, ListPlus, Minus, Moon, MoreHorizontal,
  PanelRight, Pin, Repeat, Star, Sunset, Undo2,
} from 'lucide-react'
import { DropdownMenu, type DropdownMenuOption } from '@astryxdesign/core/DropdownMenu'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { useState } from 'react'
import { groupByProject, overdueSince } from '../../../domain/day-plan'
import { formatShortDate } from '../../lib/format'
import { useOpenTask } from '../../lib/task-navigation'
import { Button, IconButton } from '../button'
import { formatHours, formatPlanned, recurrenceLabel, type NativeTask } from '../native'
import { TaskTimerButton } from '../timer'
import { useDayPlan, useTaskAction, useToggleDone } from './task-actions'

/** Everything that can happen to a task without opening it, in one menu instead of a row of buttons. */
export function TaskMenu({ task, today }: { task: NativeTask; today: string }) {
  const open = useOpenTask()
  const plan = useDayPlan()
  const { run, pending } = useTaskAction(today)
  const done = useToggleDone(task)
  const items: DropdownMenuOption[] = [{ label: 'Open details', icon: PanelRight, onClick: () => open(task) }]
  if (task.status === 'blocked') items.push({ label: 'Unblock', icon: Undo2, onClick: done.unblock })
  else if (task.status !== 'done' && task.status !== 'canceled') {
    const picked = plan?.picks.some((p) => p.id === task.id) ?? false
    if (plan?.canEdit) {
      items.push({ type: 'divider' })
      if (picked && plan.picks[0]?.id !== task.id) items.push({ label: 'Do this first', icon: ArrowUpToLine, onClick: () => plan.save([task, ...plan.picks.filter((p) => p.id !== task.id)]) })
      if (picked) items.push({ label: 'Take out of the plan', icon: ListMinus, onClick: () => run(task, 'today') })
      else items.push({ label: 'Add to the plan', icon: ListPlus, isDisabled: plan.picks.length >= 5, ...(plan.picks.length >= 5 ? { description: 'The plan holds five tasks' } : {}), onClick: () => plan.save([...plan.picks, task]) })
    }
    items.push({ type: 'divider' })
    if (!picked && task.plannedForDate !== today) items.push({ label: 'Do today', icon: Star, onClick: () => run(task, 'today') })
    if (!task.evening || task.plannedForDate !== today) items.push({ label: 'This evening', icon: Sunset, onClick: () => run(task, 'evening') })
    items.push(
      { label: 'Tomorrow', icon: CalendarPlus, onClick: () => run(task, 'reschedule', { days: 1 }) },
      { label: 'Next week', icon: CalendarDays, onClick: () => run(task, 'reschedule', { days: 7 }) },
    )
    items.push({ label: task.projectId === 'p_inbox' ? 'Back to Inbox' : 'Anytime', icon: Layers, ...(task.dueDate ? { description: 'Also clears the due date' } : {}), onClick: () => run(task, 'anytime') })
    if (!task.someday) items.push({ label: 'Someday', icon: Moon, onClick: () => run(task, 'someday') })
    items.push({ type: 'divider' }, { label: 'Drop', icon: CircleX, variant: 'destructive', onClick: () => run(task, 'drop') })
  }
  return <DropdownMenu items={items} alignment="end" presentation="adaptive"
    renderTrigger={(props) => <IconButton {...props} size="sm" label={'Actions for ' + task.title} hint="More actions" pending={pending || done.pending} className="text-ink-soft"><MoreHorizontal aria-hidden="true" className="size-4" /></IconButton>} />
}

function CheckCircle({ task }: { task: NativeTask }) {
  const { toggle, pending } = useToggleDone(task)
  const done = task.status === 'done'
  const tone = done ? 'border-accent-fill bg-accent-fill text-accent-ink'
    : task.status === 'blocked' ? 'border-danger text-danger'
    : task.status === 'in_progress' ? 'border-accent text-accent'
    : 'border-line-strong text-transparent group-hover/check:border-accent group-hover/check:text-accent'
  return <button type="button" onClick={toggle} disabled={pending} aria-pressed={done}
    aria-label={done ? 'Mark ' + task.title + ' not done' : 'Complete ' + task.title}
    className="group/check flex size-8 shrink-0 items-center justify-center rounded-full pointer-coarse:size-11">
    <Stack as="span" align="center" justify="center" className={'size-4.5 rounded-full border-2 transition-colors duration-150 ' + tone}>
      {task.status === 'blocked' ? <Minus aria-hidden="true" className="size-3" strokeWidth={2.5} />
        : task.status === 'in_progress' ? <span aria-hidden="true" className="size-2 rounded-full bg-accent-fill" />
        : <Check aria-hidden="true" className="size-3" strokeWidth={2.75} />}
    </Stack>
  </button>
}

const META = 'inline-flex shrink-0 items-center gap-1 tabular-nums'

/** Today's hours stand out. Those of another day stay as quiet as the day they belong to. */
export function TaskHours({ task, today }: { task: NativeTask; today: string }) {
  const text = formatHours(task, today)
  if (!text) return null
  const Icon = task.plannedForDate === today ? Clock : Calendar
  return <span className={META + (task.plannedForDate === today && task.status !== 'done' ? ' font-medium text-ink' : '')}><Icon aria-hidden="true" className="size-3" />{text}</span>
}

function TaskMeta({ task, today, showProject, showHours }: { task: NativeTask; today: string; showProject: boolean; showHours: boolean }) {
  const done = task.status === 'done'
  const steps = task.subtasks ?? []
  const slipped = done ? null : overdueSince(task, today)
  const dueToday = !done && task.dueDate === today
  const overdue = !done && task.dueDate !== null && task.dueDate < today
  const hours = showHours && formatHours(task, today) !== ''
  return <span className="flex min-w-0 flex-wrap items-center gap-x-3 text-xs text-ink-soft min-[760px]:shrink-0 min-[760px]:flex-nowrap min-[760px]:justify-end">
    {hours ? <TaskHours task={task} today={today} /> : null}
    {task.status === 'blocked' ? <span className={META + ' font-medium text-danger'}><CircleAlert aria-hidden="true" className="size-3" />Blocked</span> : null}
    {task.status === 'in_progress' ? <span className="sr-only">In progress</span> : null}
    {task.focusPin && !done ? <span className={META}><Pin aria-hidden="true" className="size-3" /><span className="sr-only">Pinned</span></span> : null}
    {!done && (task.priority === 'urgent' || task.priority === 'high')
      ? <span className={META + ' font-medium ' + (task.priority === 'urgent' ? 'text-danger' : 'text-warn')}>{task.priority === 'urgent' ? 'Urgent' : 'High'}</span> : null}
    {steps.length ? <span className={META}><ListChecks aria-hidden="true" className="size-3" />{steps.filter((s) => s.completed).length}/{steps.length}</span> : null}
    {task.recurrence?.rule ? <span className={META} title={recurrenceLabel(task.recurrence.rule)}><Repeat aria-hidden="true" className="size-3" /><span className="sr-only">Repeats: {recurrenceLabel(task.recurrence.rule)}</span></span> : null}
    {task.dueDate && !done
      ? <span className={META + (overdue ? ' font-medium text-danger' : dueToday ? ' font-medium text-warn' : '')}><Flag aria-hidden="true" className="size-3" />{overdue ? 'Was due ' : 'Due '}{dueToday ? 'today' : formatShortDate(task.dueDate, today)}</span>
      : !done && !hours && task.plannedForDate && (slipped || task.plannedForDate > today)
        ? <span className={META}><Calendar aria-hidden="true" className="size-3" />{formatPlanned(task, today)}</span> : null}
    {task.estimateMinutes && !done ? <span className={META}>{task.estimateMinutes} min</span> : null}
    {showProject ? <span className="min-w-0 max-w-44 truncate">{task.projectName ?? 'Inbox'}</span> : null}
  </span>
}

/** One quiet line: complete, title, the facts that matter, start, and one menu for the rest. */
export function TaskRow({ task, today, showProject = true, showHours = false, position }: { task: NativeTask; today: string; showProject?: boolean; showHours?: boolean; position?: number }) {
  const open = useOpenTask()
  const done = task.status === 'done'
  const canTime = ['todo', 'in_progress', 'review'].includes(task.status) && !task.someday
  return <li className="group/row flex min-w-0 items-start rounded-control transition-colors duration-150 hover:bg-bubble/60 focus-within:bg-bubble/60 min-[760px]:items-center">
    {position !== undefined ? <Text as="span" size="xsm" color="secondary" hasTabularNumbers className="flex h-10 w-5 shrink-0 items-center justify-end">{position}</Text> : null}
    <CheckCircle task={task} />
    <button type="button" onClick={() => open(task)}
      className="flex min-h-10 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-chip py-1.5 text-start min-[760px]:flex-row min-[760px]:items-center min-[760px]:gap-4">
      <span className={'line-clamp-2 min-w-0 text-base leading-snug break-words min-[760px]:line-clamp-1 min-[760px]:flex-1 min-[760px]:break-all ' + (done ? 'text-ink-soft' : 'text-ink')}>{task.title}</span>
      <TaskMeta task={task} today={today} showProject={showProject} showHours={showHours} />
      {task.status === 'blocked' && task.blockedReason ? <span className="line-clamp-2 max-w-full text-xs text-ink-soft min-[760px]:max-w-56 min-[760px]:truncate">{task.blockedReason}</span> : null}
    </button>
    <Stack direction="horizontal" align="center" className="shrink-0 ps-1">
      {canTime ? <TaskTimerButton appearance="icon" taskId={task.id} taskTitle={task.title} /> : null}
      <TaskMenu task={task} today={today} />
    </Stack>
  </li>
}

/** Rows gathered under their project, so a long list reads as a handful of things. */
export function ProjectTaskGroups({ tasks, today, label, showHours = false, initial = 30 }: { tasks: NativeTask[]; today: string; label: string; showHours?: boolean; initial?: number }) {
  const [limit, setLimit] = useState(initial)
  const groups = groupByProject(tasks.slice(0, limit))
  const more = tasks.length - limit
  return <Stack gap={groups.length > 1 ? 4 : 1}>
    {groups.map((group) => <Stack key={group.id} gap={0.5}>
      <Heading level={3} weight="medium" className="ps-2">
        {group.id === 'p_inbox' ? <Link to="/inbox" className={GROUP_LINK}>Inbox</Link>
          : <Link to="/projects/$id" params={{ id: group.id }} className={GROUP_LINK}>{group.name}</Link>}
      </Heading>
      <ul aria-label={label + ' in ' + group.name}>{group.tasks.map((task) => <TaskRow key={task.id} task={task} today={today} showProject={false} showHours={showHours} />)}</ul>
    </Stack>)}
    {more > 0 ? <Button variant="quiet" size="sm" className="self-start" onClick={() => setLimit((n) => n + 30)}>Show {Math.min(30, more)} more</Button> : null}
  </Stack>
}
const GROUP_LINK = 'inline-flex min-h-6 items-center text-sm text-ink-soft no-underline hover:text-ink hover:underline'
