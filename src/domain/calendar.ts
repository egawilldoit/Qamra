import { addDays } from './time'

/** What should happen so that tasks and their Google events agree. Pure, so every rule can be tested. */

export const SYNC_BACK_DAYS = 7
export const SYNC_AHEAD_DAYS = 60
const DONE_MARK = '✓ '

export type SyncTask = {
  id: string
  title: string
  revision: number
  done: boolean
  /** Planned, else due, else start. */
  day: string | null
  /** False once canceled, archived, in Someday or in an archived project. */
  live: boolean
}
export type TaskLink = {
  taskId: string
  calendarId: string
  eventId: string | null
  eventDate: string
  eventTitle: string
  removed: boolean
}
/** One event of the task calendar, as Google has it now. */
export type RemoteEvent = {
  id: string
  title: string
  date: string
  /** Local start time as HH:MM:SS, or null for an all-day event. */
  time: string | null
  /** The task Qamra created this event for. */
  taskId: string | null
}

export type SyncOp =
  /** Remember the event as it is now. What still differs is written on the next pass. */
  | { kind: 'adopt'; taskId: string; eventId: string; date: string; title: string }
  | { kind: 'create'; taskId: string; date: string; title: string }
  | { kind: 'update'; taskId: string; eventId: string; date: string; title: string; changes: { date?: true; title?: true }; time: string | null }
  | { kind: 'delete'; taskId: string; calendarId: string; eventId: string }
  /** The owner moved the event in Google, so the task follows. */
  | { kind: 'move'; taskId: string; revision: number; date: string }
  /** Not in the list. Only Google can say whether it was deleted or moved far away. */
  | { kind: 'check'; taskId: string; eventId: string }
  /** Another calendar was chosen while the answer to a create was lost. Its event, if any, goes first. */
  | { kind: 'recover'; taskId: string; calendarId: string; date: string }
  | { kind: 'forget'; taskId: string }

export const eventTitle = (task: Pick<SyncTask, 'title' | 'done'>) => (task.done ? DONE_MARK : '') + task.title

/**
 * Proof that Qamra created the event, kept in its description. The tag is random and appears nowhere else,
 * so an event of the owner's that links to a task is never taken for one of these.
 */
export const syncId = (taskId: string, tag: string) => `Sync ID: ${taskId}.${tag}`
export function taskIdIn(description: string | undefined, tag: string): string | null {
  if (!description || !/^[0-9a-f]{8,}$/.test(tag)) return null
  return new RegExp(`Sync ID: ([A-Za-z0-9_.-]{1,80})\\.${tag}(?![A-Za-z0-9])`).exec(description)?.[1] ?? null
}

export function planSync(input: {
  today: string
  calendarId: string
  tasks: SyncTask[]
  links: TaskLink[]
  remote: RemoteEvent[]
  /** False when Google had more events than one pass reads. Absence then proves nothing. */
  complete: boolean
}): SyncOp[] {
  const { today, calendarId, complete } = input
  const listedFrom = addDays(today, -SYNC_BACK_DAYS)
  const listedTo = addDays(today, SYNC_AHEAD_DAYS)
  const tasks = new Map(input.tasks.map((task) => [task.id, task]))
  const byId = new Map(input.remote.map((event) => [event.id, event]))
  const byTask = new Map<string, RemoteEvent>()
  for (const event of input.remote) if (event.taskId && !byTask.has(event.taskId)) byTask.set(event.taskId, event)
  const ops: SyncOp[] = []
  const linked = new Set<string>()
  const adopt = (taskId: string, event: RemoteEvent, title = event.title): SyncOp => ({ kind: 'adopt', taskId, eventId: event.id, date: event.date, title })
  const wanted = (task: SyncTask | undefined): task is SyncTask & { day: string } =>
    !!task && task.live && !task.done && task.day !== null && task.day >= today && task.day <= listedTo
  const make = (task: SyncTask & { day: string }): SyncOp => ({ kind: 'create', taskId: task.id, date: task.day, title: eventTitle(task) })

  for (const link of input.links) {
    linked.add(link.taskId)
    const { taskId, eventId } = link
    const task = tasks.get(taskId)
    const forget: SyncOp = { kind: 'forget', taskId }

    if (link.calendarId !== calendarId) {
      // Another calendar was chosen. Days that are over keep their history there.
      if (link.removed || link.eventDate < today) ops.push(forget)
      else ops.push(eventId ? { kind: 'delete', taskId, calendarId: link.calendarId, eventId } : { kind: 'recover', taskId, calendarId: link.calendarId, date: link.eventDate })
      continue
    }
    if (link.removed) {
      // Remembered until its day is over, also while the task is finished or put aside, so reopening it brings nothing back.
      if (!task || link.eventDate < today) ops.push(forget)
      else if (complete && task.day !== link.eventDate && wanted(task)) ops.push(make(task))
      continue
    }
    if (!task || !task.live || task.day === null) {
      const existing = eventId ?? byTask.get(taskId)?.id
      // A finished task that is archived later stays in the calendar as what was done.
      const keep = !existing || link.eventTitle.startsWith(DONE_MARK)
      ops.push(keep ? forget : { kind: 'delete', taskId, calendarId, eventId: existing })
      continue
    }
    if (eventId === null) {
      const found = byTask.get(taskId)
      if (found) ops.push(adopt(taskId, found))
      else if (wanted(task)) { if (complete) ops.push(make(task)) }
      else ops.push(forget)
      continue
    }

    const event = byId.get(eventId)
    const title = eventTitle(task)
    if (!event && link.eventDate >= listedFrom && link.eventDate <= listedTo) {
      if (complete) ops.push({ kind: 'check', taskId, eventId })
      continue
    }
    if (event && event.date !== link.eventDate && task.day === link.eventDate && !task.done) {
      ops.push({ kind: 'move', taskId, revision: task.revision, date: event.date })
      continue
    }
    const changes: { date?: true; title?: true } = {}
    if (!task.done && task.day !== (event?.date ?? link.eventDate)) changes.date = true
    // Compared with what Qamra last wrote, so a name the owner gave the event in Google stays.
    if (title !== link.eventTitle) changes.title = true
    if (changes.date || changes.title) ops.push({ kind: 'update', taskId, eventId, date: task.done ? (event?.date ?? link.eventDate) : task.day, title, changes, time: event?.time ?? null })
    else if (event && event.date !== link.eventDate) ops.push(adopt(taskId, event, link.eventTitle))
    else if (task.done && link.eventDate < listedFrom) ops.push(forget)
  }

  for (const task of input.tasks) {
    if (linked.has(task.id) || !wanted(task)) continue
    const found = byTask.get(task.id)
    if (found) ops.push(adopt(task.id, found))
    else if (complete) ops.push(make(task))
  }
  return ops
}
