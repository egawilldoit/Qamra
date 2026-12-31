import { useEffect, useId, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog } from 'radix-ui'
import { Dialog as AstryxDialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { TextInput as AstryxTextInput } from '@astryxdesign/core/TextInput'
import { Stack, StackItem } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Heading } from '@astryxdesign/core/Heading'
import { useToast } from '@astryxdesign/core/Toast'
import { Clock, Play, Plus, Square, Timer, Trash2, X } from 'lucide-react'
import { startOfLocalDay } from '../../domain/time'
import { useSettings } from '../lib/queries'
import { api } from '../lib/api'
import { formatDuration, useNow } from '../lib/format'
import { Button, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import { useIdempotencyKey } from '../lib/idempotency'
import { STATUS_LABEL } from '../lib/task-status'

export type TimerOutcome = 'done' | 'in_progress' | 'blocked' | 'no_change'

export type TimerSessionDto = {
  id: string
  taskId: string
  taskTitle: string
  taskStatus: string
  projectId: string
  projectName: string
  startedAt: number
  endedAt: number | null
  durationSeconds: number | null
  outcome: string | null
  handoffNote: string | null
  localDate: string | null
  revision: number
}

export type TimerOverviewDto = {
  projectId:string|null
  byTask:{taskId:string;taskTitle:string;totalSeconds:number;sessionCount:number}[]
  running: TimerSessionDto | null
  today: string
  weekStart: string
  todaySeconds: number
  weekSeconds: number
  recentTasks: {
    taskId: string
    taskTitle: string
    taskStatus: string
    projectId: string
    projectName: string
    lastStartedAt: number
    totalSeconds: number
  }[]
  recentSessions: TimerSessionDto[]
  byProject: { projectId: string; projectName: string; totalSeconds: number; sessionCount: number }[]
  byDay: { localDate: string; totalSeconds: number; sessionCount: number }[]
}

export const timerKeys = {
  overview: ['native', 'timer'] as const,
}

export const useNativeTimer = (projectId?:string) =>
  useQuery({
    queryKey: projectId?[...timerKeys.overview,'project',projectId]:timerKeys.overview,
    queryFn: ({ signal }) => api<TimerOverviewDto>('/api/native/timer'+(projectId?'?projectId='+encodeURIComponent(projectId):''), { signal }),
  })

function useTimerMutation<TInput>(fn: (input: TInput) => Promise<unknown>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      // ['native'] includes ['native', 'analytics'] through prefix matching.
      void client.invalidateQueries({ queryKey: ['native'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
      void client.invalidateQueries({ queryKey: ['settings'] })
    },
  })
}

export function formatHoursShort(seconds: number): string {
  const mins = Math.round(seconds / 60)
  if (mins <= 0) return '0 min'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h === 0) return m + ' min'
  return h + 'h' + (m ? ' ' + m + 'm' : '')
}

const OUTCOME_OPTIONS: { value: TimerOutcome; label: string }[] = [
  { value: 'in_progress', label: 'Still in progress' },
  { value: 'done', label: 'Done' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'no_change', label: 'No status change' },
]

export function StopTimerDialog({
  session,
  open,
  onOpenChange,
}: {
  session: TimerSessionDto
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [outcome, setOutcome] = useState<TimerOutcome>('in_progress')
  const [note, setNote] = useState('')
  const [blockedReason, setBlockedReason] = useState('')
  const announce = useAnnounce()
  const now = useNow(1000)
  const elapsed = Math.max(0, Math.floor((now - session.startedAt) / 1000))
  const outcomeId = useId()
  const noteId = useId()
  const blockedId = useId()

  const stop = useTimerMutation((body: Record<string, unknown>) =>
    api('/api/native/timer/stop', { method: 'POST', body }),
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    stop.mutate(
      {
        sessionId: session.id,
        outcome,
        handoffNote: note.trim() || null,
        blockedReason: outcome === 'blocked' ? blockedReason.trim() || null : null,
        revision: session.revision,
      },
      {
        onSuccess: () => {
          announce('Timer stopped')
          setNote('')
          setBlockedReason('')
          onOpenChange(false)
        },
      },
    )
  }

  return (
    <AstryxDialog isOpen={open} onOpenChange={onOpenChange} width="28rem" purpose="form" className="qamra-stop-dialog">
      <div className="px-4 pt-4"><DialogHeader title="Stop timer"/></div>
      <div className="p-4">
          <p className="mb-3 text-sm text-ink-soft">
            <span className="font-medium text-ink">{session.taskTitle}</span> ({session.projectName}) ·{' '}
            <span className="tabular-nums">{formatDuration(elapsed)}</span>
          </p>
          <form onSubmit={submit} className="space-y-3">
            <div>
              <label htmlFor={outcomeId} className="mb-1 block text-sm font-medium">
                Outcome
              </label>
              <Select
                id={outcomeId}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as TimerOutcome)}
                className="w-full"
              >
                {OUTCOME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            {outcome === 'blocked' ? (
              <div>
                <label htmlFor={blockedId} className="mb-1 block text-sm font-medium">
                  What is blocking it?
                </label>
                <TextInput
                  id={blockedId}
                  value={blockedReason}
                  maxLength={500}
                  onChange={(e) => setBlockedReason(e.target.value)}
                />
              </div>
            ) : null}
            <div>
              <label htmlFor={noteId} className="mb-1 block text-sm font-medium">
                Where I left off (optional)
              </label>
              <TextArea
                id={noteId}
                rows={3}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Next concrete step when you come back..."
              />
            </div>
            {stop.isError ? (
              <p role="alert" className="text-sm text-warn">
                Could not stop timer. Reload and try again.
              </p>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="quiet" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" pending={stop.isPending}>
                Stop &amp; save
              </Button>
            </div>
          </form>
      </div>
    </AstryxDialog>
  )
}

type TimerPick={id:string;title:string;status:string;projectName:string|null}
export function TimerPickerDialog({open,onOpenChange,projectId}:{open:boolean;onOpenChange:(open:boolean)=>void;projectId?:string}){
  const timer=useNativeTimer().data
  const scopedTimer=useNativeTimer(projectId).data
  const [q,setQ]=useState(''),[term,setTerm]=useState('')
  const announce=useAnnounce()
  const keys=useIdempotencyKey()
  useEffect(()=>{const timeout=setTimeout(()=>setTerm(q.trim().slice(0,120)),200);return()=>clearTimeout(timeout)},[q])
  useEffect(()=>{if(!open){setQ('');setTerm('');keys.reset();start.reset()}},[open])
  const tasks=useQuery({queryKey:['native','timer','picker',projectId??null,term],enabled:open,
    queryFn:({signal})=>api<{data:TimerPick[]}>('/api/native/tasks?view=all_open&timerEligible=1&limit=12'+(projectId?'&projectId='+encodeURIComponent(projectId):'')+(term?'&q='+encodeURIComponent(term):''),{signal})})
  const start=useTimerMutation((body:{taskId:string;switchIfRunning:boolean;idempotencyKey:string})=>api('/api/native/timer/start',{method:'POST',body}))
  const rows=term?tasks.data?.data??[]:[
    ...(scopedTimer?.recentTasks??[]).filter(t=>!['done','canceled','blocked'].includes(t.taskStatus)).map(t=>({id:t.taskId,title:t.taskTitle,status:t.taskStatus,projectName:t.projectName})),
    ...(tasks.data?.data??[])
  ]
  const seen=new Set<string>()
  const picks=rows.filter(t=>t.id!==timer?.running?.taskId&&!['done','canceled','blocked'].includes(t.status)&&!seen.has(t.id)&&Boolean(seen.add(t.id))).slice(0,12)
  return <AstryxDialog isOpen={open} onOpenChange={onOpenChange} purpose="form" className="qamra-stop-dialog">
    <div className="p-4 space-y-3"><DialogHeader title={timer?.running?'Switch timer':'Start timer'}/>
      {timer?.running?<p className="text-sm text-ink-soft">Switching stops the current timer and starts the selected task.</p>:null}
      <AstryxTextInput label="Find a task" type="search" width="100%" value={q} onChange={setQ} placeholder="Search open tasks…"/>
      {tasks.isError?<p role="alert">Could not load tasks.</p>:tasks.isPending?<p>Loading tasks…</p>:!picks.length?<p>No available tasks.</p>:null}
      <ul aria-label="Available tasks" className="max-h-[46dvh] overflow-y-auto divide-y divide-line">
        {picks.map(t=><li key={t.id} className="py-1"><Button variant="quiet" className="w-full justify-start" disabled={start.isPending} onClick={()=>{const body={taskId:t.id,switchIfRunning:Boolean(timer?.running)};start.mutate({...body,idempotencyKey:keys.keyFor(body)},{onSuccess:()=>{keys.reset();announce('Timer started for '+t.title);onOpenChange(false)}})}}>
          <span className="flex min-w-0 items-center gap-2"><Play aria-hidden="true" className="size-4 shrink-0"/><span className="min-w-0 text-left break-words">{t.title} {t.projectName?' · '+t.projectName:''}</span></span>
        </Button></li>)}
      </ul>
      {start.isError?<p role="alert">The timer could not be started. Try again.</p>:null}
      <Button variant="quiet" onClick={()=>onOpenChange(false)}>Cancel</Button>
    </div>
  </AstryxDialog>
}

/** Running native timer shown in the app header; derives elapsed time locally from startedAt. */
export function NativeTimerMark({ session,onStop }: { session: TimerSessionDto;onStop:()=>void }) {
  const now = useNow(1000)
  const elapsed = Math.max(0, Math.floor((now - session.startedAt) / 1000))
  return (
    <Stack direction="horizontal" align="center" gap={2} className="qamra-timer-mark w-full min-w-0 px-3 text-xs min-[760px]:w-auto min-[760px]:px-1">
      <Timer aria-hidden="true" className="size-3.5 shrink-0 text-accent" strokeWidth={2}/>
      <StackItem size="fill" className="min-w-0 min-[760px]:max-w-[9rem] min-[960px]:max-w-[14rem]"><Text size="xsm" weight="medium" maxLines={1}>{session.taskTitle}</Text></StackItem>
      <Text size="xsm" weight="medium" hasTabularNumbers textWrap="nowrap">{formatDuration(elapsed)}</Text>
      <Button variant="quiet" size="sm" className="shrink-0" aria-label={'Stop timer for '+session.taskTitle} onClick={onStop}>Stop</Button>
    </Stack>
  )
}

/** Epoch ms of a wall-clock date and time (HH:MM) in the given IANA zone. */
export function zonedTimeToEpoch(date: string, time: string, zone: string): number {
  const [h = 0, m = 0] = time.split(':').map(Number)
  const wanted = (h * 60 + m) * 60_000
  let instant = startOfLocalDay(date, zone) + wanted
  // Correct for a DST shift between local midnight and the chosen time.
  for (let i = 0; i < 2; i++) {
    const shown = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(instant)
    const get = (t: string) => shown.find((x) => x.type === t)?.value ?? '00'
    const shownDate = get('year') + '-' + get('month') + '-' + get('day')
    const shownMinutes = Number(get('hour')) * 60 + Number(get('minute'))
    const dayDiff = Math.round((Date.parse(shownDate + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86_400_000)
    const diff = dayDiff * 86_400_000 + shownMinutes * 60_000 - wanted
    if (diff === 0) break
    instant -= diff
  }
  return instant
}

function mutationMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * Start, switch or stop the timer for one task. `icon` is the quiet form used in
 * dense rows, `primary` the one main action of the focus panel.
 */
export function TaskTimerButton({ taskId, taskTitle, label, appearance = 'button' }: {
  taskId: string; taskTitle: string; label?: string; appearance?: 'button' | 'icon' | 'primary'
}) {
  const timer = useNativeTimer()
  const running = timer.data?.running ?? null
  const isThisRunning = running?.taskId === taskId
  const [stopOpen, setStopOpen] = useState(false)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const announce = useAnnounce()
  const toast = useToast()
  // A committed start may be observed through refresh even if its response was lost.
  useEffect(()=>{if(isThisRunning)setPendingKey(null)},[isThisRunning])

  const start = useTimerMutation((body: Record<string, unknown>) =>
    api<{session:TimerSessionDto}>('/api/native/timer/start', { method: 'POST', body }),
  )

  if (isThisRunning && running) {
    const name = label ?? 'Stop timer for ' + taskTitle
    const open = () => setStopOpen(true)
    return (
      <>
        {appearance === 'icon'
          ? <IconButton size="sm" label={name} hint="Stop timer" onClick={open} className="text-accent"><Square aria-hidden="true" className="size-3.5 fill-current" /></IconButton>
          : <Button variant="quiet" size={appearance === 'primary' ? 'md' : 'sm'} onClick={open} aria-label={name}>
              <Stack as="span" direction="horizontal" align="center" gap={1.5}><Square aria-hidden="true" className="size-3.5 fill-current" />Stop</Stack>
            </Button>}
        <StopTimerDialog session={running} open={stopOpen} onOpenChange={setStopOpen} />
      </>
    )
  }

  const handleStart = () => {
    const key = pendingKey ?? 'start:' + taskId + ':' + Date.now()
    setPendingKey(key)
    start.mutate(
      { taskId, switchIfRunning: Boolean(running), idempotencyKey: key },
      {
        onSuccess: (result) => {
          setPendingKey(null)
          const session=(result as {session?:TimerSessionDto})?.session
          announce(session?.endedAt!=null?'Previous start already ended. Start again.':running ? 'Switched timer to ' + taskTitle : 'Timer started for ' + taskTitle)
        },
        // Retain the key if the response is lost; the server returns the same session on retry.
        onError: (error) => { toast({ type: 'error', body: mutationMessage(error, 'The timer was not started.') + ' Try again.', uniqueID: 'timer-start' }) },
      },
    )
  }

  const name = label ?? (running ? 'Switch timer to ' : 'Start timer for ') + taskTitle
  if (appearance === 'icon') {
    return <IconButton size="sm" label={name} hint={running ? 'Switch timer to this' : 'Start timer'} pending={start.isPending} onClick={handleStart} className="text-ink-soft">
      <Play aria-hidden="true" className="size-3.5" />
    </IconButton>
  }
  return (
    <Button variant={appearance === 'primary' ? 'primary' : 'quiet'} size={appearance === 'primary' ? 'md' : 'sm'} pending={start.isPending} onClick={handleStart} aria-label={name}>
      <Stack as="span" direction="horizontal" align="center" gap={1.5}><Play aria-hidden="true" className="size-3.5" />{running ? 'Switch' : 'Start'}</Stack>
    </Button>
  )
}

/** The note left when this task was last stopped, if it is among the recent sessions. */
export function useLastNote(taskId: string | undefined): string | null {
  const sessions = useNativeTimer().data?.recentSessions ?? []
  return sessions.find((s) => s.taskId === taskId && s.handoffNote)?.handoffNote ?? null
}

/** One click for "this is finished": logs the running time and completes the task. */
export function useFinishRunning() {
  return useTimerMutation((session: TimerSessionDto) =>
    api('/api/native/timer/stop', { method: 'POST', body: { sessionId: session.id, outcome: 'done', handoffNote: null, blockedReason: null, revision: session.revision } }),
  )
}

function ManualSessionDialog({
  open,
  onOpenChange,
  defaultDate,
  zone,
  tasks,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultDate: string
  zone: string
  tasks: { id: string; title: string; projectName: string }[]
}) {
  const ids = { task: useId(), date: useId(), start: useId(), end: useId(), note: useId() }
  const [taskId, setTaskId] = useState(tasks[0]?.id ?? '')
  const [date, setDate] = useState(defaultDate)
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('09:30')
  const [note, setNote] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [idemKey, setIdemKey] = useState(() => 'manual:' + crypto.randomUUID())
  const announce = useAnnounce()

  const add = useTimerMutation((body: Record<string, unknown>) =>
    api('/api/native/timer/sessions', { method: 'POST', body }),
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setErrorMsg(null)
    const chosenTask = taskId || tasks[0]?.id
    if (!chosenTask) {
      setErrorMsg('Create a task first.')
      return
    }
    // Interpret the entered wall-clock time in the planning zone, the zone used for history and daily totals.
    const startedAt = zonedTimeToEpoch(date, startTime, zone)
    const endedAt = zonedTimeToEpoch(date, endTime, zone)
    if (Number.isNaN(startedAt) || Number.isNaN(endedAt) || endedAt <= startedAt) {
      setErrorMsg('End time must be after start time.')
      return
    }
    add.mutate(
      {
        taskId: chosenTask,
        startedAt,
        endedAt,
        handoffNote: note.trim() || null,
        idempotencyKey: idemKey,
      },
      {
        onSuccess: () => {
          announce('Time logged')
          setNote('')
          setIdemKey('manual:' + crypto.randomUUID())
          onOpenChange(false)
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Could not log session.')
        },
      },
    )
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh_-_2rem)] w-[calc(100vw_-_2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-line bg-surface p-5 text-ink shadow-overlay"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="text-lg font-semibold">Log past time</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X aria-hidden="true" className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          <form onSubmit={submit} className="space-y-3">
            <p className="text-xs text-ink-soft">Times are in the planning time zone ({zone}).</p>
            <div>
              <label htmlFor={ids.task} className="mb-1 block text-sm font-medium">Task</label>
              <Select
                id={ids.task}
                value={taskId || tasks[0]?.id || ''}
                onChange={(e) => setTaskId(e.target.value)}
                className="w-full"
              >
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.projectName})
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor={ids.date} className="mb-1 block text-sm font-medium">Date</label>
                <TextInput id={ids.date} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div>
                <label htmlFor={ids.start} className="mb-1 block text-sm font-medium">Start</label>
                <TextInput id={ids.start} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
              </div>
              <div>
                <label htmlFor={ids.end} className="mb-1 block text-sm font-medium">End</label>
                <TextInput id={ids.end} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
              </div>
            </div>
            <div>
              <label htmlFor={ids.note} className="mb-1 block text-sm font-medium">Note (optional)</label>
              <TextInput id={ids.note} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </div>
            {errorMsg ? (
              <p role="alert" className="text-sm text-warn">
                {errorMsg}
              </p>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="quiet" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" pending={add.isPending} disabled={tasks.length === 0}>
                Save session
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Main timer bar for Today: live clock, continue-last-task chips, manual entry, and history. */
export function NativeTimerPanel({
  availableTasks = [],projectId,projectName,
}: {
  availableTasks?: { id: string; title: string; projectName: string }[]
  projectId?:string;projectName?:string
}) {
  const query = useNativeTimer(projectId)
  const global=useNativeTimer().data
  const [pickerOpen,setPickerOpen]=useState(false)
  const now = useNow(1000)
  const [stopOpen, setStopOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  useEffect(()=>{setStopOpen(false)},[query.data?.running?.id])
  const announce = useAnnounce()
  const settings = useSettings()
  const zone = settings.data?.planningZone ?? 'Africa/Casablanca'

  const start = useTimerMutation((body: Record<string, unknown>) =>
    api('/api/native/timer/start', { method: 'POST', body }),
  )
  const remove = useTimerMutation((s: TimerSessionDto) =>
    api('/api/native/timer/sessions/' + encodeURIComponent(s.id) + '?revision=' + s.revision, { method: 'DELETE' }),
  )

  if (query.isError) {
    return (
      <div role="alert" className="rounded-panel border border-line bg-surface p-3 text-sm">
        Timer could not be loaded.{' '}
        <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!query.data) return null

  const { running, today, weekStart, todaySeconds, weekSeconds, recentTasks, recentSessions, byProject,byTask } = query.data
  const elapsed = running ? Math.max(0, Math.floor((now - running.startedAt) / 1000)) : 0
  // A session is attributed to the local day it started on, so a timer left running
  // past midnight (or from an earlier day) must not inflate today's or this week's total.
  const runningDate = running?.localDate ?? null
  const liveToday = runningDate === today ? elapsed : 0
  const liveWeek = runningDate !== null && runningDate >= weekStart && runningDate <= today ? elapsed : 0

  const taskChoices = [
    ...availableTasks,
    ...recentTasks
      .filter((rt) => !availableTasks.some((t) => t.id === rt.taskId))
      .map((rt) => ({ id: rt.taskId, title: rt.taskTitle, projectName: rt.projectName })),
  ]

  return (
    <section aria-label="Timer" className="rounded-panel border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* basis keeps the title and totals readable on phones; the buttons wrap below instead of squeezing them. */}
        <div className="min-w-0 flex-1 basis-60">
          {running ? (
            <div className="flex flex-wrap items-center gap-2">
              <Timer aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <span className="truncate font-medium">{running.taskTitle}</span>
              <span className="text-sm text-ink-soft">({running.projectName})</span>
              <span className="tabular-nums text-base font-semibold text-ink">{formatDuration(elapsed)}</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-ink-soft">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              <span>{projectId&&global?.running?"Timer running in "+global.running.projectName:"No timer running"}</span>
            </div>
          )}
          <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-ink-soft tabular-nums">
            <span>{projectId?projectName??'This project':'All projects'} · Today: {formatHoursShort(todaySeconds + liveToday)}</span>
            <span>This week: {formatHoursShort(weekSeconds + liveWeek)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {running ? (
            <Button size="sm" onClick={() => setStopOpen(true)}>
              <span className="inline-flex items-center gap-1.5"><Square aria-hidden="true" className="size-3.5 fill-current"/>Stop</span>
            </Button>
          ) : <Button size="sm" onClick={()=>setPickerOpen(true)}><span className="inline-flex items-center gap-1.5"><Play aria-hidden="true" className="size-3.5"/>{global?.running?'Switch timer':'Start timer'}</span></Button>}
          <Button variant="quiet" size="sm" onClick={() => setManualOpen(true)}>
            <span className="inline-flex items-center gap-1.5"><Plus aria-hidden="true" className="size-3.5"/>Log time</span>
          </Button>
          <Button variant="quiet" size="sm" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>
            {showHistory ? 'Hide history' : 'History'}
          </Button>
        </div>
      </div>

      {!global?.running && recentTasks.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className="text-xs font-medium text-ink-soft">Continue:</span>
          {recentTasks.slice(0, 4).map((rt) => (
            <Button
              key={rt.taskId}
              variant="quiet"
              size="sm"
              pending={start.isPending}
              onClick={() =>
                start.mutate(
                  { taskId: rt.taskId, idempotencyKey: 'cont:' + rt.taskId + ':' + Date.now() },
                  { onSuccess: () => announce('Timer started for ' + rt.taskTitle) },
                )
              }
            >
              <span className="inline-flex max-w-full items-center gap-1.5"><Play aria-hidden="true" className="size-3 shrink-0" /><span className="max-w-[16rem] whitespace-normal break-words text-left" title={rt.taskTitle}>{rt.taskTitle}</span></span>
            </Button>
          ))}
          {start.isError ? (
            <p role="alert" className="w-full text-xs text-warn">
              {mutationMessage(start.error, 'The timer was not started.')} Try again.
            </p>
          ) : null}
        </div>
      ) : null}

      {showHistory ? (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          {projectId&&byTask.length>0?<Stack gap={1.5}><Heading level={3} weight="semibold" color="secondary">All-time by task (top 50)</Heading><ul className="divide-y divide-line">{byTask.map(t=><Stack as="li" key={t.taskId} direction="horizontal" justify="between" align="start" gap={3} paddingBlock={2}><StackItem size="fill" className="min-w-0"><Text wordBreak="break-word">{t.taskTitle}</Text></StackItem><Text color="secondary" hasTabularNumbers textWrap="nowrap">{formatHoursShort(t.totalSeconds)}</Text></Stack>)}</ul></Stack>:null}
          {!projectId&&byProject.length > 0 ? (
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">
                All-time by project
              </h3>
              <ul className="grid grid-cols-1 gap-1 text-sm min-[540px]:grid-cols-2">
                {byProject.slice(0, 8).map((p) => (
                  <li key={p.projectId} className="flex items-center justify-between gap-2 rounded-control bg-ground px-2.5 py-1.5">
                    <span className="truncate">{p.projectName}</span>
                    <span className="shrink-0 tabular-nums text-ink-soft">{formatHoursShort(p.totalSeconds)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">
              Recent sessions
            </h3>
            {remove.isError ? (
              <p role="alert" className="mb-1.5 text-xs text-warn">
                {mutationMessage(remove.error, 'The session was not deleted.')} Refresh and try again.
              </p>
            ) : null}
            {recentSessions.length === 0 ? (
              <p className="text-sm text-ink-soft">No sessions recorded yet.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {recentSessions.slice(0, 12).map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{s.taskTitle}</p>
                      <p className="flex flex-wrap gap-x-2 text-xs text-ink-soft tabular-nums">
                        <span>{s.projectName}</span>
                        <span>{s.localDate ?? ''}</span>
                        <span>{s.endedAt === null ? 'Running' : formatHoursShort(s.durationSeconds ?? 0)}</span>
                        {s.outcome ? <span>· {s.outcome==='no_change'?'No status change':STATUS_LABEL[s.outcome as keyof typeof STATUS_LABEL]??'Unknown outcome'}</span> : null}
                      </p>
                      {s.handoffNote ? <p className="mt-0.5 text-xs text-ink-soft">{s.handoffNote}</p> : null}
                    </div>
                    {s.endedAt !== null ? (
                      <IconButton
                        label={'Delete session for ' + s.taskTitle}
                        onClick={() => remove.mutate(s)}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </IconButton>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {running ? <StopTimerDialog session={running} open={stopOpen} onOpenChange={setStopOpen} /> : null}
      <TimerPickerDialog open={pickerOpen} onOpenChange={setPickerOpen} projectId={projectId}/>
      <ManualSessionDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        defaultDate={today}
        zone={zone}
        tasks={taskChoices}
      />
    </section>
  )
}
