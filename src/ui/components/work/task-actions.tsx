import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { useToast } from '@astryxdesign/core/Toast'
import { addDays } from '../../../domain/time'
import { api, ApiRequestError } from '../../lib/api'
import { formatWeekdayDate } from '../../lib/format'
import { useIdempotencyKey } from '../../lib/idempotency'
import { Button } from '../button'
import { useAnnounce } from '../live-region'
import type { NativeTask, NativeTodayDto } from '../native'
import { useWorkTaskMutation } from '../work-tasks'

export type Action = 'today' | 'reschedule' | 'someday' | 'drop' | 'anytime' | 'done' | 'evening'
export type Change = { id: string; revision: number; action: Action; date?: string }
export const ACTION_LABEL: Record<Action, string> = {
  today: 'Do today', reschedule: 'Reschedule', someday: 'Someday', drop: 'Drop', anytime: 'Anytime', done: 'Done', evening: 'This evening',
}
export const taskRef = (t: NativeTask) => ({ id: t.id, revision: t.revision })
const taskPath = (id: string) => '/api/native/tasks/' + encodeURIComponent(id)

export function useBulk(date: string) {
  const ids = useIdempotencyKey()
  return useWorkTaskMutation((changes: Change[]) => {
    const payload = { date, changes }
    return api('/api/native/tasks/bulk', { method: 'POST', body: { ...payload, operationId: ids.keyFor(payload).slice(3) } }).then((x) => {
      ids.reset()
      return x
    })
  })
}

type PlanInput = { date: string; revision: number; picks: { id: string; revision: number }[] }
type DayPlan = {
  date: string
  picks: NativeTask[]
  /** False after the day was shut down, and for any day that is not today. */
  canEdit: boolean
  pending: boolean
  save: (picks: NativeTask[], onSaved?: () => void) => void
}
const DayPlanContext = createContext<DayPlan | null>(null)
export const useDayPlan = () => useContext(DayPlanContext)

/** Gives every row below it the plan of the day, so a task can join, lead or leave it in place. */
export function DayPlanProvider({ data, isToday, children }: { data: NativeTodayDto; isToday: boolean; children: ReactNode }) {
  const ids = useIdempotencyKey()
  const toast = useToast()
  const { mutate, isPending } = useWorkTaskMutation((payload: PlanInput) =>
    api('/api/native/day-plan', { method: 'POST', body: { ...payload, operationId: ids.keyFor(payload).slice(3) } }).then((x) => {
      ids.reset()
      return x
    }),
  )
  const revision = data.plan.revision
  const value = useMemo<DayPlan>(() => ({
    date: data.date,
    picks: data.sections.picks,
    canEdit: isToday && !data.plan.shutdownAt,
    pending: isPending,
    save: (picks, onSaved) => mutate({ date: data.date, revision, picks: picks.map(taskRef) }, {
      onSuccess: () => onSaved?.(),
      onError: (error) => {
        toast({
          type: 'error', uniqueID: 'day-plan',
          body: error instanceof ApiRequestError && error.status === 409
            ? 'A task changed in the meantime. The list is up to date now, so try again.'
            : 'The plan was not saved. Try again.',
        })
      },
    }),
  }), [data.date, data.sections.picks, data.plan.shutdownAt, isToday, isPending, mutate, revision, toast])
  return <DayPlanContext value={value}>{children}</DayPlanContext>
}

const doneText = (action: Action, date?: string) => ({
  today: 'Moved to Today', evening: 'Set for this evening', someday: 'Moved to Someday', anytime: 'Moved to Anytime',
  drop: 'Dropped', done: 'Completed', reschedule: 'Moved to ' + (date ? formatWeekdayDate(date) : 'a later day'),
}[action])

/** Puts back everything a quick action changed. The server rejects it if the task moved on since. */
function useUndo() {
  const toast = useToast()
  const undo = useWorkTaskMutation(async ({ task, planOrder }: { task: NativeTask; planOrder: string[] | null }) => {
    await api(taskPath(task.id), {
      method: 'PATCH',
      body: {
        revision: task.revision + 1, status: task.status, plannedForDate: task.plannedForDate, dueDate: task.dueDate, startDate: task.startDate,
        someday: task.someday, evening: task.evening, focusPin: task.focusPin,
      },
    })
    if (!planOrder) return
    const fresh = await api<NativeTodayDto>('/api/native/today')
    const byId = new Map(fresh.tasks.filter((t) => t.status !== 'done').map((t) => [t.id, t]))
    const picks = planOrder.flatMap((id) => byId.get(id) ?? [])
    if (picks.length) await api('/api/native/day-plan', { method: 'POST', body: { date: fresh.date, revision: fresh.plan.revision, picks: picks.map(taskRef), operationId: crypto.randomUUID() } })
  })
  return (task: NativeTask, planOrder: string[] | null) => undo.mutate({ task, planOrder }, {
    onSuccess: () => { toast({ body: 'Undone', uniqueID: 'task-action' }) },
    onError: () => { toast({ type: 'error', body: 'This task changed since, so nothing was undone.', uniqueID: 'task-action' }) },
  })
}

/** Moves one task in a single step, and offers the way back instead of asking first. */
export function useTaskAction(date: string) {
  const bulk = useBulk(date)
  const plan = useDayPlan()
  const toast = useToast()
  const announce = useAnnounce()
  const undo = useUndo()
  const run = (task: NativeTask, action: Action, options: { days?: number; onDone?: () => void } = {}) => {
    const to = action === 'reschedule' ? addDays(date, options.days ?? 1) : undefined
    const planOrder = plan?.picks.some((p) => p.id === task.id) ? plan.picks.map((p) => p.id) : null
    bulk.mutate([{ ...taskRef(task), action, ...(to ? { date: to } : {}) }], {
      onSuccess: () => {
        const text = doneText(action, to)
        announce(text)
        const dismiss = toast({
          body: text, uniqueID: 'task-action',
          endContent: <Button size="sm" variant="ghost" onClick={() => { dismiss(); undo(task, planOrder) }}>Undo</Button>,
        })
        options.onDone?.()
      },
      onError: (error) => { toast({ type: 'error', body: error instanceof Error ? error.message : 'The task was not moved. Try again.', uniqueID: 'task-action' }) },
    })
  }
  return { run, pending: bulk.isPending }
}

/** Completes or reopens. A finished pick stays in the day's plan, so the plan can show progress. */
export function useToggleDone(task: NativeTask) {
  const toast = useToast()
  const announce = useAnnounce()
  const undo = useUndo()
  const update = useWorkTaskMutation((status: NativeTask['status']) =>
    api(taskPath(task.id), { method: 'PATCH', body: { status, revision: task.revision, ...(task.status === 'blocked' ? { blockedReason: null } : {}) } }),
  )
  const set = (status: NativeTask['status'], text: string) => update.mutate(status, {
    onSuccess: () => {
      announce(text)
      // A repeating task has already created its next occurrence, so undoing here would leave two.
      const canUndo = status === 'done' && !task.recurrence && task.status !== 'blocked'
      const dismiss = toast({
        body: status === 'done' && task.recurrence ? 'Completed. The next one is scheduled.' : text, uniqueID: 'task-action',
        ...(canUndo ? { endContent: <Button size="sm" variant="ghost" onClick={() => { dismiss(); undo(task, null) }}>Undo</Button> } : {}),
      })
    },
    onError: (error) => { toast({ type: 'error', body: error instanceof Error ? error.message : 'The task was not changed. Try again.', uniqueID: 'task-action' }) },
  })
  return {
    pending: update.isPending,
    toggle: () => (task.status === 'done' ? set('todo', 'Task reopened') : set('done', 'Task completed')),
    unblock: () => set('todo', 'Task unblocked'),
  }
}
