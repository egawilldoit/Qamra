import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Calendar,
  Check,
  CircleAlert,
  Minus,
  Flag,
  ListChecks,
  Pin,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react'
import { Text } from '@astryxdesign/core/Text'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Stack } from '@astryxdesign/core/Stack'
import { Drawer } from '@astryxdesign/core/Drawer'
import { Breadcrumbs, BreadcrumbItem } from '@astryxdesign/core/Breadcrumbs'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { routeTitle } from '../lib/spaces'
import { Heading } from '@astryxdesign/core/Heading'
import { ErrorState, SkeletonRows } from './states'
import { useCloseTask } from '../lib/task-navigation'
import { useAppSearch } from '../lib/search'
import { type ReactNode, type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { addDays, localDate } from '../../domain/time'
import { api } from '../lib/api'
import { useIdempotencyKey } from '../lib/idempotency'
import { useSettings } from '../lib/queries'
import { formatShortDate } from '../lib/format'
import { Button, Field, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import {
  RECURRENCE_RULES,
  STATUS_LABEL,
  recurrenceLabel,
  useNativeProjects,
  useNativeProject,
  type NativeSubtask,
  type NativeTask,
  type NativeTaskStatus,
} from './native'
import { TaskTimerButton } from './timer'

export type TaskCountsDto = {
  date: string
  planningZone?: string
  inbox: number
  today: number
  upcoming: number
  anytime: number
  someday:number
  blocked: number
  done: number
  doneToday: number
  todayTrackedSeconds: number
}

export type TaskPageDto = {
  data: NativeTask[]
  total: number
  hasMore: boolean
  nextOffset: number | null
}

export type TaskViewKey = 'inbox' | 'today' | 'upcoming' | 'anytime' | 'someday' | 'blocked' | 'done' | 'all_open'

export const useNativeTaskCounts = () =>
  useQuery({
    queryKey: ['native', 'tasks', 'counts'] as const,
    queryFn: ({ signal }) => api<TaskCountsDto>('/api/native/tasks/counts', { signal }),
  })

export function useNativeTaskList(params: {
  view?: TaskViewKey
  q?: string
  projectId?: string
  status?: NativeTaskStatus
  limit?: number
  planEligible?:boolean
  planningDate?:string
  enabled?:boolean
}) {
  const limit = params.limit ?? 50
  return useInfiniteQuery({
    queryKey: ['native', 'tasks', 'list', params.view ?? null, params.q ?? '', params.projectId ?? null, params.status ?? null, limit,params.planEligible??false,params.planningDate??null] as const,
    enabled:params.enabled??true,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const sp = new URLSearchParams()
      if (params.view) sp.set('view', params.view)
      if (params.q && params.q.trim()) sp.set('q', params.q.trim())
      if (params.projectId) sp.set('projectId', params.projectId)
      if (params.status) sp.set('status', params.status)
      if(params.planEligible)sp.set('planEligible','1')
      sp.set('limit', String(limit))
      sp.set('offset', String(pageParam))
      return api<TaskPageDto>('/api/native/tasks?' + sp.toString(), { signal })
    },
    getNextPageParam: (last) => (last.hasMore && last.nextOffset !== null ? last.nextOffset : undefined),
  })
}

export function useWorkTaskMutation<TInput>(fn: (input: TInput) => Promise<unknown>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      // ['native'] includes ['native', 'analytics'], ['native', 'tasks'], ['native', 'today'], ['native', 'projects']
      void client.invalidateQueries({ queryKey: ['native'] })
      void client.invalidateQueries({ queryKey: ['settings'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
    },
  })
}

const enc = encodeURIComponent

export function InlineQuickAdd({
  placeholder = 'Add a task…',
  projectId,
  plannedForDate,
}: {
  placeholder?: string
  projectId?: string
  plannedForDate?: string | null
}) {
  const [title, setTitle] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const announce = useAnnounce()
  const inputRef = useRef<HTMLInputElement>(null)
  const keys=useIdempotencyKey()
  const create = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks', { method: 'POST', body:{...body,idempotencyKey:keys.keyFor(body)} }).then(x=>{keys.reset();return x}),
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const clean = title.trim()
    if (!clean) return
    setErr(null)
    create.mutate(
      {
        title: clean,
        ...(projectId ? { projectId } : {}),
        ...(plannedForDate ? { plannedForDate } : {}),
      },
      {
        onSuccess: () => {
          setTitle('')
          announce('Task added')
          inputRef.current?.focus()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not add task.'),
      },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-1">
      <div className="group flex items-center gap-2.5 rounded-panel border border-line bg-surface/80 px-3 py-1.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface">
        <Plus aria-hidden="true" className="size-4 shrink-0 text-ink-soft transition-colors group-focus-within:text-accent" strokeWidth={2} />
        <input
          ref={inputRef}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={create.isPending}
          className="min-h-9 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-soft/75 focus:outline-none"
        />
        {title.trim() ? (
          <Button type="submit" size="sm" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add'}
          </Button>
        ) : null}
      </div>
      {err ? <p role="alert" className="text-xs text-danger">{err}</p> : null}
    </form>
  )
}

export function WorkTaskRow({
  task,
  today,
  showProject = true,
  onSelect,actions,
}: {
  task: NativeTask
  today: string
  showProject?: boolean
  onSelect: (task: NativeTask) => void
  actions?:ReactNode
}) {
  const announce = useAnnounce()
  const update = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks/' + enc(task.id), { method: 'PATCH', body: { ...body, revision: task.revision } }),
  )

  const done = task.status === 'done'
  const blocked = task.status === 'blocked'
  const inProgress = task.status === 'in_progress'
  const overdue = !done && task.dueDate !== null && task.dueDate < today
  const dueToday = !done && task.dueDate === today
  const subtasks = task.subtasks ?? []
  const subtasksDone = subtasks.filter((s) => s.completed).length

  const [rowErr, setRowErr] = useState<string | null>(null)

  const toggleDone = () => {
    const next: NativeTaskStatus = done ? 'todo' : 'done'
    setRowErr(null)
    update.mutate(
      { status: next },
      {
        onSuccess: () => announce(done ? 'Task reopened' : 'Task completed'),
        onError: (error) => setRowErr(messageOf(error, done ? 'The task was not reopened.' : 'The task was not completed.')),
      },
    )
  }

  return (
    <li className="group flex flex-wrap items-start gap-3 rounded-control px-2.5 py-2 transition-colors duration-150 hover:bg-surface/90 focus-within:bg-surface/90 min-[760px]:items-center">
      <button
        type="button"
        onClick={toggleDone}
        disabled={update.isPending}
        aria-label={done ? 'Mark ' + task.title + ' not done' : 'Complete ' + task.title}
        aria-pressed={done}
        className={
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-150 active:scale-90 min-[760px]:mt-0 ' +
          (done
            ? 'border-ok bg-ok text-accent-ink'
            : blocked
              ? 'border-danger/80 text-danger hover:bg-danger-soft'
              : inProgress
                ? 'border-accent bg-accent-soft/60 text-accent hover:bg-accent-soft'
                : 'border-line-strong text-transparent hover:border-accent hover:text-accent/50')
        }
      >
        {done ? (
          <Check aria-hidden="true" className="size-3" strokeWidth={2.5} />
        ) : blocked ? (
          <Minus aria-hidden="true" className="size-3" strokeWidth={2.5} />
        ) : inProgress ? (
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
        ) : (
          <Check aria-hidden="true" className="size-3 opacity-0 group-hover:opacity-40" strokeWidth={2.5} />
        )}
      </button>

      <button
        type="button"
        onClick={() => onSelect(task)}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left focus-visible:rounded-chip"
      >
        <span
          className={
            'w-full text-[14.5px] leading-snug break-words line-clamp-2 min-[760px]:truncate ' +
            (done ? 'text-ink-soft line-through' : 'font-medium text-ink')
          }
        >
          {task.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm text-ink-muted">
          {showProject && task.projectName ? (
            <span className="truncate max-w-[14rem]">{task.projectName}</span>
          ) : null}
          {blocked ? (
            <span className="inline-flex items-center gap-1 font-medium text-danger">
              <CircleAlert aria-hidden="true" className="size-3" />
              Blocked
            </span>
          ) : null}
          {inProgress ? (
            <span className="font-medium text-accent">In progress</span>
          ) : null}
          {task.priority === 'urgent' || task.priority === 'high' ? (
            <span className={task.priority === 'urgent' ? 'font-medium text-danger' : 'font-medium text-warn'}>
              {task.priority === 'urgent' ? 'Urgent' : 'High'}
            </span>
          ) : null}
          {subtasks.length > 0 ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <ListChecks aria-hidden="true" className="size-3" />
              {subtasksDone}/{subtasks.length}
            </span>
          ) : null}
          {task.dueDate ? (
            <span
              className={
                'inline-flex items-center gap-1 tabular-nums ' +
                (overdue ? 'font-medium text-danger' : dueToday ? 'font-medium text-warn' : '')
              }
            >
              <Flag aria-hidden="true" className="size-3" />
              {dueToday ? 'today' : formatShortDate(task.dueDate, today)}
            </span>
          ) : task.plannedForDate && task.plannedForDate > today ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Calendar aria-hidden="true" className="size-3" />
              {formatShortDate(task.plannedForDate, today)}
            </span>
          ) : null}
          {task.recurrence?.rule ? (
            <span className="inline-flex items-center gap-1" title={recurrenceLabel(task.recurrence.rule)}>
              <Repeat aria-hidden="true" className="size-3" />
              <span className="sr-only">Repeats: </span>
              {recurrenceLabel(task.recurrence.rule)}
            </span>
          ) : null}
        </span>
        {blocked&&task.blockedReason?<Text color="secondary" type="supporting" wordBreak="break-word">{task.blockedReason}</Text>:null}
      </button>

      {blocked?<Button variant="quiet" size="sm" pending={update.isPending} onClick={()=>update.mutate({status:'todo',blockedReason:null},{onError:e=>setRowErr(messageOf(e,'Could not unblock task.'))})}>Unblock</Button>:null}
      {!done&&!blocked&&!task.someday&&task.status!=='canceled' ? (
        <div className="shrink-0">
          <TaskTimerButton taskId={task.id} taskTitle={task.title} />
        </div>
      ) : null}
      {actions?<Stack className="basis-full pl-8">{actions}</Stack>:null}
      {rowErr ? (
        <p role="alert" className="basis-full pl-8 text-xs text-danger">{rowErr}</p>
      ) : null}
    </li>
  )
}

export function TaskUrlDrawer(){
  const search=useAppSearch(),id=search.task
  const {pathname}=useLocation()
  const navigate=useNavigate()
  const close=useCloseTask()
  const parentSearch=new URLSearchParams(Object.entries(search).filter((entry):entry is [string,string]=>entry[0]!=='task'&&typeof entry[1]==='string')).toString()
  const parentHref=pathname+(parentSearch?'?'+parentSearch:'')
  const parentProjectId=pathname.startsWith('/projects/')?pathname.slice('/projects/'.length):undefined
  const parentProject=useNativeProject(parentProjectId??'',Boolean(id&&parentProjectId&&parentProjectId!=='unmapped')).data?.project
  const parentLabel=parentProjectId==='unmapped'?'Unmapped':parentProjectId?parentProject?.name??'Project':routeTitle(pathname,search)
  const live=useQuery({queryKey:['native','tasks','detail',id??''] as const,
    queryFn:({signal})=>api<NativeTask>('/api/native/tasks/'+enc(id??''),{signal}),
    enabled:Boolean(id),staleTime:0})
  return <Drawer isOpen={Boolean(id)} onOpenChange={open=>{if(!open)close()}} label="Task details" width={440}
    experimental={{isFullWidthOnMobile:true}} padding={0} purpose="form">
    <div className="flex min-h-full flex-col">
      {live.data?<>
        <div className="px-4 pt-3">
          <Breadcrumbs label="Task breadcrumb" variant="supporting">
            <BreadcrumbItem href="/" onClick={event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();void navigate({to:'/'})}}}>Work</BreadcrumbItem>
            <BreadcrumbItem href={parentHref} onClick={event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();close()}}}>{parentLabel}</BreadcrumbItem>
            <BreadcrumbItem isCurrent>{live.data.title}</BreadcrumbItem>
          </Breadcrumbs>
        </div>
        {live.isError?<ErrorState error={live.error} onRetry={()=>void live.refetch()}/>:null}
        <TaskDetailBody key={live.data.id} task={live.data} onClose={close}/>
      </>:<>
        <div className="flex items-center justify-between p-4"><Heading level={2}>Task details</Heading><IconButton label="Close task details" onClick={close}><X aria-hidden="true" className="size-4"/></IconButton></div>
        {live.isError?<ErrorState error={live.error} onRetry={()=>void live.refetch()}/>:<SkeletonRows rows={4}/>}
      </>}
    </div>
  </Drawer>
}

type TaskForm = {
  title: string
  description: string
  status: NativeTaskStatus
  priority: NativeTask['priority']
  projectId: string
  plannedForDate: string
  dueDate: string
  estimate: string
  focusPin: boolean
  someday:boolean
  evening:boolean
  blockedReason: string
  recurrence: string
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function formOf(task: NativeTask): TaskForm {
  return {
    title: task.title,
    description: task.description ?? '',
    status: task.status,
    priority: task.priority,
    projectId: task.projectId,
    plannedForDate: task.plannedForDate ?? '',
    dueDate: task.dueDate ?? '',
    estimate: task.estimateMinutes ? String(task.estimateMinutes) : '',
    focusPin: task.focusPin,
    someday:task.someday,
    evening:task.evening,
    blockedReason: task.blockedReason ?? '',
    recurrence: task.recurrence?.rule ?? '',
  }
}

function TaskDetailBody({ task, onClose }: { task: NativeTask; onClose: () => void }) {
  const settings = useSettings().data
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), zone)
  const tomorrow = addDays(today, 1)
  const projects = useNativeProjects().data?.data ?? []
  const announce = useAnnounce()

  const [form, setForm] = useState<TaskForm>(() => formOf(task))
  const { title, description, status, priority, projectId, plannedForDate, dueDate, estimate, focusPin, someday,evening,blockedReason, recurrence } = form
  const setField = <K extends keyof TaskForm>(key: K, value: TaskForm[K]) => setForm((f) => ({ ...f, [key]: value }))
  const setTitle = (v: string) => setField('title', v)
  const setDescription = (v: string) => setField('description', v)
  const setStatus = (v: NativeTaskStatus) => setField('status', v)
  const setPriority = (v: NativeTask['priority']) => setField('priority', v)
  const setProjectId = (v: string) => setField('projectId', v)
  const setPlannedForDate = (v: string) => setForm(f=>({...f,plannedForDate:v,...(v?{someday:false}:{}),...(v!==today?{evening:false}:{})}))
  const setDueDate = (v: string) => setField('dueDate', v)
  const setEstimate = (v: string) => setField('estimate', v)
  const setFocusPin = (v: boolean) => setField('focusPin', v)
  const setBlockedReason = (v: string) => setField('blockedReason', v)

  // When fresh task data arrives, adopt it only for fields the user has not edited.
  const baseline = useRef<TaskForm>(formOf(task))
  const seenRevision = useRef(task.revision)
  useEffect(() => {
    if (task.revision === seenRevision.current) return
    const next = formOf(task)
    const previous = baseline.current
    seenRevision.current = task.revision
    baseline.current = next
    setForm((current) => {
      const merged = { ...current }
      for (const key of Object.keys(next) as (keyof TaskForm)[]) {
        if (current[key] === previous[key]) (merged as Record<string, unknown>)[key] = next[key]
      }
      return merged
    })
  }, [task])
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [checklistErr, setChecklistErr] = useState<string | null>(null)

  const ids = {
    title: useId(),
    desc: useId(),
    status: useId(),
    priority: useId(),
    project: useId(),
    planned: useId(),
    due: useId(),
    recurrence: useId(),
    est: useId(),
    blocked: useId(),
    sub: useId(),
  }

  const update = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks/' + enc(task.id), { method: 'PATCH', body: { ...body, revision: task.revision } }),
  )
  const remove = useWorkTaskMutation(() => api('/api/native/tasks/' + enc(task.id), { method: 'DELETE' }))
  const addSub = useWorkTaskMutation((text: string) =>
    api('/api/native/tasks/' + enc(task.id) + '/subtasks', { method: 'POST', body: { title: text } }),
  )
  const toggleSub = useWorkTaskMutation((s: NativeSubtask) =>
    api('/api/native/subtasks/' + enc(s.id), { method: 'PATCH', body: { completed: !s.completed } }),
  )
  const delSub = useWorkTaskMutation((s: NativeSubtask) =>
    api('/api/native/subtasks/' + enc(s.id), { method: 'DELETE' }),
  )

  const addChecklistItem = () => {
    const text = subtaskTitle.trim()
    if (!text || addSub.isPending) return
    setChecklistErr(null)
    addSub.mutate(text, {
      // Keep anything typed after this request started.
      onSuccess: () => setSubtaskTitle((current) => (current.trim() === text ? '' : current)),
      onError: (error) => setChecklistErr(messageOf(error, 'The checklist item was not added.')),
    })
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) {
      setErr('Title cannot be empty.')
      return
    }
    setErr(null)
    const parsedEst = estimate.trim() === '' ? null : Number(estimate)
    if (parsedEst !== null && (!Number.isInteger(parsedEst) || parsedEst < 0)) {
      setErr('Estimate must be a whole number of minutes.')
      return
    }
    update.mutate(
      {
        title: title.trim(),
        description: description.trim() || null,
        status,
        priority,
        projectId,
        plannedForDate: plannedForDate || null,
        dueDate: dueDate || null,
        estimateMinutes: parsedEst,
        focusPin,someday,evening,
        blockedReason: status === 'blocked' ? blockedReason.trim() || null : null,
        // Only send the recurrence when it changed, so an unrelated save keeps its anchor and next date.
        ...(recurrence !== (task.recurrence?.rule ?? '') ? { recurrence: recurrence ? { rule: recurrence } : null } : {}),
      },
      {
        onSuccess: () => {
          announce('Task updated')
          onClose()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not save task.'),
      },
    )
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Heading level={2}>Task details</Heading>
          {['todo','in_progress','review'].includes(task.status)&&!task.someday ? <TaskTimerButton taskId={task.id} taskTitle={task.title} /> : null}
        </div>
        <IconButton label="Close task details" onClick={onClose}>
            <X aria-hidden="true" className="size-4" />
          </IconButton>
      </div>

      <form onSubmit={save} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <Field label="Title" htmlFor={ids.title}>
          <TextInput id={ids.title} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Status" htmlFor={ids.status}>
            <Select id={ids.status} value={status} onChange={(e) => setStatus(e.target.value as NativeTaskStatus)}>
              {(['todo', 'in_progress', 'review', 'blocked', 'done', 'canceled'] as const).map((k) => (
                <option key={k} value={k}>{STATUS_LABEL[k]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor={ids.priority}>
            <Select id={ids.priority} value={priority} onChange={(e) => setPriority(e.target.value as NativeTask['priority'])}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
          </Field>
        </div>

        {status === 'blocked' ? (
          <Field label="Blocked reason" htmlFor={ids.blocked}>
            <TextInput
              id={ids.blocked}
              value={blockedReason}
              onChange={(e) => setBlockedReason(e.target.value)}
              placeholder="What is waiting on someone or something else?"
            />
          </Field>
        ) : null}

        <Field label="Project" htmlFor={ids.project}>
          <Select id={ids.project} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projectId&&!projects.some(p=>p.id===projectId)?<option value={projectId} disabled>{(projectId===task.projectId?task.projectName:null)??'Unavailable project'} (archived or unavailable)</option>:null}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </Field>

        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Planned for" htmlFor={ids.planned}>
              <TextInput id={ids.planned} type="date" value={plannedForDate} onChange={(e) => setPlannedForDate(e.target.value)} />
            </Field>
            <Field label="Due date" htmlFor={ids.due}>
              <TextInput id={ids.due} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Repeats" htmlFor={ids.recurrence}>
            <Select id={ids.recurrence} value={recurrence} onChange={(e) => setField('recurrence', e.target.value)}>
              <option value="">Does not repeat</option>
              {RECURRENCE_RULES.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
              {recurrence && !RECURRENCE_RULES.some((r) => r.value === recurrence) ? (
                <option value={recurrence}>{recurrence}</option>
              ) : null}
            </Select>
          </Field>
          {recurrence ? (
            <p className="text-xs text-ink-soft">
              Completing this task creates the next one
              {task.recurrence?.rule === recurrence && task.recurrence.nextOccurrenceDate && !task.recurrence.lastGeneratedAt
                ? ', due ' + formatShortDate(task.recurrence.nextOccurrenceDate, today)
                : ''}
              .
            </p>
          ) : null}
          <Stack direction="horizontal" wrap="wrap" gap={3}>
            <CheckboxInput label="Someday" value={someday} onChange={value=>setForm(f=>({...f,someday:value,...(value?{evening:false,focusPin:false}: {})}))}/>
            <CheckboxInput label="This evening" value={evening} onChange={value=>setForm(f=>({...f,evening:value,...(value?{someday:false,plannedForDate:today}: {})}))}/>
          </Stack>
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="quiet" onClick={() => setPlannedForDate(today)}>Plan today</Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => setPlannedForDate(tomorrow)}>Tomorrow</Button>
            {plannedForDate ? (
              <Button type="button" size="sm" variant="quiet" onClick={() => setPlannedForDate('')}>Clear date</Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={focusPin ? 'primary' : 'quiet'}
              onClick={() => setFocusPin(!focusPin)}
            >
              <Pin aria-hidden="true" className="size-3.5" />
              {focusPin ? 'Pinned to Today' : 'Pin to Today'}
            </Button>
          </div>
        </div>

        <Field label="Estimate (minutes)" htmlFor={ids.est}>
          <TextInput id={ids.est} type="number" min={0} value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder="e.g. 45" />
        </Field>

        <Field label="Notes" htmlFor={ids.desc}>
          <TextArea id={ids.desc} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional details…" />
        </Field>

        {/* Subtasks */}
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-xs font-semibold text-ink-soft">Checklist</p>
          {(task.subtasks ?? []).length > 0 ? (
            <ul className="space-y-1">
              {(task.subtasks ?? []).map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={s.completed}
                      disabled={toggleSub.isPending}
                      onChange={() => {
                        setChecklistErr(null)
                        toggleSub.mutate(s, { onError: (error) => setChecklistErr(messageOf(error, 'The checklist item was not updated.')) })
                      }}
                      className="size-4 accent-accent"
                    />
                    <span className={'min-w-0 flex-1 truncate ' + (s.completed ? 'text-ink-soft line-through' : 'text-ink')}>
                      {s.title}
                    </span>
                  </label>
                  <button
                    type="button"
                    aria-label={'Remove subtask ' + s.title}
                    disabled={delSub.isPending}
                    onClick={() => {
                      setChecklistErr(null)
                      delSub.mutate(s, { onError: (error) => setChecklistErr(messageOf(error, 'The checklist item was not removed.')) })
                    }}
                    className="rounded-chip p-1 text-ink-soft hover:bg-bubble hover:text-danger"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex gap-2">
            <TextInput
              id={ids.sub}
              value={subtaskTitle}
              onChange={(e) => setSubtaskTitle(e.target.value)}
              placeholder="Add checklist item…"
              disabled={addSub.isPending}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addChecklistItem()
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="quiet"
              disabled={!subtaskTitle.trim() || addSub.isPending}
              onClick={addChecklistItem}
            >
              Add
            </Button>
          </div>
          {checklistErr ? <p role="alert" className="text-sm text-danger">{checklistErr}</p> : null}
        </div>

        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}

        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(undefined, {
                    onSuccess: () => {
                      announce('Task deleted')
                      onClose()
                    },
                    onError: (error) => setErr(messageOf(error, 'The task was not deleted.')),
                  })
                }
              >
                {remove.isPending ? 'Deleting…' : 'Confirm delete'}
              </Button>
              <Button type="button" size="sm" variant="quiet" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button type="button" size="sm" variant="quiet" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
              <span className="text-danger">Delete</span>
            </Button>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </form>
    </>
  )
}
