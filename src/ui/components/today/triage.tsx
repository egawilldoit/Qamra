import { type ComponentProps, lazy, Suspense, useState } from 'react'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import type { DateInput as DateInputType } from '@astryxdesign/core/DateInput'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack, StackItem } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { daysAgo, overdueSince } from '../../../domain/day-plan'
import { formatTimes } from '../../../domain/task-times'
import { addDays, daysBetween } from '../../../domain/time'
import { useOpenTask } from '../../lib/task-navigation'
import { Button } from '../button'
import type { NativeTask } from '../native'
import { ErrorState } from '../states'
import { ACTION_LABEL, taskRef, useBulk, useTaskAction, type Action } from '../work/task-actions'
import { TaskMenu } from '../work/task-row'
const DateInput = lazy(() => import('@astryxdesign/core/DateInput').then((m) => ({ default: m.DateInput })))

const BULK_ACTIONS: Action[] = ['today', 'reschedule', 'someday', 'drop']

/** The hours follow the day they were planned for, so they do not read as today's. */
function slippedText(task: NativeTask, date: string): string {
  const since = overdueSince(task, date) ?? date
  return (task.plannedForDate ? 'Planned ' : 'Was due ') + daysAgo(daysBetween(since, date)) +
    (task.plannedForDate && task.startTime && task.endTime ? ', ' + formatTimes(task.startTime, task.endTime) : '')
}

/** One old task at a time. Each answer moves on by itself, and can be undone. */
function DecideOne({ tasks, date }: { tasks: NativeTask[]; date: string }) {
  const [skipped, setSkipped] = useState<string[]>([])
  const open = useOpenTask()
  const { run, pending } = useTaskAction(date)
  const queue = tasks.filter((t) => !skipped.includes(t.id))
  const task = queue[0]
  if (!task) return <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
    <Text color="secondary">You skipped the rest.</Text><Button size="sm" variant="quiet" onClick={() => setSkipped([])}>Go through them again</Button>
  </Stack>
  const answers: { label: string; act: () => void }[] = [
    { label: 'Do today', act: () => run(task, 'today') },
    { label: 'Tomorrow', act: () => run(task, 'reschedule', { days: 1 }) },
    { label: 'Next week', act: () => run(task, 'reschedule', { days: 7 }) },
    { label: 'Someday', act: () => run(task, 'someday') },
    { label: 'Drop', act: () => run(task, 'drop') },
  ]
  return <Stack gap={3} className="rounded-panel border border-line bg-surface p-4" role="group" aria-label="Decide one overdue task">
    <Stack gap={1}>
      <Heading level={3} weight="medium"><button type="button" onClick={() => open(task)} className="line-clamp-3 rounded-chip text-start text-base break-words text-ink hover:underline">{task.title}</button></Heading>
      <Stack direction="horizontal" wrap="wrap" gap={3}><Text size="sm" color="secondary">{task.projectName ?? 'Inbox'}</Text><Text size="sm" color="secondary">{slippedText(task, date)}</Text></Stack>
    </Stack>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={1.5}>
      {answers.map(({ label, act }) => <Button key={label} size="sm" variant="quiet" disabled={pending} onClick={act}>{label}</Button>)}
      <StackItem size="fill" />
      <Text size="xsm" color="secondary" hasTabularNumbers>{queue.length} left</Text>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setSkipped((old) => [...old, task.id])}>Skip</Button>
    </Stack>
  </Stack>
}

function DecideMany({ tasks, date }: { tasks: NativeTask[]; date: string }) {
  const [selected, setSelected] = useState<string[]>([])
  const [limit, setLimit] = useState(12)
  const [confirm, setConfirm] = useState<{ action: Action; rows: NativeTask[] } | null>(null)
  const [newDate, setNewDate] = useState(addDays(date, 1))
  const [dateError, setDateError] = useState(false)
  const bulk = useBulk(date)
  const openTask = useOpenTask()
  const chosen = tasks.filter((t) => selected.includes(t.id))
  const visible = tasks.slice(0, limit)
  const begin = (action: Action) => { setConfirm({ action, rows: chosen }); setNewDate(addDays(date, 1)); setDateError(false); bulk.reset() }
  const apply = () => {
    if (!confirm) return
    const { action, rows } = confirm
    bulk.mutate(rows.map((t) => ({ ...taskRef(t), action, ...(action === 'reschedule' ? { date: newDate } : {}) })), { onSuccess: () => { setSelected([]); setConfirm(null) } })
  }
  return <Stack gap={2}>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={2} className="min-h-9 px-2">
      <CheckboxInput label={chosen.length ? chosen.length + ' selected' : 'Select all shown'}
        value={visible.length > 0 && visible.every((t) => selected.includes(t.id)) ? true : chosen.length ? 'indeterminate' : false}
        onChange={() => setSelected(chosen.length ? [] : visible.slice(0, 50).map((t) => t.id))} />
      {chosen.length ? BULK_ACTIONS.map((action) => <Button key={action} size="sm" variant="quiet" aria-label={ACTION_LABEL[action] + ' selected'} onClick={() => begin(action)}>{ACTION_LABEL[action]}</Button>) : null}
    </Stack>
    <ul aria-label="Overdue tasks">
      {visible.map((task) => <li key={task.id} className="flex min-w-0 items-center gap-2 rounded-control ps-2 hover:bg-bubble/60 focus-within:bg-bubble/60">
        <CheckboxInput label={'Select ' + task.title} isLabelHidden value={selected.includes(task.id)} isDisabled={!selected.includes(task.id) && chosen.length >= 50}
          onChange={(value) => setSelected(value ? [...chosen.map((t) => t.id), task.id] : chosen.filter((t) => t.id !== task.id).map((t) => t.id))} />
        <button type="button" onClick={() => openTask(task)} className="flex min-h-10 min-w-0 flex-1 flex-col justify-center rounded-chip py-1.5 text-start min-[760px]:flex-row min-[760px]:items-center min-[760px]:gap-4">
          <span className="line-clamp-2 min-w-0 flex-1 text-base leading-snug break-words text-ink min-[760px]:line-clamp-1 min-[760px]:break-all">{task.title}</span>
          <span className={'flex min-w-0 shrink-0 gap-x-3 text-xs text-ink-soft' + (task.startTime ? ' flex-wrap' : '')}><span className={task.startTime ? 'shrink-0 tabular-nums' : undefined}>{slippedText(task, date)}</span><span className="max-w-40 truncate">{task.projectName ?? 'Inbox'}</span></span>
        </button>
        <TaskMenu task={task} today={date} />
      </li>)}
    </ul>
    {limit < tasks.length ? <Button variant="quiet" size="sm" className="self-start" onClick={() => setLimit((n) => n + 20)}>Show {Math.min(20, tasks.length - limit)} more</Button> : null}
    <Dialog isOpen={!!confirm} onOpenChange={(open) => { if (!open && !bulk.isPending) setConfirm(null) }} purpose="form" className="qamra-stop-dialog">
      {confirm ? <Stack gap={3} className="p-4">
        <DialogHeader title={ACTION_LABEL[confirm.action] + ': ' + confirm.rows.length + ' task' + (confirm.rows.length === 1 ? '' : 's')} />
        <Text wordBreak="break-word">{confirm.action === 'drop' ? 'These tasks are canceled. Their history and tracked time stay.' : confirm.action === 'reschedule' ? 'Only the planned day moves. Due dates stay as they are.' : confirm.action === 'someday' ? 'These tasks leave the active lists until you bring them back.' : 'These tasks join today’s list.'}</Text>
        <ul className="max-h-(--confirmation-list-height) list-disc overflow-y-auto ps-5">{confirm.rows.map((t) => <li key={t.id}><Text wordBreak="break-word">{t.title}</Text></li>)}</ul>
        {confirm.action === 'reschedule' ? <Stack gap={1}>
          <Stack direction="horizontal" wrap="wrap" gap={1}><Button size="sm" variant="quiet" onClick={() => setNewDate(addDays(date, 1))}>Tomorrow</Button><Button size="sm" variant="quiet" onClick={() => setNewDate(addDays(date, 7))}>Next week</Button></Stack>
          <Suspense fallback={<Text color="secondary">Loading date picker…</Text>}><DateInput label="New plan date" value={(newDate || undefined) as ComponentProps<typeof DateInputType>['value']} min={addDays(date, 1) as ComponentProps<typeof DateInputType>['min']} onChange={(v) => setNewDate(v ?? '')} onEntryErrorChange={(e) => setDateError(!!e)} width="100%" /></Suspense>
        </Stack> : null}
        {bulk.isError ? <ErrorState error={bulk.error} /> : null}
        <Stack direction="horizontal" justify="end" gap={2} wrap="wrap">
          <Button variant="quiet" onClick={() => setConfirm(null)} disabled={bulk.isPending}>Cancel</Button>
          <Button variant={confirm.action === 'drop' ? 'danger' : 'primary'} pending={bulk.isPending} disabled={confirm.action === 'reschedule' && (!newDate || newDate <= date || dateError)} onClick={apply}>Confirm {ACTION_LABEL[confirm.action]}</Button>
        </Stack>
      </Stack> : null}
    </Dialog>
  </Stack>
}

/** Old promises stay one calm line until the owner wants to deal with them. */
export function OverdueTriage({ tasks, date }: { tasks: NativeTask[]; date: string }) {
  const [mode, setMode] = useState<'closed' | 'one' | 'list'>('closed')
  if (!tasks.length) return null
  const toggle = (next: 'one' | 'list') => setMode((old) => (old === next ? 'closed' : next))
  return <section aria-label="Overdue"><Stack gap={2}>
    <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
      <Stack direction="horizontal" align="center" gap={2}><Heading level={2} weight="semibold">Overdue</Heading><Text color="secondary" hasTabularNumbers>{tasks.length}</Text></Stack>
      <Stack direction="horizontal" gap={1}>
        <Button size="sm" variant="quiet" aria-expanded={mode === 'one'} onClick={() => toggle('one')}>{mode === 'one' ? 'Close' : 'Decide one by one'}</Button>
        <Button size="sm" variant="ghost" aria-expanded={mode === 'list'} onClick={() => toggle('list')}>{mode === 'list' ? 'Hide list' : 'Show list'}</Button>
      </Stack>
    </Stack>
    {mode === 'one' ? <DecideOne tasks={tasks} date={date} /> : mode === 'list' ? <DecideMany tasks={tasks} date={date} />
      : <Text as="p" display="block" color="secondary">Their day has passed. Give each one a new day, or let it go.</Text>}
  </Stack></section>
}
