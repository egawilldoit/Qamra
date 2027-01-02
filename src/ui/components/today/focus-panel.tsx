import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, Plus, Search, X } from 'lucide-react'
import { Heading } from '@astryxdesign/core/Heading'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Stack, StackItem } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Theme } from '@astryxdesign/core/theme'
import { useToast } from '@astryxdesign/core/Toast'
import { planLoad, suggestTasks } from '../../../domain/day-plan'
import { formatDuration, formatShortDate, useNow } from '../../lib/format'
import { useOpenTask } from '../../lib/task-navigation'
import { Button, IconButton } from '../button'
import { useAnnounce } from '../live-region'
import { formatHours, type NativeTask, type NativeTodayDto } from '../native'
import { qamraTheme } from '../../theme/generated/qamra.js'
import { SkeletonRows } from '../states'
import { StopTimerDialog, TaskTimerButton, useFinishRunning, useLastNote, useNativeTimer, formatHoursShort, type TimerSessionDto } from '../timer'
import { useDayPlan, useToggleDone } from '../work/task-actions'
import { TaskHours } from '../work/task-row'
import { useNativeTaskList } from '../work-tasks'

const MAX_PICKS = 5

/**
 * The lit window: the one strong surface on the page, dark in both themes. It always
 * answers "what do I do now?" with the running task, the next pick, or the question itself.
 */
function Window({ children, label = 'Now' }: { children: ReactNode; label?: string }) {
  return <Theme theme={qamraTheme} mode="dark"><section aria-label={label} data-theme="dark" className="qamra-window rounded-window p-5 text-ink min-[760px]:p-6">{children}</section></Theme>
}

/** Holds the panel's place while the day loads, so nothing jumps when it arrives. */
export function FocusPanelLoading() {
  return <Window><Stack gap={4} role="status" aria-label="Loading">
    <Skeleton width="30%" height="var(--spacing-4)" index={0} />
    <Skeleton width="70%" height="var(--spacing-6)" index={1} />
    <Skeleton width="45%" height="var(--spacing-4)" index={2} />
    <Skeleton width="25%" height="var(--spacing-9)" index={3} />
  </Stack></Window>
}

function TitleButton({ title, onOpen }: { title: string; onOpen?: () => void }) {
  return <Heading level={2} weight="semibold">
    {onOpen
      ? <button type="button" onClick={onOpen} className="line-clamp-3 w-full rounded-chip text-start text-xl break-words text-balance text-ink hover:underline hover:decoration-line-strong hover:underline-offset-4">{title}</button>
      : <span className="line-clamp-3 text-xl break-words text-balance text-ink">{title}</span>}
  </Heading>
}

function StepMarks({ done, total }: { done: number; total: number }) {
  if (!total) return null
  return <Stack direction="horizontal" align="center" gap={2}>
    <Stack as="span" direction="horizontal" gap={1} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => <span key={i} className={'h-1.5 w-5 rounded-full ' + (i < done ? 'bg-accent-fill' : 'bg-line-strong')} />)}
    </Stack>
    <Text size="xsm" color="secondary" hasTabularNumbers>{done} of {total} done</Text>
  </Stack>
}

function LastNote({ taskId }: { taskId: string }) {
  const note = useLastNote(taskId)
  if (!note) return null
  return <Text as="p" display="block" color="secondary" wordBreak="break-word" maxLines={3}>Where you left off: {note}</Text>
}

function RunningNow({ session, task, today, marks, onStop }: { session: TimerSessionDto; task: NativeTask | undefined; today: string; marks: ReactNode; onStop: () => void }) {
  const now = useNow(1000)
  const open = useOpenTask()
  const finish = useFinishRunning()
  const toast = useToast()
  const announce = useAnnounce()
  const elapsed = Math.max(0, Math.floor((now - session.startedAt) / 1000))
  const estimate = task?.estimateMinutes ?? null
  const hours = task ? formatHours(task, today) : ''
  const over = estimate !== null && elapsed > estimate * 60
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}><Text color="secondary" weight="medium">Working on</Text>{marks}</Stack>
    <Stack gap={1.5}>
      <TitleButton title={session.taskTitle} onOpen={task ? () => open(task) : undefined} />
      <Stack direction="horizontal" wrap="wrap" gap={3}>{hours ? <Text hasTabularNumbers>{hours}</Text> : null}<Text color="secondary">{session.projectName}</Text></Stack>
      <LastNote taskId={session.taskId} />
    </Stack>
    <Stack direction="horizontal" align="end" justify="between" wrap="wrap" gap={3}>
      <Stack gap={0}>
        <span role="timer" aria-label="Time on this task" className="text-clock font-medium tabular-nums text-ink">{formatDuration(elapsed)}</span>
        {estimate ? <Text size="xsm" color="secondary">{over ? 'Past the ' + estimate + ' min estimate' : 'Estimated ' + estimate + ' min'}</Text> : null}
      </Stack>
      <Stack direction="horizontal" gap={2}>
        <Button variant="quiet" aria-label="Stop timer in Now card" onClick={onStop}>Stop</Button>
        <Button pending={finish.isPending} onClick={() => finish.mutate(session, {
          onSuccess: () => { announce('Task completed'); toast({ body: elapsed < 60 ? 'Completed.' : 'Completed. ' + formatHoursShort(elapsed) + ' logged.', uniqueID: 'task-action' }) },
          onError: () => { toast({ type: 'error', body: 'The timer was not stopped. Try again.', uniqueID: 'task-action' }) },
        })}><Stack as="span" direction="horizontal" align="center" gap={1.5}><Check aria-hidden="true" className="size-4" />Done</Stack></Button>
      </Stack>
    </Stack>
  </Stack>
}

function NextUp({ task, marks, today, onEdit }: { task: NativeTask; marks: ReactNode; today: string; onEdit: () => void }) {
  const open = useOpenTask()
  const plan = useDayPlan()
  const done = useToggleDone(task)
  const hours = formatHours(task, today)
  const facts = [task.projectName ?? 'Inbox', task.estimateMinutes ? task.estimateMinutes + ' min' : null,
    task.dueDate ? (task.dueDate === today ? 'Due today' : (task.dueDate < today ? 'Was due ' : 'Due ') + formatShortDate(task.dueDate, today)) : null].filter(Boolean)
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}><Text color="secondary" weight="medium">Next up</Text>{marks}</Stack>
    <Stack gap={1.5}>
      <TitleButton title={task.title} onOpen={() => open(task)} />
      <Stack direction="horizontal" wrap="wrap" gap={3}>{hours ? <Text hasTabularNumbers>{hours}</Text> : null}{facts.map((f) => <Text key={f} color="secondary">{f}</Text>)}</Stack>
      <LastNote taskId={task.id} />
    </Stack>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
      <TaskTimerButton appearance="primary" taskId={task.id} taskTitle={task.title} />
      <Button variant="quiet" pending={done.pending} aria-label={'Mark next pick done'} onClick={done.toggle}>Done</Button>
      {plan && plan.picks.length > 1 ? <Button variant="quiet" pending={plan.pending} onClick={() => plan.save([...plan.picks.filter((p) => p.id !== task.id), task])}>Later</Button> : null}
      <StackItem size="fill" />
      <Button variant="ghost" size="sm" onClick={onEdit}>Change plan</Button>
    </Stack>
  </Stack>
}

function Candidate({ task, today, reason, disabled, onPick }: { task: NativeTask; today: string; reason: string; disabled: boolean; onPick: () => void }) {
  return <li className="flex min-w-0 items-center rounded-control transition-colors duration-150 hover:bg-bubble/70 focus-within:bg-bubble/70">
    <button type="button" disabled={disabled} onClick={onPick}
      className="group/pick flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-control py-1.5 ps-2 text-start disabled:opacity-50">
      <span className="sr-only">Pick </span>
      <Stack as="span" align="center" justify="center" className="size-6 shrink-0 rounded-full border-2 border-line-strong text-ink-soft transition-colors duration-150 group-hover/pick:border-accent group-hover/pick:text-accent">
        <Plus aria-hidden="true" className="size-3.5" />
      </Stack>
      <span className="flex min-w-0 flex-1 flex-col min-[760px]:flex-row min-[760px]:items-center min-[760px]:gap-4">
        <span className="line-clamp-2 min-w-0 flex-1 text-base leading-snug break-words text-ink min-[760px]:line-clamp-1 min-[760px]:break-all">{task.title}</span>
        <span className={'flex min-w-0 shrink-0 gap-x-3 text-xs text-ink-soft' + (formatHours(task, today) ? ' flex-wrap' : '')}><TaskHours task={task} today={today} /><span className="shrink-0">{reason}</span><span className="min-w-0 max-w-40 truncate">{task.projectName ?? 'Inbox'}</span></span>
      </span>
    </button>
    <TaskTimerButton appearance="icon" taskId={task.id} taskTitle={task.title} />
  </li>
}

/** Choosing the day in place: ranked suggestions with a reason, or a search over everything open. */
function PlanChooser({ data, onClose }: { data: NativeTodayDto; onClose?: () => void }) {
  const plan = useDayPlan()
  const recent = useNativeTimer().data?.recentTasks ?? []
  const [picks, setPicks] = useState<NativeTask[]>(data.sections.picks)
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => { const t = setTimeout(() => setTerm(query.trim().slice(0, 120)), 200); return () => clearTimeout(t) }, [query])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const announce = useAnnounce()
  useEffect(() => { if (onClose) headingRef.current?.focus() }, [])
  const pool = useNativeTaskList({ view: 'all_open', planEligible: true, limit: 100, planningDate: data.date })
  const found = useNativeTaskList({ view: 'all_open', planEligible: true, q: term, limit: 8, planningDate: data.date, enabled: term !== '' })
  const poolRows = pool.data?.pages[0]?.data ?? []
  const foundRows = found.data?.pages[0]?.data ?? []
  const openToday = data.tasks.filter((t) => t.status !== 'done')
  const suggestions = useMemo(
    () => suggestTasks([...openToday, ...poolRows], data.date, recent, Date.now(), 6 + data.sections.picks.length),
    [data, pool.data, recent.length],
  )
  // The rows below stay live while choosing. Carry their changes into this draft instead of overwriting them on save.
  const saved = useRef(data.sections.picks)
  const seenToday = useRef(new Set<string>())
  useEffect(() => {
    const before = new Set(saved.current.map((t) => t.id))
    const now = new Set(data.sections.picks.map((t) => t.id))
    saved.current = data.sections.picks
    const open = new Set([...openToday, ...poolRows].map((t) => t.id))
    const gone = (id: string) => (before.has(id) && !now.has(id)) || (seenToday.current.has(id) && !open.has(id))
    const joined = data.sections.picks.filter((t) => !before.has(t.id))
    setPicks((old) => {
      const kept = old.filter((t) => !gone(t.id))
      const added = joined.filter((t) => !kept.some((k) => k.id === t.id))
      return kept.length === old.length && !added.length ? old : [...kept, ...added].slice(0, MAX_PICKS)
    })
    for (const t of openToday) seenToday.current.add(t.id)
  }, [data, pool.data])
  const pickedIds = new Set(picks.map((p) => p.id))
  const rows = (term ? foundRows.map((task) => ({ task, reason: '' })) : suggestions.filter((s) => !pickedIds.has(s.task.id)).slice(0, 6))
    .filter((s) => !pickedIds.has(s.task.id))
  const toggle = (task: NativeTask) => {
    setPicks((old) => (old.some((p) => p.id === task.id) ? old.filter((p) => p.id !== task.id) : [...old, task].slice(0, MAX_PICKS)))
    if (term) setQuery('')
  }
  // Picking removes the row that held focus. Keep the keyboard where it was.
  const pick = (task: NativeTask, index: number) => {
    toggle(task)
    announce('Picked ' + task.title + ', ' + Math.min(picks.length + 1, MAX_PICKS) + ' of up to ' + MAX_PICKS)
    requestAnimationFrame(() => {
      if (term) { searchRef.current?.focus(); return }
      const left = listRef.current?.querySelectorAll<HTMLButtonElement>('li > button:first-child:not(:disabled)')
      const target = left?.[Math.min(index, left.length - 1)]
      ;(target ?? headingRef.current)?.focus({ preventScroll: true })
    })
  }
  const target = data.capacity.freeMinutes ?? data.capacity.targetMinutes
  // A task may have been edited since it was picked. Show and send its latest known version.
  const fresh = new Map([...poolRows, ...foundRows, ...openToday].map((t) => [t.id, t]))
  const draft = picks.map((p) => fresh.get(p.id) ?? p)
  const save = () => plan?.save(draft, onClose)
  const load = planLoad(draft)
  return <Stack gap={4}>
    <Stack gap={1}>
      <Heading level={2} weight="semibold" ref={headingRef} tabIndex={-1} className="text-xl text-balance text-ink">{onClose ? 'Change today’s plan' : 'What will you work on today?'}</Heading>
      <Text as="p" display="block" color="secondary">Pick up to five, in the order you will do them. One is enough.</Text>
    </Stack>
    {picks.length ? <ol aria-label="Picked for today">
      {draft.map((task, i) => <li key={task.id} className="flex min-w-0 items-center gap-1">
        <button type="button" onClick={() => toggle(task)} className="group/pick flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-control px-2 py-1.5 text-start hover:bg-bubble/70">
          <span className="sr-only">Remove </span>
          <Stack as="span" align="center" justify="center" className="size-6 shrink-0 rounded-full bg-accent-fill text-xs font-semibold tabular-nums text-accent-ink">
            <span aria-hidden="true" className="group-hover/pick:hidden">{i + 1}</span><X aria-hidden="true" className="hidden size-3.5 group-hover/pick:block" />
          </Stack>
          <span className="flex min-w-0 flex-1 flex-col min-[760px]:flex-row min-[760px]:items-center min-[760px]:gap-4">
            <span className="line-clamp-2 min-w-0 flex-1 text-base font-medium leading-snug break-words text-ink">{task.title}</span>
            {formatHours(task, data.date) ? <span className="flex shrink-0 text-xs text-ink-soft"><TaskHours task={task} today={data.date} /></span> : null}
          </span>
        </button>
        {i > 0 ? <IconButton size="sm" label={'Move ' + task.title + ' up'} hint="Move up" onClick={() => setPicks((old) => { const next = [...old]; [next[i - 1], next[i]] = [next[i]!, next[i - 1]!]; return next })}><ArrowUp aria-hidden="true" className="size-4" /></IconButton> : null}
      </li>)}
    </ol> : null}
    <Stack gap={1.5}>
      <TextInput ref={searchRef} type="search" label="Find a task to pick" isLabelHidden value={query} onChange={setQuery} controlClassName="pointer-coarse:min-h-11" placeholder="Find any open task" startIcon={<Search aria-hidden="true" className="size-4" />} width="100%" />
      {pool.isLoading || (term && found.isLoading) ? <SkeletonRows rows={3} />
        : (term ? found : pool).isError ? <Text role="alert" color="secondary">Tasks could not be loaded. Check the connection and try again.</Text>
        : rows.length ? <ul ref={listRef} aria-label={term ? 'Matching tasks' : 'Suggested for today'}>
            {rows.map(({ task, reason }, index) => <Candidate key={task.id} task={task} today={data.date} reason={reason} disabled={picks.length >= MAX_PICKS} onPick={() => pick(task, index)} />)}
          </ul>
        : <Text color="secondary">{term ? 'No open task matches.' : picks.length ? 'Nothing else needs you today.' : 'No open tasks. Add one below to get started.'}</Text>}
    </Stack>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
      <Button disabled={!picks.length} pending={plan?.pending} onClick={save}>Save plan</Button>
      {onClose ? <Button variant="ghost" onClick={onClose}>Cancel</Button> : null}
      {load ? <Text size="sm" color="secondary" hasTabularNumbers>{load.text}{target !== null && load.minutes > target ? '. That is more than the ' + formatHoursShort(target * 60) + ' you have' : ''}</Text> : null}
    </Stack>
  </Stack>
}

export function FocusPanel({ data, onShutdown }: { data: NativeTodayDto; onShutdown: () => void }) {
  const timer = useNativeTimer()
  const session = timer.data?.running ?? null
  const [editing, setEditing] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  useEffect(() => setStopOpen(false), [session?.id])
  const { picks, done } = data.sections
  const finished = done.filter((t) => t.todayPickDate === data.date).length
  const total = picks.length + finished
  const marks = <StepMarks done={finished} total={total} />
  const next = picks[0]
  const closed = data.plan.shutdownAt !== null
  const task = session ? data.tasks.find((t) => t.id === session.taskId) : undefined
  // Asking "what will you work on?" before knowing a timer runs would be the wrong question.
  if (timer.isPending) return <FocusPanelLoading />
  return <>
    <Window>
      {editing && !closed ? <PlanChooser data={data} onClose={() => setEditing(false)} />
        : session ? <Stack gap={4}>
            <RunningNow session={session} task={task} today={data.date} marks={marks} onStop={() => setStopOpen(true)} />
            {!total && !closed ? <Button variant="ghost" size="sm" className="self-start" onClick={() => setEditing(true)}>Plan the rest of the day</Button> : null}
          </Stack>
        : closed ? <Stack gap={1.5}>
            <Heading level={2} weight="semibold" className="text-xl text-ink">The day is closed</Heading>
            <Text as="p" display="block" color="secondary" wordBreak="break-word">{data.plan.note || 'Nothing left to decide. The plan starts fresh tomorrow.'}</Text>
          </Stack>
        : next ? <NextUp task={next} marks={marks} today={data.date} onEdit={() => setEditing(true)} />
        : finished ? <Stack gap={4}>
            <Stack gap={1.5}>
              <Heading level={2} weight="semibold" className="text-xl text-ink">Today’s plan is done</Heading>
              <Text as="p" display="block" color="secondary">{finished === 1 ? 'The task you picked is finished' : 'All ' + finished + ' picks are finished'}{data.trackedSeconds > 0 ? ', with ' + formatHoursShort(data.trackedSeconds) + ' tracked.' : '.'}</Text>
            </Stack>
            <Stack direction="horizontal" wrap="wrap" gap={2}><Button onClick={onShutdown}>Shut down the day</Button><Button variant="quiet" onClick={() => setEditing(true)}>Pick more</Button></Stack>
          </Stack>
        : <PlanChooser data={data} />}
    </Window>
    {session ? <StopTimerDialog key={session.id} session={session} open={stopOpen} onOpenChange={setStopOpen} /> : null}
  </>
}
