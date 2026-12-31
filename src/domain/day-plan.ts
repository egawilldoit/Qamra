import { addDays, daysBetween } from './time'

/** The task fields the planner reads. Kept structural so it can be tested without the UI. */
export type PlanTask = {
  id: string
  title: string
  projectId: string
  projectName: string | null
  status: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  estimateMinutes: number | null
  focusPin: boolean
  plannedForDate: string | null
  dueDate: string | null
  startDate: string | null
}
export type RecentWork = { taskId: string; lastStartedAt: number }
export type Suggestion<T> = { task: T; reason: string }

const DAY_MS = 86_400_000

/** Names the project cleanup screen also treats as probable leftovers from testing. */
const TEST_PROJECT_NAMES = new Set(['hhhhhh', 'test74', '~', 'qa-project alpha', 'qa-test', 'qa-test project', 'test on the prod db', 'probe'])
export function likelyTestProject(name: string | null): boolean {
  const clean = name?.trim().toLowerCase() ?? ''
  return TEST_PROJECT_NAMES.has(clean) || clean.startsWith('rt17865')
}

/** The day a task slipped from, or null when it is not overdue. */
export function overdueSince(task: Pick<PlanTask, 'plannedForDate' | 'dueDate'>, today: string): string | null {
  if (task.plannedForDate) return task.plannedForDate < today ? task.plannedForDate : null
  return task.dueDate && task.dueDate < today ? task.dueDate : null
}

export function daysAgo(n: number): string {
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'
}

/**
 * Ranks what is worth doing today and says why, in words the owner can check.
 * The strongest single cause becomes the reason; every cause adds to the rank.
 */
export function suggestTasks<T extends PlanTask>(tasks: T[], today: string, recent: RecentWork[], now: number, limit = 6): Suggestion<T>[] {
  const lastWorked = new Map(recent.map((r) => [r.taskId, r.lastStartedAt]))
  const seen = new Set<string>()
  const scored: { task: T; score: number; reason: string; order: number }[] = []
  for (const task of tasks) {
    if (seen.has(task.id) || !['todo', 'in_progress', 'review'].includes(task.status)) continue
    seen.add(task.id)
    const causes: [number, string][] = []
    if (task.focusPin) causes.push([45, 'Pinned'])
    if (task.priority === 'urgent') causes.push([50, 'Urgent'])
    if (task.priority === 'high') causes.push([28, 'High priority'])
    if (task.dueDate === today) causes.push([55, 'Due today'])
    else if (task.dueDate === addDays(today, 1)) causes.push([30, 'Due tomorrow'])
    if (task.plannedForDate === today) causes.push([35, 'Planned for today'])
    const slipped = overdueSince(task, today)
    if (slipped) {
      const age = daysBetween(slipped, today)
      causes.push([age <= 7 ? 32 : 10, (task.plannedForDate ? 'Planned ' : 'Was due ') + daysAgo(age)])
    }
    const worked = lastWorked.get(task.id)
    if (worked !== undefined && now - worked < 7 * DAY_MS) {
      const age = Math.max(0, Math.floor((now - worked) / DAY_MS))
      causes.push([26 - age * 2, age === 0 ? 'Worked on in the last day' : 'Worked on this week'])
    }
    if (task.status === 'in_progress') causes.push([12, 'Already started'])
    causes.sort((a, b) => b[0] - a[0])
    const score = causes.reduce((sum, [weight]) => sum + weight, 0) - (likelyTestProject(task.projectName) ? 200 : 0)
    scored.push({ task, score, reason: causes[0]?.[1] ?? 'Ready to start', order: scored.length })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ task, reason }) => ({ task, reason }))
}

/**
 * The server lists every started task under Today, however old. Separate the ones
 * chosen for this day from the ones that were only started and never finished.
 */
export function splitToday<T extends PlanTask>(rows: T[], date: string): { today: T[]; started: T[] } {
  const today: T[] = []
  const started: T[] = []
  for (const task of rows) {
    const chosen = task.status !== 'in_progress' || task.focusPin || [task.plannedForDate, task.dueDate, task.startDate].includes(date)
    ;(chosen ? today : started).push(task)
  }
  return { today, started }
}

export type ProjectGroup<T> = { id: string; name: string; tasks: T[] }
/** Keeps the incoming order: the first task seen places its project. */
export function groupByProject<T extends Pick<PlanTask, 'projectId' | 'projectName'>>(rows: T[]): ProjectGroup<T>[] {
  const groups = new Map<string, ProjectGroup<T>>()
  for (const task of rows) {
    const group = groups.get(task.projectId) ?? { id: task.projectId, name: task.projectName ?? 'Inbox', tasks: [] }
    group.tasks.push(task)
    groups.set(task.projectId, group)
  }
  return [...groups.values()]
}

/** "About 1 h 30 min, 1 without an estimate". Null when there is nothing to add up. */
export function planLoad(tasks: Pick<PlanTask, 'estimateMinutes'>[]): { minutes: number; missing: number; text: string } | null {
  if (!tasks.length) return null
  const minutes = tasks.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0)
  const missing = tasks.filter((t) => t.estimateMinutes === null).length
  if (missing === tasks.length) return { minutes, missing, text: 'No estimates yet' }
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const total = [h ? h + ' h' : '', m || !h ? m + ' min' : ''].filter(Boolean).join(' ')
  return { minutes, missing, text: 'About ' + total + (missing ? ', ' + missing + ' without an estimate' : '') }
}
