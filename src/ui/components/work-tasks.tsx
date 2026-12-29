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
  Trash2,
  X,
} from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type FormEvent, useId, useRef, useState } from 'react'
import { addDays, localDate } from '../../domain/time'
import { api } from '../lib/api'
import { useSettings } from '../lib/queries'
import { formatShortDate } from '../lib/format'
import { Button, Field, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import {
  STATUS_LABEL,
  useNativeProjects,
  type NativeSubtask,
  type NativeTask,
  type NativeTaskStatus,
} from './native'
import { TaskTimerButton, useNativeTimer } from './timer'

export type TaskCountsDto = {
  date: string
  inbox: number
  today: number
  upcoming: number
  anytime: number
  blocked: number
  done: number
  todayTrackedSeconds: number
}

export type TaskPageDto = {
  data: NativeTask[]
  total: number
  hasMore: boolean
  nextOffset: number | null
}

export type TaskViewKey = 'inbox' | 'today' | 'upcoming' | 'anytime' | 'blocked' | 'done' | 'all_open'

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
}) {
  const limit = params.limit ?? 50
  return useInfiniteQuery({
    queryKey: ['native', 'tasks', 'list', params.view ?? null, params.q ?? '', params.projectId ?? null, params.status ?? null, limit] as const,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const sp = new URLSearchParams()
      if (params.view) sp.set('view', params.view)
      if (params.q && params.q.trim()) sp.set('q', params.q.trim())
      if (params.projectId) sp.set('projectId', params.projectId)
      if (params.status) sp.set('status', params.status)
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
  const create = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks', { method: 'POST', body }),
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
  onSelect,
}: {
  task: NativeTask
  today: string
  showProject?: boolean
  onSelect: (task: NativeTask) => void
}) {
  const announce = useAnnounce()
  const runningTaskId = useNativeTimer().data?.running?.taskId ?? null
  const isTiming = runningTaskId === task.id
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

  const toggleDone = () => {
    const next: NativeTaskStatus = done ? 'todo' : 'done'
    update.mutate(
      { status: next },
      { onSuccess: () => announce(done ? 'Task reopened' : 'Task completed') },
    )
  }

  return (
    <li className="group flex items-start gap-3 rounded-control px-2.5 py-2 transition-colors duration-150 hover:bg-surface/90 focus-within:bg-surface/90 min-[760px]:items-center">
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
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-soft">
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
        </span>
      </button>

      {!done ? (
        <div
          className={
            'shrink-0 transition-opacity duration-150 ' +
            (isTiming
              ? 'opacity-100'
              : 'opacity-100 min-[760px]:opacity-0 min-[760px]:group-hover:opacity-100 min-[760px]:group-focus-within:opacity-100')
          }
        >
          <TaskTimerButton taskId={task.id} taskTitle={task.title} />
        </div>
      ) : null}
    </li>
  )
}

export function TaskDetailDialog({
  task,
  open,
  onOpenChange,
}: {
  task: NativeTask | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog.Root open={open && task !== null} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content className="dialog-in fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-line bg-surface text-ink shadow-overlay focus:outline-none">
          {task ? <TaskDetailBody key={task.id + ':' + task.revision} task={task} onClose={() => onOpenChange(false)} /> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function TaskDetailBody({ task, onClose }: { task: NativeTask; onClose: () => void }) {
  const settings = useSettings().data
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), zone)
  const tomorrow = addDays(today, 1)
  const projects = useNativeProjects().data?.data ?? []
  const announce = useAnnounce()

  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description ?? '')
  const [status, setStatus] = useState<NativeTaskStatus>(task.status)
  const [priority, setPriority] = useState(task.priority)
  const [projectId, setProjectId] = useState(task.projectId)
  const [plannedForDate, setPlannedForDate] = useState(task.plannedForDate ?? '')
  const [dueDate, setDueDate] = useState(task.dueDate ?? '')
  const [estimate, setEstimate] = useState(task.estimateMinutes ? String(task.estimateMinutes) : '')
  const [focusPin, setFocusPin] = useState(task.focusPin)
  const [blockedReason, setBlockedReason] = useState(task.blockedReason ?? '')
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const ids = {
    title: useId(),
    desc: useId(),
    status: useId(),
    priority: useId(),
    project: useId(),
    planned: useId(),
    due: useId(),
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
        focusPin,
        blockedReason: status === 'blocked' ? blockedReason.trim() || null : null,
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
          <Dialog.Title className="text-sm font-semibold text-ink">Task details</Dialog.Title>
          {task.status !== 'done' ? <TaskTimerButton taskId={task.id} taskTitle={task.title} /> : null}
        </div>
        <Dialog.Close asChild>
          <IconButton label="Close task details">
            <X aria-hidden="true" className="size-4" />
          </IconButton>
        </Dialog.Close>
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
                  <input
                    type="checkbox"
                    checked={s.completed}
                    onChange={() => toggleSub.mutate(s)}
                    className="size-4 accent-accent"
                  />
                  <span className={'min-w-0 flex-1 truncate ' + (s.completed ? 'text-ink-soft line-through' : 'text-ink')}>
                    {s.title}
                  </span>
                  <button
                    type="button"
                    aria-label={'Remove subtask ' + s.title}
                    onClick={() => delSub.mutate(s)}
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
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const t = subtaskTitle.trim()
                  if (!t) return
                  addSub.mutate(t, { onSuccess: () => setSubtaskTitle('') })
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="quiet"
              disabled={!subtaskTitle.trim() || addSub.isPending}
              onClick={() => {
                const t = subtaskTitle.trim()
                if (!t) return
                addSub.mutate(t, { onSuccess: () => setSubtaskTitle('') })
              }}
            >
              Add
            </Button>
          </div>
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
