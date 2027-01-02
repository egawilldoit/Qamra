/**
 * Recurring tasks, matching EGA House.
 *
 * tasks.recurrence is JSON { rule, anchorDate, timezone, nextOccurrenceDate }, copied from
 * EGA House task_recurrences. Qamra also stores lastGeneratedAt in that JSON once the task
 * has produced its next occurrence (EGA kept that in task_recurrences.last_generated_at).
 *
 * When a recurring task is completed, EGA creates a NEW task for the first occurrence after
 * the completion's local date in the recurrence timezone, due on that date, and moves the
 * schedule onto the new task. The completed task stays done.
 */

export const TASK_RECURRENCE_RULES = [
  'daily',
  'weekdays',
  'weekly:sunday',
  'weekly:monday',
  'weekly:tuesday',
  'weekly:wednesday',
  'weekly:thursday',
  'weekly:friday',
  'weekly:saturday',
  'monthly:day-of-month',
] as const

export type TaskRecurrenceRule = (typeof TASK_RECURRENCE_RULES)[number]

export type TaskRecurrence = {
  rule: TaskRecurrenceRule
  anchorDate: string
  timezone: string
  nextOccurrenceDate: string
  lastGeneratedAt?: string | null
}

const WEEKDAY_INDEX: Record<string, number> = {
  'weekly:sunday': 0,
  'weekly:monday': 1,
  'weekly:tuesday': 2,
  'weekly:wednesday': 3,
  'weekly:thursday': 4,
  'weekly:friday': 5,
  'weekly:saturday': 6,
}

export function isTaskRecurrenceRule(value: unknown): value is TaskRecurrenceRule {
  return typeof value === 'string' && (TASK_RECURRENCE_RULES as readonly string[]).includes(value)
}

function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  return date
}

export function isValidDateOnly(value: unknown): value is string {
  return parseDateOnly(value) !== null
}

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 128) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return true
  } catch {
    return false
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (d: Date, n: number) => {
  const next = new Date(d)
  next.setUTCDate(next.getUTCDate() + n)
  return next
}
const lastDayOfMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()

/** The occurrence strictly after fromDate, keeping the anchor's day of month for monthly rules. */
export function nextRecurrenceDateFromAnchor(rule: TaskRecurrenceRule, fromDate: string, anchorDate: string): string | null {
  const date = parseDateOnly(fromDate)
  const anchor = parseDateOnly(anchorDate)
  if (!date || !anchor) return null
  if (rule === 'daily') return iso(addDays(date, 1))
  if (rule === 'weekdays') {
    let next = addDays(date, 1)
    while (next.getUTCDay() === 0 || next.getUTCDay() === 6) next = addDays(next, 1)
    return iso(next)
  }
  if (rule === 'monthly:day-of-month') {
    const nextMonth = date.getUTCMonth() + 1
    const year = date.getUTCFullYear() + Math.floor(nextMonth / 12)
    const month = nextMonth % 12
    const day = Math.min(anchor.getUTCDate(), lastDayOfMonth(year, month))
    return iso(new Date(Date.UTC(year, month, day)))
  }
  const target = WEEKDAY_INDEX[rule]
  if (target === undefined) return null
  const days = (target - date.getUTCDay() + 7) % 7 || 7
  return iso(addDays(date, days))
}

/** Schedule stored when a user sets or changes a recurrence: next occurrence is after the anchor. */
export function buildRecurrence(rule: TaskRecurrenceRule, anchorDate: string, timezone: string): TaskRecurrence | null {
  const next = nextRecurrenceDateFromAnchor(rule, anchorDate, anchorDate)
  if (!next) return null
  return { rule, anchorDate, timezone, nextOccurrenceDate: next }
}

export function parseRecurrence(raw: string | null): TaskRecurrence | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (!v || typeof v !== 'object') return null
    if (!isTaskRecurrenceRule(v.rule) || !isValidDateOnly(v.anchorDate) || !isValidDateOnly(v.nextOccurrenceDate)) return null
    const timezone = isValidTimezone(v.timezone) ? v.timezone : 'UTC'
    return {
      rule: v.rule,
      anchorDate: v.anchorDate,
      timezone,
      nextOccurrenceDate: v.nextOccurrenceDate,
      lastGeneratedAt: typeof v.lastGeneratedAt === 'string' ? v.lastGeneratedAt : null,
    }
  } catch {
    return null
  }
}

export function localDateInZone(ms: number, timezone: string): string | null {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))
  const get = (t: string) => parts.find((p) => p.type === t)?.value
  const y = get('year'), m = get('month'), d = get('day')
  return y && m && d ? y + '-' + m + '-' + d : null
}

/** First occurrence strictly after the completion's local date, starting from nextOccurrenceDate. */
export function firstRecurrenceDateAfter(rec: TaskRecurrence, completedAtMs: number): string | null {
  const completedLocal = localDateInZone(completedAtMs, rec.timezone)
  if (!completedLocal) return null
  let candidate = rec.nextOccurrenceDate
  for (let i = 0; i < 10_000 && candidate <= completedLocal; i++) {
    const next = nextRecurrenceDateFromAnchor(rec.rule, candidate, rec.anchorDate)
    if (!next || next <= candidate) return null
    candidate = next
  }
  return candidate > completedLocal ? candidate : null
}

export type RecurrencePlan = { generationDate: string; nextOccurrenceDate: string; completedJson: string; nextJson: string }

/** What completing a task at completedAtMs should generate, or null if nothing should be created. */
export function planNextOccurrence(raw: string | null, completedAtMs: number): RecurrencePlan | null {
  const rec = parseRecurrence(raw)
  if (!rec || rec.lastGeneratedAt) return null
  const generationDate = firstRecurrenceDateAfter(rec, completedAtMs)
  if (!generationDate) return null
  const nextOccurrenceDate = nextRecurrenceDateFromAnchor(rec.rule, generationDate, rec.anchorDate)
  if (!nextOccurrenceDate) return null
  const base = { rule: rec.rule, anchorDate: rec.anchorDate, timezone: rec.timezone, nextOccurrenceDate }
  return {
    generationDate,
    nextOccurrenceDate,
    completedJson: JSON.stringify({ ...base, lastGeneratedAt: new Date(completedAtMs).toISOString() }),
    nextJson: JSON.stringify(base),
  }
}

/**
 * Statements that create the next occurrence of task `taskId`, to run in the same db.batch()
 * as the completion. Every statement re-checks the stored row, so a completion that did not
 * apply (stale revision), a task that was already done, or a recurrence that already
 * generated writes nothing:
 * - the task is done, its completed_at is this completion (`now`), and its recurrence is
 *   still exactly the JSON that was read (`raw`);
 * - like EGA, if a task with the same project, title, goal and due date already exists,
 *   nothing is inserted, but the schedule is still marked generated.
 */
export function recurrenceStatements(
  db: D1Database,
  taskId: string,
  raw: string | null,
  now: number,
  newTaskId: string,
): D1PreparedStatement[] {
  const plan = planNextOccurrence(raw, now)
  if (!plan || raw === null) return []
  const guard =
    "src.id = ?1 AND src.status = 'done' AND src.completed_at = ?2 AND src.recurrence = ?3"
  const noTwin =
    'NOT EXISTS (SELECT 1 FROM tasks x WHERE x.id <> src.id AND x.project_id = src.project_id AND x.title = src.title' +
    ' AND x.goal_id IS src.goal_id AND x.due_date = ?4)'
  return [
    db
      .prepare(
        'INSERT INTO tasks (id, project_id, goal_id, title, description, status, priority, estimate_minutes, due_date, planned_for_date, start_time, end_time, recurrence, created_at, updated_at)' +
          " SELECT ?5, src.project_id, src.goal_id, src.title, src.description, 'todo', src.priority, src.estimate_minutes, ?4," +
          // Hours need a planned day. Without them the next occurrence is only due, as before.
          ' CASE WHEN src.start_time IS NOT NULL THEN ?4 END, src.start_time, src.end_time, ?6, ?2, ?2' +
          ' FROM tasks src WHERE ' + guard + ' AND ' + noTwin,
      )
      .bind(taskId, now, raw, plan.generationDate, newTaskId, plan.nextJson),
    db
      .prepare('UPDATE tasks SET recurrence = ?4 WHERE id = ?1 AND EXISTS (SELECT 1 FROM tasks src WHERE ' + guard + ')')
      .bind(taskId, now, raw, plan.completedJson),
  ]
}
