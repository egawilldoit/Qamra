import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MoreHorizontal, Pin, PinOff } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { Button, IconButton, Select, TextInput } from './button'
import { TaskTimerButton } from './timer'
import { formatTimes } from '../../domain/task-times'
import { localDate } from '../../domain/time'
import { useSettings } from '../lib/queries'
import { Section } from './section'
import { api } from '../lib/api'
import { formatShortDate } from '../lib/format'
import { useIdempotencyKey } from '../lib/idempotency'

import { STATUS_LABEL, type NativeTaskStatus } from '../lib/task-status'
export { STATUS_LABEL, type NativeTaskStatus } from '../lib/task-status'
export type NativeProjectStatus = 'planned' | 'active' | 'done' | 'paused' | 'archived'

export type NativeSubtask = { id: string; taskId: string; title: string; completed: boolean; sortOrder: number }
export type NativeRecurrence = {
  rule: string
  anchorDate: string
  timezone: string
  nextOccurrenceDate: string
  lastGeneratedAt?: string | null
}

export const RECURRENCE_RULES: { value: string; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekly:monday', label: 'Weekly on Monday' },
  { value: 'weekly:tuesday', label: 'Weekly on Tuesday' },
  { value: 'weekly:wednesday', label: 'Weekly on Wednesday' },
  { value: 'weekly:thursday', label: 'Weekly on Thursday' },
  { value: 'weekly:friday', label: 'Weekly on Friday' },
  { value: 'weekly:saturday', label: 'Weekly on Saturday' },
  { value: 'weekly:sunday', label: 'Weekly on Sunday' },
  { value: 'monthly:day-of-month', label: 'Monthly' },
]

export function recurrenceLabel(rule: string | null | undefined): string {
  if (!rule) return 'Does not repeat'
  return RECURRENCE_RULES.find((r) => r.value === rule)?.label ?? rule
}

/** The planned day as rows show it, with its hours: "Jan 5, 09:00–10:00". */
export function formatPlanned(task: Pick<NativeTask, 'plannedForDate' | 'startTime' | 'endTime'>, today?: string): string {
  const day = task.plannedForDate ? formatShortDate(task.plannedForDate, today) : ''
  return day && task.startTime && task.endTime ? day + ', ' + formatTimes(task.startTime, task.endTime) : day
}

/** The hours of a task as Today shows them. On any other day than today they come with that day. Empty without hours. */
export function formatHours(task: Pick<NativeTask, 'plannedForDate' | 'startTime' | 'endTime'>, today: string): string {
  if (!task.plannedForDate || !task.startTime || !task.endTime) return ''
  return task.plannedForDate === today ? formatTimes(task.startTime, task.endTime) : formatPlanned(task, today)
}

export type NativeTask = {
  id: string
  projectId: string
  projectName: string | null
  title: string
  description: string | null
  blockedReason?: string | null
  status: NativeTaskStatus
  priority: 'low' | 'medium' | 'high' | 'urgent'
  estimateMinutes: number | null
  focusPin: boolean
  someday:boolean
  evening:boolean
  todayPickDate:string|null
  todayPickRank:number|null
  startDate:string|null
  dueDate: string | null
  plannedForDate: string | null
  /** Local HH:MM on the planned day, both or neither. */
  startTime: string | null
  endTime: string | null
  recurrence?: NativeRecurrence | null
  completedAt: number | null
  archivedAt: number | null
  revision: number
  subtasks?: NativeSubtask[]
}
export type NativeLink = { id: string; source: string; type: string; nativeId: string; label: string | null }
export type NativeProject = {
  id: string
  name: string
  description: string | null
  status: NativeProjectStatus
  archived: boolean
  isInbox: boolean
  area: { id: string; name: string; color: string | null; icon: string | null } | null
  revision: number
  tasks: { total: number; open: number; done: number }
  trackedSeconds: number
  links: NativeLink[]
}
export type NativeProjectsDto = { data: NativeProject[]; areas: { id: string; name: string }[] }
export type NativeProjectDetailDto = { project: NativeProject; tasks: NativeTask[] }
export type DayPlanDto={date:string;plannedAt:number|null;shutdownAt:number|null;note:string|null;pickIds:string[];revision:number}
export type NativeTodayDto = { date: string; planningZone: string; tasks: NativeTask[]; trackedSeconds: number; egaSyncEnabled: boolean; sections:{picks:NativeTask[];also:NativeTask[];overdue:NativeTask[];evening:NativeTask[];done:NativeTask[]};plan:DayPlanDto;truncated:boolean;capacity:{targetMinutes:number|null;freeMinutes:number|null;source:string} }

export const PROJECT_STATUS_LABEL: Record<NativeProjectStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  done: 'Done',
  paused: 'Paused',
  archived: 'Archived',
}
const STATUSES = Object.keys(STATUS_LABEL) as NativeTaskStatus[]

export function formatTracked(seconds: number): string {
  if (seconds <= 0) return 'No time tracked'
  const minutes = Math.round(seconds / 60)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return m + ' min tracked'
  return h + ' h' + (m ? ' ' + m + ' min' : '') + ' tracked'
}

const nativeKeys = {
  projects: ['native', 'projects'] as const,
  project: (id: string) => ['native', 'project', id] as const,
  today: (date?: string) => ['native', 'today', date ?? ''] as const,
  sync: ['native', 'sync'] as const,
}

export const useNativeProjects = (includeArchived=false) =>
  useQuery({ queryKey: includeArchived?[...nativeKeys.projects,'all']:nativeKeys.projects, queryFn: ({ signal }) => api<NativeProjectsDto>('/api/native/projects'+(includeArchived?'?includeArchived=1':''), { signal }) })

export const useNativeProject = (id: string, enabled = true) =>
  useQuery({
    queryKey: nativeKeys.project(id),
    enabled,
    queryFn: ({ signal }) => api<NativeProjectDetailDto>('/api/native/projects/' + encodeURIComponent(id), { signal }),
  })

export const useNativeToday = (date?: string, enabled = true,currentDay?:boolean) =>
  useQuery({
    queryKey: [...nativeKeys.today(date),currentDay??null],
    enabled,
    queryFn: ({ signal }) => api<NativeTodayDto>('/api/native/today' + (date ? '?date=' + encodeURIComponent(date) : ''), { signal }),
  })

function useNativeMutation<TInput>(fn: (input: TInput) => Promise<unknown>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      // ['native'] includes ['native', 'analytics'] through prefix matching.
      void client.invalidateQueries({ queryKey: ['native'] })
      // Shared caches: settings carry the revision a preference save sends, and project lists show native counts.
      void client.invalidateQueries({ queryKey: ['settings'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
    },
  })
}

export function useNativeProjectCreate(){
  const keys=useIdempotencyKey(),client=useQueryClient()
  const mutation=useMutation({mutationFn:(name:string)=>{
    const payload={name:name.trim()}
    return api<NativeProject>('/api/native/projects',{method:'POST',body:{...payload,idempotencyKey:keys.keyFor(payload)}})
  },onSuccess:()=>keys.reset(),onSettled:()=>{
    for(const key of ['native','projects','project-links','settings'])void client.invalidateQueries({queryKey:[key]})
  }})
  return {...mutation,resetCreateKey:keys.reset}
}

const enc = encodeURIComponent

export const useEgaSync = () =>
  useQuery({ queryKey: nativeKeys.sync, queryFn: ({ signal }) => api<{ egaSyncEnabled: boolean }>('/api/native/sync', { signal }) })

function QueryError({ what, retry }: { what: string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 py-2">
      <p className="text-sm">{what} could not be read.</p>
      <Button variant="quiet" size="sm" onClick={retry}>Try again</Button>
    </div>
  )
}

export function NativeProjectsSection() {
  const query = useNativeProjects()
  const [name, setName] = useState('')
  const inputId = useId()
  const create = useNativeProjectCreate()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    create.mutate(trimmed, { onSuccess: () => setName((current) => (current.trim() === trimmed ? '' : current)) })
  }
  return (
    <Section title="Tasks by project">
      <form onSubmit={submit} className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="mb-1 block text-sm font-medium">New project</label>
          <TextInput id={inputId} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <Button type="submit" pending={create.isPending} disabled={!name.trim()}>Add project</Button>
      </form>
      {create.isError ? <p role="alert" className="mb-2 text-sm">The project was not added. Try again.</p> : null}
      {query.isError ? <QueryError what="Native projects" retry={() => void query.refetch()} /> : null}
      {query.data ? (
        <ul className="divide-y divide-line">
          {query.data.data.map((project) => (
            <li key={project.id}>
              <Link
                to="/projects/$id"
                params={{ id: project.id }}
                className="flex min-h-14 min-w-0 flex-col justify-center gap-1 px-3 py-2.5 text-ink no-underline hover:bg-surface min-[760px]:px-4"
              >
                <span className="break-words font-medium">{project.name}</span>
                <span className="flex flex-wrap gap-x-3 text-sm text-ink-soft">
                  <span>{PROJECT_STATUS_LABEL[project.status]}</span>
                  {project.area ? <span>{project.area.name}</span> : null}
                  <span className="tabular-nums">{project.tasks.open} open, {project.tasks.done} done</span>
                  <span className="tabular-nums">{formatTracked(project.trackedSeconds)}</span>
                  {project.links.length > 0 ? <span>{project.links.length} linked</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

function QuickAdd({ projectId, today }: { projectId: string; today?: string }) {
  const [title, setTitle] = useState('')
  const [planToday, setPlanToday] = useState(false)
  const inputId = useId()
  const taskKeys=useIdempotencyKey()
  const create = useNativeMutation((body: Record<string, unknown>) => api('/api/native/tasks', { method: 'POST', body:{...body,idempotencyKey:taskKeys.keyFor(body)} }).then(x=>{taskKeys.reset();return x}))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) return
    create.mutate(
      { title: trimmed, projectId, ...(planToday && today ? { plannedForDate: today } : {}) },
      {
        onSuccess: () => {
          setTitle((current) => (current.trim() === trimmed ? '' : current))
          setPlanToday((current) => (current === planToday ? false : current))
        },
      },
    )
  }
  return (
    <form onSubmit={submit} className="mb-3 flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1 basis-48">
        <label htmlFor={inputId} className="mb-1 block text-sm font-medium">New task</label>
        <TextInput id={inputId} value={title} maxLength={256} disabled={create.isPending} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
      </div>
      {today ? (
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={planToday} disabled={create.isPending} onChange={(e) => setPlanToday(e.target.checked)} />
          Plan for today
        </label>
      ) : null}
      <Button type="submit" pending={create.isPending} disabled={!title.trim()}>Add task</Button>
      {create.isError ? <p role="alert" className="w-full text-sm">The task was not added. Try again.</p> : null}
    </form>
  )
}

function Subtasks({ task }: { task: NativeTask }) {
  const [title, setTitle] = useState('')
  const inputId = useId()
  const add = useNativeMutation((text: string) => api('/api/native/tasks/' + enc(task.id) + '/subtasks', { method: 'POST', body: { title: text } }))
  const toggle = useNativeMutation((s: NativeSubtask) => api('/api/native/subtasks/' + enc(s.id), { method: 'PATCH', body: { completed: !s.completed } }))
  const remove = useNativeMutation((s: NativeSubtask) => api('/api/native/subtasks/' + enc(s.id), { method: 'DELETE' }))
  const subtasks = task.subtasks ?? []
  const failed = add.isError || toggle.isError || remove.isError
  const clearErrors = () => {
    add.reset()
    toggle.reset()
    remove.reset()
  }
  return (
    <div className="mt-2 border-l border-line pl-3">
      <ul className="space-y-1">
        {subtasks.map((s) => (
          <li key={s.id} className="flex min-h-11 items-center gap-2">
            <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" className="size-5 shrink-0" checked={s.completed} onChange={() => { clearErrors(); toggle.mutate(s) }} />
              <span className={'break-words ' + (s.completed ? 'text-ink-soft line-through' : '')}>{s.title}</span>
            </label>
            <Button variant="quiet" size="sm" onClick={() => { clearErrors(); remove.mutate(s) }} aria-label={'Delete subtask ' + s.title}>Delete</Button>
          </li>
        ))}
      </ul>
      <form
        className="mt-1 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const submitted = title.trim()
          if (!submitted) return
          clearErrors()
          add.mutate(submitted, { onSuccess: () => setTitle((current) => (current.trim() === submitted ? '' : current)) })
        }}
      >
        <div className="min-w-0 flex-1 basis-40">
          <label htmlFor={inputId} className="sr-only">New subtask for {task.title}</label>
          <TextInput id={inputId} value={title} maxLength={256} placeholder="New subtask" disabled={add.isPending} onChange={(e) => { clearErrors(); setTitle(e.target.value) }} autoComplete="off" />
        </div>
        <Button type="submit" variant="quiet" size="sm" disabled={!title.trim()} pending={add.isPending}>Add subtask</Button>
      </form>
      {failed ? <p role="alert" className="mt-1 text-sm">The subtask change was not saved. Try again.</p> : null}
    </div>
  )
}

export function NativeTaskRow({ task, today, showProject = false, planningToday }: { task: NativeTask; today: string; showProject?: boolean; planningToday?: string }) {
  const [open, setOpen] = useState(false)
  const update = useNativeMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks/' + enc(task.id), { method: 'PATCH', body: { ...body, revision: task.revision } }),
  )
  const done = (task.subtasks ?? []).filter((s) => s.completed).length
  const total = (task.subtasks ?? []).length
  const plannedToday = task.plannedForDate !== null && task.plannedForDate <= today
  const statusId = useId()
  const panelId = useId()
  const closed = task.status === 'done' || task.status === 'canceled'
  return (
    <li className="py-1">
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1 py-1">
          <p className={'break-words font-medium leading-snug ' + (closed ? 'text-ink-soft' : '')}>
            {task.focusPin ? (
              <>
                <Pin aria-hidden="true" className="mr-1 inline size-3.5 align-[-1px] text-accent" />
                <span className="sr-only">Pinned to focus: </span>
              </>
            ) : null}
            {task.title}
          </p>
          <p className="flex flex-wrap gap-x-2 text-xs text-ink-soft">
            <span>{STATUS_LABEL[task.status]}</span>
            {showProject && task.projectName ? (
              <Link to="/projects/$id" params={{ id: task.projectId }} className="inline-flex min-h-6 items-center">{task.projectName}</Link>
            ) : null}
            {task.plannedForDate ? <span className="tabular-nums">Planned {formatPlanned(task)}</span> : null}
            {task.dueDate ? <span className="tabular-nums">Due {formatShortDate(task.dueDate)}</span> : null}
            {task.priority !== 'medium' ? <span>{task.priority[0]!.toUpperCase() + task.priority.slice(1)} priority</span> : null}
            {total > 0 ? <span className="tabular-nums">Subtasks {done}/{total}</span> : null}
          </p>
        </div>
        {!closed&&task.status!=='blocked'&&!task.someday?<TaskTimerButton taskId={task.id} taskTitle={task.title} />:null}
        <IconButton
          label={(open ? 'Hide' : 'Show') + ' actions for ' + task.title}
          aria-expanded={open}
          aria-controls={panelId}
          pressed={open}
          onClick={() => setOpen(!open)}
        >
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </IconButton>
      </div>
      {update.isError ? <p role="alert" className="text-sm">The change was not saved. Reload and try again.</p> : null}
      {open ? (
        <div id={panelId} role="group" aria-label={'Actions for ' + task.title} className="mb-2 mt-1 space-y-2 rounded-panel border border-line bg-surface p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-36">
              <label htmlFor={statusId} className="mb-1 block text-xs font-medium text-ink-soft">Status</label>
              <Select id={statusId} className="w-full" value={task.status} onChange={(e) => update.mutate({ status: e.target.value })}>
                {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </Select>
            </div>
            <Button variant="quiet" size="sm" aria-pressed={task.focusPin} onClick={() => update.mutate({ focusPin: !task.focusPin })}>
              {task.focusPin ? <PinOff aria-hidden="true" className="size-4" /> : <Pin aria-hidden="true" className="size-4" />}
              {task.focusPin ? 'Unpin from focus' : 'Pin to focus'}
            </Button>
            <Button variant="quiet" size="sm" aria-pressed={plannedToday} onClick={() => update.mutate({ plannedForDate: plannedToday ? null : today })}>
              {plannedToday ? 'Unplan' : planningToday !== undefined && planningToday !== today ? 'Plan for ' + today : 'Plan today'}
            </Button>
          </div>
          <Subtasks task={task} />
        </div>
      ) : null}
    </li>
  )
}

const LINK_GROUP: Record<string, string> = {
  t3_project: 'T3 Code projects',
  hermes_bot: 'Hermes bots',
  hermes_job: 'Hermes jobs',
  ega_project: 'EGA House projects',
}

export function NativeProjectPanel({ id, today }: { id: string; today: string }) {
  const query = useNativeProject(id)
  const update = useNativeMutation((body: Record<string, unknown>) => api('/api/native/projects/' + enc(id), { method: 'PATCH', body }))
  if (query.isError) {
    return (
      <Section title="Tasks">
        <QueryError what="The tasks of this project" retry={() => void query.refetch()} />
      </Section>
    )
  }
  if (!query.data) return null
  const { project, tasks } = query.data
  const open = tasks.filter((t) => t.status !== 'done' && t.status !== 'canceled')
  const closed = tasks.filter((t) => t.status === 'done' || t.status === 'canceled')
  const groups = new Map<string, NativeLink[]>()
  for (const link of project.links) {
    const key = LINK_GROUP[link.type] ?? 'Linked work'
    groups.set(key, [...(groups.get(key) ?? []), link])
  }
  return (
    <div className="space-y-8">
      <Section title="Project">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="inline-flex min-h-11 items-center gap-2">
            <span className="font-medium">Status</span>
            <Select
              value={project.status}
              disabled={project.isInbox}
              onChange={(e) => update.mutate({ status: e.target.value, revision: project.revision })}
            >
              {(Object.keys(PROJECT_STATUS_LABEL) as NativeProjectStatus[]).map((s) => (
                <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>
              ))}
            </Select>
          </label>
          {update.isError ? (
            <p role="alert" className="basis-full text-sm">
              The status was not saved. The project has been reloaded; choose the status again.
            </p>
          ) : null}
          {project.area ? <span>Area: {project.area.name}</span> : null}
          <span className="tabular-nums">{formatTracked(project.trackedSeconds)}</span>
          <span className="tabular-nums">{project.tasks.open} open, {project.tasks.done} done</span>
        </div>
        {project.description ? <p className="mt-2 max-w-[65ch] whitespace-pre-wrap text-ink-soft">{project.description}</p> : null}
      </Section>
      <Section title="Tasks" count={open.length}>
        <QuickAdd projectId={project.id} today={today} />
        {tasks.length === 0 ? <p className="py-2 text-ink-soft">No tasks in this project yet.</p> : null}
        <ul className="divide-y divide-line">
          {open.map((task) => <NativeTaskRow key={task.id} task={task} today={today} />)}
        </ul>
        {closed.length > 0 ? (
          <details className="mt-2">
            <summary className="flex min-h-11 items-center text-sm font-medium">Done or canceled ({closed.length})</summary>
            <ul className="divide-y divide-line">
              {closed.map((task) => <NativeTaskRow key={task.id} task={task} today={today} />)}
            </ul>
          </details>
        ) : null}
      </Section>
      {groups.size > 0 ? (
        <Section title="Linked work">
          <div className="space-y-3">
            {[...groups.entries()].map(([label, links]) => (
              <div key={label}>
                <h3 className="text-sm font-medium text-ink-soft">{label}</h3>
                <ul className="divide-y divide-line">
                  {links.map((link) => <li key={link.id} className="py-2 break-words">{link.label ?? link.nativeId}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  )
}

export function NativeTodaySection({ date }: { date?: string }) {
  const query = useNativeToday(date)
  const settings = useSettings()
  if (query.isError) {
    return (
      <Section title="Tasks in Qamra">
        <QueryError what="Tasks in Qamra" retry={() => void query.refetch()} />
      </Section>
    )
  }
  if (!query.data) return null
  const { tasks, trackedSeconds } = query.data
  const today = query.data.date
  return (
    <Section title="Tasks in Qamra" count={tasks.length}>
      <p className="mb-2 text-sm text-ink-soft tabular-nums">{formatTracked(trackedSeconds)} on this day.</p>
      {tasks.length === 0 ? (
        <p className="py-2 text-ink-soft">No tasks planned, pinned or in progress for this day.</p>
      ) : (
        <ul className="divide-y divide-line">
          {tasks.map((task) => (
            <NativeTaskRow
              key={task.id}
              task={task}
              today={today}
              showProject
              planningToday={settings.data ? localDate(Date.now(), settings.data.planningZone) : today}
            />
          ))}
        </ul>
      )}
    </Section>
  )
}

export function EgaSyncSetting() {
  const query = useEgaSync()
  const save = useNativeMutation((enabled: boolean) => api('/api/native/sync', { method: 'PUT', body: { egaSyncEnabled: enabled } }))
  if (query.isError) {
    return (
      <Section title="EGA House sync">
        <QueryError what="The EGA House sync setting" retry={() => void query.refetch()} />
      </Section>
    )
  }
  if (!query.data) return null
  const enabled = query.data.egaSyncEnabled
  return (
    <Section title="EGA House sync">
      <p className="max-w-[65ch] text-sm text-ink-soft">
        {enabled
          ? 'Qamra still reads EGA House in the background. Turn this off once the imported data is verified.'
          : 'Qamra no longer reads EGA House. Tasks and projects come from Qamra itself.'}
      </p>
      <Button className="mt-2" variant="quiet" pending={save.isPending} onClick={() => save.mutate(!enabled)}>
        {enabled ? 'Turn off EGA House sync' : 'Turn on EGA House sync'}
      </Button>
      {save.isError ? <p role="alert" className="mt-2 text-sm">The setting was not saved. Try again.</p> : null}
    </Section>
  )
}
