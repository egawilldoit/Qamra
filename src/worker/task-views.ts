import { addDays, startOfLocalDay } from '../domain/time'

/** A single exclusive classifier for visible native work. All callers alias tasks t,
 * projects p; the marker is bound by the caller, never user-provided SQL. */
export const TASK_VIEWS = ['inbox','today','upcoming','anytime','someday','blocked','done','all_open'] as const
export type TaskView = (typeof TASK_VIEWS)[number]
export const LIVE_TASKS = 't.archived_at IS NULL AND p.archived = 0'
/** The one day a task has in a calendar, and the tasks that belong in one. */
export const TASK_DAY = 'COALESCE(t.planned_for_date, t.due_date, t.start_date)'
export const CALENDAR_TASKS = `${LIVE_TASKS} AND t.someday = 0 AND t.status <> 'canceled'`
const OPEN = "t.status NOT IN ('done', 'canceled')"
export const AVAILABLE_TASKS = "t.status IN ('todo','in_progress','review')"
export function taskClassification(dateMarker='?1'):string{
  const d=dateMarker
  return `CASE
    WHEN t.status='done' THEN 'done'
    WHEN t.status='canceled' THEN 'closed'
    WHEN t.status='blocked' THEN 'blocked'
    WHEN t.someday=1 THEN 'someday'
    WHEN t.status='in_progress' OR t.today_pick_date=${d} THEN 'today'
    WHEN t.planned_for_date>${d} THEN 'upcoming'
    WHEN t.planned_for_date<=${d} OR t.due_date<=${d} OR t.start_date=${d} THEN 'today'
    WHEN t.start_date>${d} OR t.due_date>${d} THEN 'upcoming'
    WHEN t.focus_pin=1 OR t.evening=1 THEN 'today'
    WHEN p.is_inbox=1 THEN 'inbox'
    ELSE 'anytime' END`
}
export function taskViewPredicate(view: TaskView, dateMarker = '?1'): string {
  if(view==='all_open')return OPEN
  if(view==='done')return "t.status='done'"
  return `(${taskClassification(dateMarker)})='${view}'`
}
export const COUNT_VIEWS = ['inbox','today','upcoming','anytime','someday','blocked','done'] as const
export type CurrentTaskCounts = Record<(typeof COUNT_VIEWS)[number] | 'doneToday',number>
export async function readTaskCounts(db: D1Database,today:string,zone:string):Promise<CurrentTaskCounts>{
  // Classify once rather than repeating the full CASE for every view.
  const row=await db.prepare('SELECT '+COUNT_VIEWS.map(view=>`COALESCE(SUM(CASE WHEN view='${view}' THEN 1 ELSE 0 END),0) AS ${view}`).join(',')+
    ",COALESCE(SUM(CASE WHEN view='done' AND completed_at>=?2 AND completed_at<?3 THEN 1 ELSE 0 END),0) AS doneToday"+
    ' FROM (SELECT '+taskClassification()+' AS view,t.completed_at FROM tasks t JOIN projects p ON p.id=t.project_id WHERE '+LIVE_TASKS+')')
    .bind(today,startOfLocalDay(today,zone),startOfLocalDay(addDays(today,1),zone)).first<CurrentTaskCounts>()
  return {inbox:Number(row?.inbox??0),today:Number(row?.today??0),upcoming:Number(row?.upcoming??0),
    anytime:Number(row?.anytime??0),someday:Number(row?.someday??0),blocked:Number(row?.blocked??0),done:Number(row?.done??0),doneToday:Number(row?.doneToday??0)}
}
