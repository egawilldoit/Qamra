import { addDays, startOfLocalDay } from '../domain/time'

/** One source of truth for native list predicates and their visible counts.
 * All callers alias tasks as t and projects as p. Only fixed SQL fragments,
 * never user input, enter these clauses. Date placeholders are caller-bound.
 */
export const TASK_VIEWS = ['inbox','today','upcoming','anytime','blocked','done','all_open'] as const
export type TaskView = (typeof TASK_VIEWS)[number]
export const LIVE_TASKS = 't.archived_at IS NULL AND p.archived = 0'
const OPEN = "t.status NOT IN ('done', 'canceled')"

export function taskViewPredicate(view: TaskView, dateMarker = '?1'): string {
  switch (view) {
    case 'inbox': return `p.is_inbox = 1 AND ${OPEN}`
    case 'today': return `${OPEN} AND (t.focus_pin = 1 OR t.status = 'in_progress' OR t.planned_for_date <= ${dateMarker} OR t.due_date <= ${dateMarker})`
    case 'upcoming': return `${OPEN} AND (t.planned_for_date > ${dateMarker} OR t.due_date > ${dateMarker})`
    case 'anytime': return `t.status IN ('todo', 'in_progress', 'review') AND p.is_inbox = 0 AND (t.planned_for_date IS NULL OR t.planned_for_date <= ${dateMarker})`
    case 'blocked': return "t.status = 'blocked'"
    case 'done': return "t.status = 'done'"
    case 'all_open': return OPEN
  }
}

export const COUNT_VIEWS = ['inbox','today','upcoming','anytime','blocked','done'] as const

export type CurrentTaskCounts = Record<(typeof COUNT_VIEWS)[number] | 'doneToday',number>
export async function readTaskCounts(db: D1Database,today:string,zone:string):Promise<CurrentTaskCounts>{
  const row=await db.prepare('SELECT '+COUNT_VIEWS.map(view =>
    `COALESCE(SUM(CASE WHEN ${taskViewPredicate(view)} THEN 1 ELSE 0 END),0) AS ${view}`).join(',')+
    ", COALESCE(SUM(CASE WHEN t.status='done' AND t.completed_at>=?2 AND t.completed_at<?3 THEN 1 ELSE 0 END),0) AS doneToday"+
    ' FROM tasks t JOIN projects p ON p.id=t.project_id WHERE '+LIVE_TASKS)
    .bind(today,startOfLocalDay(today,zone),startOfLocalDay(addDays(today,1),zone)).first<CurrentTaskCounts>()
  return {inbox:Number(row?.inbox??0),today:Number(row?.today??0),upcoming:Number(row?.upcoming??0),
    anytime:Number(row?.anytime??0),blocked:Number(row?.blocked??0),done:Number(row?.done??0),doneToday:Number(row?.doneToday??0)}
}
