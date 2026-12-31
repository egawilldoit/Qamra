import { Hono } from 'hono'
import { z } from 'zod'
import { all, bumpRevision, readSettings } from '../../db/rows'
import { addDays, localDate, startOfLocalDay } from '../../domain/time'
import { LIVE_TASKS, TASK_VIEWS, readTaskCounts, taskViewPredicate } from '../task-views'
import { conflict, invalid, notFound } from '../errors'
import { projectGuard, projectGuardFailed } from '../project-guard'
import {
  TASK_RECURRENCE_RULES,
  buildRecurrence,
  isValidDateOnly,
  isValidTimezone,
  parseRecurrence,
  recurrenceStatements,
} from '../recurrence'
import { type AppEnv, planDate, readBody, readId, readQuery } from './input'

/**
 * Native Projects & Tasks: Qamra's own permanent records in D1, moved from EGA House.
 * Separate from the synced cache in items, which the 30-day retention pass prunes.
 */

export const nativeRoutes = new Hono<AppEnv>()

export const TASK_STATUSES = ['todo', 'in_progress', 'review', 'done', 'blocked', 'canceled'] as const
export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export const PROJECT_STATUSES = ['planned', 'active', 'done', 'paused', 'archived'] as const
export { TASK_VIEWS } from '../task-views'
export type { TaskView } from '../task-views'
export const INBOX_ID = 'p_inbox'

type TaskStatus = (typeof TASK_STATUSES)[number]

type AreaRow = {
  id: string; name: string; icon: string | null; color: string | null; description: string | null
  sort_order: number; archived_at: number | null; created_at: number; updated_at: number
}
type NativeProjectRow = {
  id: string; name: string; sort_order: number; archived: number; revision: number
  area_id: string | null; description: string | null; status: string; is_inbox: number
  ega_project_id: string | null; archived_at: number | null
}
type TaskRow = {
  id: string; project_id: string; title: string; description: string | null; blocked_reason: string | null
  status: TaskStatus; priority: string; estimate_minutes: number | null; focus_pin: number
  board_rank: string | null; start_date: string | null; due_date: string | null; planned_for_date: string | null
  recurrence: string | null; completed_at: number | null; archived_at: number | null; revision: number
  created_at: number; updated_at: number
}
type SubtaskRow = {
  id: string; task_id: string; title: string; completed: number; sort_order: number
}

const areaDto = (row: AreaRow) => ({
  id: row.id, name: row.name, icon: row.icon, color: row.color, description: row.description,
  sortOrder: row.sort_order, archivedAt: row.archived_at,
})

const taskDto = (row: TaskRow, projectName: string | null = null) => ({
  id: row.id,
  projectId: row.project_id,
  projectName,
  title: row.title,
  description: row.description,
  blockedReason: row.blocked_reason,
  status: row.status,
  priority: row.priority,
  estimateMinutes: row.estimate_minutes,
  focusPin: row.focus_pin === 1,
  boardRank: row.board_rank,
  startDate: row.start_date,
  dueDate: row.due_date,
  plannedForDate: row.planned_for_date,
  recurrence: row.recurrence ? (JSON.parse(row.recurrence) as unknown) : null,
  completedAt: row.completed_at,
  archivedAt: row.archived_at,
  revision: row.revision,
  updatedAt: row.updated_at,
})

const subtaskDto = (row: SubtaskRow) => ({
  id: row.id, taskId: row.task_id, title: row.title, completed: row.completed === 1, sortOrder: row.sort_order,
})

const newId = (prefix: string) => prefix + '_' + crypto.randomUUID()

export async function ensureInbox(db: D1Database): Promise<void> {
  const now = Date.now()
  await db
    .prepare(
      "INSERT OR IGNORE INTO projects (id, name, sort_order, status, is_inbox, created_at, updated_at) VALUES (?1, 'Inbox', 0, 'active', 1, ?2, ?2)",
    )
    .bind(INBOX_ID, now)
    .run()
}

async function planningToday(db: D1Database): Promise<{ today: string; zone: string }> {
  const settings = await readSettings(db)
  return { today: localDate(Date.now(), settings.planning_zone), zone: settings.planning_zone }
}

// ------------------------------------------------------------------ validation

const name = z.string().trim().min(1).max(120)
const title = z.string().trim().min(1).max(256)
const longText = z.string().max(20_000).nullable()
const dateOrNull = planDate.nullable()
const revision = z.number().int().positive()
const flag = z.enum(['0', '1', 'true', 'false']).transform((v) => v === '1' || v === 'true')

const areaCreate = z.strictObject({
  name: name.max(80),
  icon: z.string().trim().max(32).nullable().optional(),
  color: z.string().trim().max(32).nullable().optional(),
  description: longText.optional(),
})
const areaUpdate = areaCreate.partial().extend({
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  archived: z.boolean().optional(),
})

const projectCreate = z.strictObject({
  name: name.max(80),
  idempotencyKey:z.string().regex(/^ui:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).optional(),
  description: longText.optional(),
  areaId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).nullable().optional(),
  status: z.enum(PROJECT_STATUSES).exclude(['archived']).optional(),
})
const projectUpdate = z.strictObject({
  name: name.max(80).optional(),
  description: longText.optional(),
  areaId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).nullable().optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  revision: revision.optional(),
})

const projectIdSchema=z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/)
const projectBulk=z.strictObject({
  action:z.enum(['archive','restore']),
  projects:z.array(z.strictObject({id:projectIdSchema,revision})).min(1).max(80),
})
const projectMerge=z.strictObject({targetId:projectIdSchema,revision:revision.optional(),targetRevision:revision.optional()})

const taskCreate = z.strictObject({
  title,
  projectId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).optional(),
  description: longText.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  estimateMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  focusPin: z.boolean().optional(),
  dueDate: dateOrNull.optional(),
  plannedForDate: dateOrNull.optional(),
})
const taskUpdate = taskCreate.partial().extend({
  blockedReason: z.string().max(2_000).nullable().optional(),
  boardRank: z.string().regex(/^[0-9A-Z]{1,512}$/).nullable().optional(),
  startDate: dateOrNull.optional(),
  archived: z.boolean().optional(),
  revision: revision.optional(),
  // null removes the recurrence; { rule } sets or changes it.
  recurrence: z
    .union([
      z.null(),
      z.strictObject({
        rule: z.enum(TASK_RECURRENCE_RULES),
        anchorDate: z.string().optional(),
        timezone: z.string().optional(),
      }),
    ])
    .optional(),
})
const taskListQuery = z.object({
  view: z.enum(TASK_VIEWS).optional(),
  q: z.string().trim().max(120).optional(),
  projectId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  plannedForDate: planDate.optional(),
  focusPin: flag.optional(),
  includeArchived: flag.optional(),
  timerEligible: flag.optional(),
  offset: z.coerce.number().int().min(0).max(50_000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(50),
})
const subtaskCreate = z.strictObject({ title })
const subtaskUpdate = z.strictObject({ title: title.optional(), completed: z.boolean().optional() })
const syncSetting = z.strictObject({ egaSyncEnabled: z.boolean() })

// ------------------------------------------------------------------ areas

nativeRoutes.get('/native/areas', async (c) => {
  const rows = await all<AreaRow>(c.env.DB.prepare('SELECT * FROM areas ORDER BY sort_order, name COLLATE NOCASE, id'))
  return c.json({ data: rows.map(areaDto) })
})

nativeRoutes.post('/native/areas', async (c) => {
  const input = await readBody(c, areaCreate)
  const now = Date.now()
  const db = c.env.DB
  const statement = db
    .prepare(
      'INSERT INTO areas (id, name, icon, color, description, sort_order, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM areas), ?6, ?6) RETURNING *',
    )
    .bind(newId('a'), input.name, input.icon ?? null, input.color ?? null, input.description ?? null, now)
  const [created] = await db.batch<AreaRow>([statement, bumpRevision(db)])
  return c.json(areaDto(created!.results[0]!), 201)
})

nativeRoutes.patch('/native/areas/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, areaUpdate)
  const now = Date.now()
  const db = c.env.DB
  const statement = db
    .prepare(
      'UPDATE areas SET name = COALESCE(?1, name), icon = CASE WHEN ?2 = 1 THEN ?3 ELSE icon END,' +
        ' color = CASE WHEN ?4 = 1 THEN ?5 ELSE color END, description = CASE WHEN ?6 = 1 THEN ?7 ELSE description END,' +
        ' sort_order = COALESCE(?8, sort_order),' +
        ' archived_at = CASE WHEN ?9 = 1 THEN ?10 WHEN ?9 = 0 THEN NULL ELSE archived_at END, updated_at = ?11' +
        ' WHERE id = ?12 RETURNING *',
    )
    .bind(
      input.name ?? null,
      input.icon !== undefined ? 1 : 0, input.icon ?? null,
      input.color !== undefined ? 1 : 0, input.color ?? null,
      input.description !== undefined ? 1 : 0, input.description ?? null,
      input.sortOrder ?? null,
      input.archived === undefined ? -1 : Number(input.archived), input.archived ? now : null,
      now, id,
    )
  const [updated] = await db.batch<AreaRow>([statement, bumpRevision(db)])
  const row = updated?.results[0]
  if (!row) throw notFound()
  return c.json(areaDto(row))
})

nativeRoutes.post('/native/areas/:id/archive', async (c) => {
  const db = c.env.DB
  const [updated] = await db.batch<AreaRow>([
    db.prepare('UPDATE areas SET archived_at = COALESCE(archived_at, ?1), updated_at = ?1 WHERE id = ?2 RETURNING *')
      .bind(Date.now(), readId(c)),
    bumpRevision(db),
  ])
  const row = updated?.results[0]
  if (!row) throw notFound()
  return c.json(areaDto(row))
})

// ------------------------------------------------------------------ projects

type ProjectStats = {
  id: string
  task_total: number
  task_open: number
  task_done: number
  tracked_seconds: number
}

const PROJECT_STATS = 'SELECT p.id,' +
  " (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status <> 'canceled') AS task_total," +
  " (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status NOT IN ('done', 'canceled')) AS task_open," +
  " (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status = 'done') AS task_done," +
  ' (SELECT COALESCE(SUM(d.total_seconds), 0) FROM time_daily d WHERE d.project_id = p.id) AS tracked_seconds' +
  ' FROM projects p'

async function projectLinks(db: D1Database, projectId?: string) {
  return all<{ id: string; connection_id: string; identity_type: string; native_id: string; label: string | null; project_id: string | null }>(
    db
      .prepare(
        "SELECT l.id, l.connection_id, l.identity_type, l.native_id, l.label, l.project_id FROM project_links l" +
          " WHERE l.identity_type <> 'item' AND l.project_id IS NOT NULL AND (?1 IS NULL OR l.project_id = ?1)" +
          ' ORDER BY l.connection_id, l.label COLLATE NOCASE, l.id',
      )
      .bind(projectId ?? null),
  )
}

const linkDto = (row: { id: string; connection_id: string; identity_type: string; native_id: string; label: string | null }) => ({
  id: row.id, source: row.connection_id, type: row.identity_type, nativeId: row.native_id, label: row.label,
})

function nativeProjectDto(
  row: NativeProjectRow,
  stats: ProjectStats | undefined,
  area: AreaRow | undefined,
  links: Awaited<ReturnType<typeof projectLinks>>,
) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    archived: row.archived === 1,
    isInbox: row.is_inbox === 1,
    area: area ? { id: area.id, name: area.name, color: area.color, icon: area.icon } : null,
    egaProjectId: row.ega_project_id,
    revision: row.revision,
    tasks: { total: stats?.task_total ?? 0, open: stats?.task_open ?? 0, done: stats?.task_done ?? 0 },
    trackedSeconds: stats?.tracked_seconds ?? 0,
    links: links.filter((l) => l.project_id === row.id).map(linkDto),
  }
}

nativeRoutes.get('/native/projects', async (c) => {
  const db = c.env.DB
  await ensureInbox(db)
  const includeArchived = c.req.query('includeArchived') === '1'
  const [projects, stats, areas, links] = await Promise.all([
    all<NativeProjectRow>(
      db.prepare('SELECT * FROM projects WHERE (?1 = 1 OR archived = 0) ORDER BY is_inbox DESC, sort_order, name COLLATE NOCASE, id').bind(includeArchived ? 1 : 0),
    ),
    all<ProjectStats>(db.prepare(PROJECT_STATS)),
    all<AreaRow>(db.prepare('SELECT * FROM areas')),
    projectLinks(db),
  ])
  const byId = new Map(stats.map((s) => [s.id, s]))
  const areaById = new Map(areas.map((a) => [a.id, a]))
  return c.json({
    data: projects.map((p) => nativeProjectDto(p, byId.get(p.id), p.area_id ? areaById.get(p.area_id) : undefined, links)),
    areas: areas.filter((a) => a.archived_at === null).map(areaDto),
  })
})

async function loadProjectDetail(db: D1Database, id: string) {
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<NativeProjectRow>()
  if (!row) throw notFound()
  const [stats, area, links, tasks, subtasks] = await Promise.all([
    db.prepare(PROJECT_STATS + ' WHERE p.id = ?').bind(id).first<ProjectStats>(),
    row.area_id ? db.prepare('SELECT * FROM areas WHERE id = ?').bind(row.area_id).first<AreaRow>() : Promise.resolve(null),
    projectLinks(db, id),
    all<TaskRow>(
      db.prepare(
        "SELECT * FROM tasks WHERE project_id = ?1 AND archived_at IS NULL" +
          " ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'blocked' THEN 1 WHEN 'review' THEN 2 WHEN 'todo' THEN 3 ELSE 4 END," +
          ' focus_pin DESC, board_rank, updated_at DESC, id LIMIT 500',
      ).bind(id),
    ),
    all<SubtaskRow>(
      db.prepare('SELECT s.* FROM task_subtasks s JOIN tasks t ON t.id = s.task_id WHERE t.project_id = ? ORDER BY s.sort_order, s.id').bind(id),
    ),
  ])
  return {
    project: nativeProjectDto(row, stats ?? undefined, area ?? undefined, links),
    tasks: tasks.map((t) => ({
      ...taskDto(t, row.name),
      subtasks: subtasks.filter((s) => s.task_id === t.id).map(subtaskDto),
    })),
  }
}

nativeRoutes.get('/native/projects/:id', async (c) => c.json(await loadProjectDetail(c.env.DB, readId(c))))

async function checkArea(db: D1Database, areaId: string | null | undefined) {
  if (!areaId) return
  const area = await db.prepare('SELECT id FROM areas WHERE id = ?').bind(areaId).first()
  if (!area) throw invalid('That area does not exist.')
}

async function requestFingerprint(value:unknown):Promise<string>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}

type ProjectReceipt={fingerprint:string;result_json:string}
const readProjectReceipt=(db:D1Database,id:string)=>db.prepare('SELECT fingerprint,result_json FROM project_operation_receipts WHERE operation_id=?').bind(id).first<ProjectReceipt>()

nativeRoutes.post('/native/projects', async (c) => {
  const input = await readBody(c, projectCreate)
  const db = c.env.DB
  const now = Date.now()
  const id=input.idempotencyKey?'p_'+input.idempotencyKey.slice(3).toLowerCase():newId('p')
  const operationId=input.idempotencyKey?'create:'+input.idempotencyKey.toLowerCase():null
  const fingerprint=await requestFingerprint([input.name,input.description??null,input.areaId??null,input.status??'active'])
  const replay=async()=>{
    if(!operationId)return null
    const receipt=await readProjectReceipt(db,operationId)
    if(!receipt)return null
    if(receipt.fingerprint!==fingerprint)throw conflict()
    const result=JSON.parse(receipt.result_json) as {projectId:string}
    return (await loadProjectDetail(db,result.projectId)).project
  }
  const previous=await replay()
  if(previous)return c.json(previous)
  await checkArea(db, input.areaId)
  const [created] = await db.batch<NativeProjectRow>([
    db.prepare(
      'INSERT INTO projects (id, name, sort_order, description, area_id, status, created_at, updated_at)' +
        ' VALUES (?1, ?2, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects), ?3, ?4, ?5, ?6, ?6) ON CONFLICT(id) DO NOTHING RETURNING *',
    ).bind(id, input.name, input.description ?? null, input.areaId ?? null, input.status ?? 'active', now),
    ...(operationId?[db.prepare('INSERT INTO project_operation_receipts(operation_id,fingerprint,result_json,created_at) SELECT ?,?,?,? WHERE changes()>0').bind(operationId,fingerprint,JSON.stringify({projectId:id}),now)]:[]),
    db.prepare('UPDATE settings SET projection_revision=projection_revision+1 WHERE id=1 AND changes()>0'),
  ])
  if(!created?.results[0]){
    const existing=await replay()
    if(!existing)throw conflict()
    return c.json(existing)
  }
  return c.json((await loadProjectDetail(db,id)).project,201)
})

nativeRoutes.patch('/native/projects/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, projectUpdate)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<NativeProjectRow>()
  if (!current) throw notFound()
  await checkArea(db, input.areaId)
  if (current.is_inbox === 1 && input.status === 'archived') throw invalid('The Inbox project cannot be archived.')
  const status = input.status ?? current.status
  const now = Date.now()
  const [updated] = await db.batch<NativeProjectRow>([
    db.prepare(
      'UPDATE projects SET name = COALESCE(?1, name), description = CASE WHEN ?2 = 1 THEN ?3 ELSE description END,' +
        ' area_id = CASE WHEN ?4 = 1 THEN ?5 ELSE area_id END, status = ?6, archived = ?7,' +
        ' archived_at = CASE WHEN ?7 = 1 THEN COALESCE(archived_at, ?8) ELSE NULL END,' +
        ' revision = revision + 1, updated_at = ?8 WHERE id = ?9 AND revision = ?10 RETURNING *',
    ).bind(
      input.name ?? null,
      input.description !== undefined ? 1 : 0, input.description ?? null,
      input.areaId !== undefined ? 1 : 0, input.areaId ?? null,
      status, status === 'archived' ? 1 : 0, now, id, input.revision ?? current.revision,
    ),
    bumpRevision(db),
  ])
  if (!updated?.results[0]) throw conflict()
  return c.json((await loadProjectDetail(db, id)).project)
})

nativeRoutes.post('/native/projects/:id/archive', async (c) => {
  const id = readId(c)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<NativeProjectRow>()
  if (!current) throw notFound()
  if (current.is_inbox === 1) throw invalid('The Inbox project cannot be archived.')
  const now = Date.now()
  await db.batch([
    db.prepare("UPDATE projects SET status = 'archived', archived = 1, archived_at = COALESCE(archived_at, ?1), revision = revision + 1, updated_at = ?1 WHERE id = ?2").bind(now, id),
    bumpRevision(db),
  ])
  return c.json((await loadProjectDetail(db, id)).project)
})

// ------------------------------------------------------------------ tasks

nativeRoutes.post('/native/projects/bulk',async c=>{
  const {action,projects}=await readBody(c,projectBulk)
  const db=c.env.DB,archived=action==='archive'?1:0
  if(new Set(projects.map(p=>p.id)).size!==projects.length)throw invalid('Select each project only once.')
  if(projects.some(p=>p.id===INBOX_ID))throw invalid('The Inbox project cannot be archived or restored.')
  const selection=JSON.stringify([...projects].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0))
  const fingerprint=await requestFingerprint([action,selection])
  const operationId='bulk:'+fingerprint
  const rows=await all<NativeProjectRow>(db.prepare("SELECT p.* FROM projects p JOIN json_each(?) j ON p.id=json_extract(j.value,'$.id')").bind(selection))
  if(rows.length!==projects.length)throw notFound()
  if(rows.some(p=>p.is_inbox))throw invalid('The Inbox project cannot be archived or restored.')
  // A receipt records the exact committed revision of each project, including
  // already-in-state rows. A rename/restore after that operation conflicts.
  const replay=async()=>{
    const found=await db.prepare("SELECT r.fingerprint,(SELECT COUNT(*) FROM json_each(r.result_json) j JOIN projects p ON p.id=j.key AND p.revision=j.value AND p.archived=?) AS n FROM project_operation_receipts r WHERE r.operation_id=?").bind(archived,operationId).first<{fingerprint:string;n:number}>()
    if(found){if(found.fingerprint===fingerprint&&Number(found.n)===projects.length)return true;throw conflict()}
    return false
  }
  const response=(changed:number)=>({action,changed,ids:projects.map(p=>p.id)})
  if(await replay())return c.json(response(0))
  const now=Date.now()
  try{
    const [,updated]=await db.batch<{id:string}>([
      projectGuard(db,"NOT EXISTS(SELECT 1 FROM project_operation_receipts WHERE operation_id=?) AND (SELECT COUNT(*) FROM json_each(?) j JOIN projects p ON p.id=json_extract(j.value,'$.id') AND p.is_inbox=0 AND p.revision=json_extract(j.value,'$.revision'))=?",[operationId,selection,projects.length]),
      db.prepare("UPDATE projects SET archived=?1,status=CASE WHEN ?1=1 THEN 'archived' WHEN status='archived' THEN 'active' ELSE status END,archived_at=CASE WHEN ?1=1 THEN COALESCE(archived_at,?2) ELSE NULL END,revision=revision+1,updated_at=?2 WHERE archived<>?1 AND is_inbox=0 AND EXISTS(SELECT 1 FROM json_each(?3) j WHERE projects.id=json_extract(j.value,'$.id') AND projects.revision=json_extract(j.value,'$.revision')) RETURNING id").bind(archived,now,selection),
      db.prepare('UPDATE settings SET projection_revision=projection_revision+1 WHERE id=1 AND changes()>0'),
      db.prepare("INSERT INTO project_operation_receipts(operation_id,fingerprint,result_json,created_at) SELECT ?,?,json_group_object(p.id,p.revision),? FROM projects p JOIN json_each(?) j ON p.id=json_extract(j.value,'$.id')").bind(operationId,fingerprint,now,selection),
    ])
    return c.json(response(updated?.results.length??0))
  }catch(error){
    if(projectGuardFailed(error)){if(await replay())return c.json(response(0));throw conflict()}
    throw error
  }
})

nativeRoutes.post('/native/projects/:id/merge',async c=>{
  const sourceId=readId(c),{targetId,revision:expected,targetRevision}=await readBody(c,projectMerge)
  if(sourceId===targetId)throw invalid('Choose a different target project.')
  if(sourceId===INBOX_ID||targetId===INBOX_ID)throw invalid('The Inbox project cannot be merged.')
  const db=c.env.DB,now=Date.now()
  const [source,target]=await Promise.all([sourceId,targetId].map(id=>db.prepare('SELECT * FROM projects WHERE id=?').bind(id).first<NativeProjectRow>()))
  if(!source||!target)throw notFound()
  if(source.is_inbox||target.is_inbox)throw invalid('The Inbox project cannot be merged.')
  if(source.archived)throw conflict()
  if(target.archived)throw invalid('Restore the target project before merging.')
  if((expected!==undefined&&source.revision!==expected)||(targetRevision!==undefined&&target.revision!==targetRevision))throw conflict()
  try{
    const [,moved]=await db.batch<{n:number}>([
      projectGuard(db,
        "EXISTS(SELECT 1 FROM projects WHERE id=? AND revision=? AND archived=0 AND is_inbox=0) AND EXISTS(SELECT 1 FROM projects WHERE id=? AND revision=? AND archived=0 AND is_inbox=0) AND NOT EXISTS(SELECT 1 FROM ega_project_map m JOIN projects p ON p.ega_project_id=m.ega_project_id WHERE p.id=? AND m.project_id NOT IN (?,?))",
        [sourceId,source.revision,targetId,target.revision,sourceId,sourceId,targetId]),
      db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id=?').bind(sourceId),
      db.prepare('UPDATE tasks SET project_id=?,revision=revision+1,updated_at=? WHERE project_id=?').bind(targetId,now,sourceId),
      db.prepare('UPDATE project_links SET project_id=?,revision=revision+1 WHERE project_id=?').bind(targetId,sourceId),
      db.prepare('UPDATE items SET project_id=?,revision=revision+1 WHERE project_id=?').bind(targetId,sourceId),
      db.prepare('UPDATE routine_blocks SET project_id=?,updated_at=? WHERE project_id=?').bind(targetId,now,sourceId),
      db.prepare('UPDATE daily_work_blocks SET project_id=?,updated_at=? WHERE project_id=?').bind(targetId,now,sourceId),
      db.prepare('INSERT OR IGNORE INTO ega_project_map(ega_project_id,project_id,metadata_applied,imported_at) SELECT ega_project_id,?,1,? FROM projects WHERE id=? AND ega_project_id IS NOT NULL').bind(targetId,now,sourceId),
      db.prepare('UPDATE ega_project_map SET project_id=? WHERE project_id=?').bind(targetId,sourceId),
      db.prepare("UPDATE projects SET archived=1,status='archived',archived_at=?,ega_project_id=NULL,revision=revision+1,updated_at=? WHERE id=?").bind(now,now,sourceId),
      db.prepare('UPDATE projects SET ega_project_id=COALESCE(ega_project_id,?),revision=revision+1,updated_at=? WHERE id=?').bind(source.ega_project_id,now,targetId),
      ...rollupStatements(db),
      bumpRevision(db),
    ])
    return c.json({sourceId,targetId,movedTasks:Number(moved?.results[0]?.n??0),archived:true})
  }catch(error){if(projectGuardFailed(error))throw conflict();throw error}
})

async function checkProject(db: D1Database, projectId: string) {
  const project = await db.prepare('SELECT id,archived FROM projects WHERE id = ?').bind(projectId).first<{id:string;archived:number}>()
  if (!project) throw invalid('That project does not exist.')
  if(project.archived)throw invalid('That project is archived. Restore it first.')
}

nativeRoutes.get('/native/tasks/counts', async (c) => {
  const db = c.env.DB
  await ensureInbox(db)
  const { today, zone } = await planningToday(db)
  const [counts, tracked] = await Promise.all([
    readTaskCounts(db,today,zone),
    db.prepare('SELECT COALESCE(SUM(total_seconds), 0) AS seconds FROM time_daily WHERE local_date = ?1')
      .bind(today).first<{ seconds: number }>(),
  ])
  return c.json({
    date: today,
    planningZone: zone,
    ...counts,
    todayTrackedSeconds: Number(tracked?.seconds ?? 0),
  })
})

nativeRoutes.get('/native/tasks', async (c) => {
  const db = c.env.DB
  const q = readQuery(c, taskListQuery)
  const { today } = await planningToday(db)
  const where: string[] = []
  const params: unknown[] = []
  const add = (clause: string, ...values: unknown[]) => {
    let idx = params.length
    const rewritten = clause.replace(/\?/g, () => '?' + ++idx)
    params.push(...values)
    where.push(rewritten)
  }

  if (!q.includeArchived) where.push(LIVE_TASKS)
  if(q.timerEligible) where.push(LIVE_TASKS,"t.status IN ('todo','in_progress','review')")
  if (q.projectId) add('t.project_id = ?', q.projectId)
  if (q.status) add('t.status = ?', q.status)
  if (q.plannedForDate) add('t.planned_for_date = ?', q.plannedForDate)
  if (q.focusPin !== undefined) add('t.focus_pin = ?', Number(q.focusPin))
  if (q.q) {
    // D1's LIKE pattern limit is shorter than our validated query length.
    // INSTR preserves literal substring matching (including % and _).
    add("(instr(lower(t.title),lower(?))>0 OR instr(lower(COALESCE(t.description,'')),lower(?))>0 OR instr(lower(p.name),lower(?))>0)", q.q,q.q,q.q)
  }

  let orderBy = 't.focus_pin DESC, t.planned_for_date, t.board_rank, t.updated_at DESC, t.id'
  if (q.view) {
    const predicate = taskViewPredicate(q.view, '?')
    const count = (predicate.match(/\?/g) ?? []).length
    add(predicate, ...Array.from({length:count},() => today))
    if (q.view === 'today') orderBy = "CASE t.status WHEN 'in_progress' THEN 0 WHEN 'blocked' THEN 2 ELSE 1 END, t.focus_pin DESC, t.planned_for_date, t.due_date, t.board_rank, t.id"
    else if (q.view === 'upcoming') orderBy = 'COALESCE(t.planned_for_date, t.due_date), t.focus_pin DESC, t.updated_at DESC, t.id'
    else if (q.view === 'anytime') orderBy = "CASE t.status WHEN 'in_progress' THEN 0 WHEN 'review' THEN 1 ELSE 2 END, t.focus_pin DESC, t.updated_at DESC, t.id"
    else if (q.view === 'done') orderBy = 'COALESCE(t.completed_at, t.updated_at) DESC, t.id'
  }

  const whereSql = where.length > 0 ? ' WHERE ' + where.join(' AND ') : ''
  const limitParam = params.length + 1
  const offsetParam = params.length + 2
  const [totalRow, rows] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS n FROM tasks t JOIN projects p ON p.id = t.project_id' + whereSql)
      .bind(...params)
      .first<{ n: number }>(),
    all<TaskRow & { project_name: string }>(
      db
        .prepare(
          'SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id' +
            whereSql +
            ' ORDER BY ' + orderBy +
            ' LIMIT ?' + limitParam + ' OFFSET ?' + offsetParam,
        )
        .bind(...params, q.limit, q.offset),
    ),
  ])
  const total = Number(totalRow?.n ?? 0)
  const nextOffset = q.offset + rows.length
  return c.json({
    data: await withSubtasks(db, rows),
    total,
    hasMore: nextOffset < total,
    nextOffset: nextOffset < total ? nextOffset : null,
  })
})

async function loadTask(db: D1Database, id: string) {
  const row = await db
    .prepare('SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?')
    .bind(id)
    .first<TaskRow & { project_name: string }>()
  if (!row) throw notFound()
  const subtasks = await all<SubtaskRow>(db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY sort_order, id').bind(id))
  return { ...taskDto(row, row.project_name), subtasks: subtasks.map(subtaskDto) }
}

nativeRoutes.get('/native/tasks/:id', async (c) => c.json(await loadTask(c.env.DB, readId(c))))

nativeRoutes.post('/native/tasks', async (c) => {
  const input = await readBody(c, taskCreate)
  const db = c.env.DB
  let projectId = input.projectId
  if (projectId) await checkProject(db, projectId)
  else {
    await ensureInbox(db)
    projectId = (await db.prepare('SELECT id FROM projects WHERE is_inbox = 1').first<{ id: string }>())?.id ?? INBOX_ID
  }
  const now = Date.now()
  const status = input.status ?? 'todo'
  const id = newId('t')
  try{await db.batch([
    projectGuard(db,'EXISTS(SELECT 1 FROM projects WHERE id=? AND archived=0)',[projectId]),
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, description, status, priority, estimate_minutes, focus_pin, due_date, planned_for_date, completed_at, created_at, updated_at)' +
        ' VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)',
    ).bind(
      id, projectId, input.title, input.description ?? null, status, input.priority ?? 'medium',
      input.estimateMinutes ?? null, input.focusPin ? 1 : 0, input.dueDate ?? null, input.plannedForDate ?? null,
      status === 'done' ? now : null, now,
    ),
    bumpRevision(db),
  ])}catch(error){if(projectGuardFailed(error))throw conflict();throw error}
  return c.json(await loadTask(db, id), 201)
})

nativeRoutes.patch('/native/tasks/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, taskUpdate)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>()
  if (!current) throw notFound()
  if (input.projectId && input.projectId!==current.project_id) await checkProject(db, input.projectId)
  const start = input.startDate !== undefined ? input.startDate : current.start_date
  const due = input.dueDate !== undefined ? input.dueDate : current.due_date
  if (start && due && due < start) throw invalid('The due date is before the start date.')
  const status = input.status ?? current.status
  const now = Date.now()
  const completedAt = status === 'done' ? (current.status === 'done' ? current.completed_at : now) : null
  let recurrenceJson = current.recurrence
  if (input.recurrence === null) {
    recurrenceJson = null
  } else if (input.recurrence) {
    const plan = await planningToday(db)
    const anchor = input.recurrence.anchorDate ?? input.plannedForDate ?? current.planned_for_date ?? due ?? plan.today
    if (!isValidDateOnly(anchor)) throw invalid('The recurrence anchor date is invalid.')
    const timezone = input.recurrence.timezone ?? parseRecurrence(current.recurrence)?.timezone ?? plan.zone
    if (!isValidTimezone(timezone)) throw invalid('The recurrence timezone is invalid.')
    const built = buildRecurrence(input.recurrence.rule, anchor, timezone)
    if (!built) throw invalid('The recurrence is invalid.')
    recurrenceJson = JSON.stringify(built)
  }
  const completing = status === 'done' && current.status !== 'done'
  const moveGuard=input.projectId&&input.projectId!==current.project_id?[projectGuard(db,'EXISTS(SELECT 1 FROM projects WHERE id=? AND archived=0)',[input.projectId])]:[]
  let result:D1Result<TaskRow>[]
  try{result=await db.batch<TaskRow>([
    ...moveGuard,
    db.prepare(
      'UPDATE tasks SET title = COALESCE(?1, title), project_id = COALESCE(?2, project_id),' +
        ' description = CASE WHEN ?3 = 1 THEN ?4 ELSE description END, status = ?5, priority = COALESCE(?6, priority),' +
        ' estimate_minutes = CASE WHEN ?7 = 1 THEN ?8 ELSE estimate_minutes END, focus_pin = COALESCE(?9, focus_pin),' +
        ' board_rank = CASE WHEN ?10 = 1 THEN ?11 ELSE board_rank END,' +
        ' start_date = CASE WHEN ?12 = 1 THEN ?13 ELSE start_date END, due_date = CASE WHEN ?14 = 1 THEN ?15 ELSE due_date END,' +
        ' planned_for_date = CASE WHEN ?16 = 1 THEN ?17 ELSE planned_for_date END,' +
        ' blocked_reason = CASE WHEN ?18 = 1 THEN ?19 ELSE blocked_reason END,' +
        ' archived_at = CASE WHEN ?20 = 1 THEN COALESCE(archived_at, ?21) WHEN ?20 = 0 THEN NULL ELSE archived_at END,' +
        ' completed_at = ?22, revision = revision + 1, updated_at = ?21,' +
        ' recurrence = CASE WHEN ?25 = 1 THEN ?26 ELSE recurrence END' +
        ' WHERE id = ?23 AND revision = ?24 RETURNING *',
    ).bind(
      input.title ?? null, input.projectId ?? null,
      input.description !== undefined ? 1 : 0, input.description ?? null,
      status, input.priority ?? null,
      input.estimateMinutes !== undefined ? 1 : 0, input.estimateMinutes ?? null,
      input.focusPin === undefined ? null : Number(input.focusPin),
      input.boardRank !== undefined ? 1 : 0, input.boardRank ?? null,
      input.startDate !== undefined ? 1 : 0, input.startDate ?? null,
      input.dueDate !== undefined ? 1 : 0, input.dueDate ?? null,
      input.plannedForDate !== undefined ? 1 : 0, input.plannedForDate ?? null,
      input.blockedReason !== undefined ? 1 : 0, input.blockedReason ?? null,
      input.archived === undefined ? -1 : Number(input.archived), now,
      completedAt, id, input.revision ?? current.revision,
      input.recurrence !== undefined ? 1 : 0, recurrenceJson,
    ),
    // Same batch as the completion: the next occurrence is created only if this update applied.
    ...(completing ? recurrenceStatements(db, id, recurrenceJson, now, newId('t')) : []),
    ...rollupStatements(db),
    bumpRevision(db),
  ])}catch(error){if(projectGuardFailed(error))throw conflict();throw error}
  if (!result[moveGuard.length]?.results[0]) throw conflict()
  return c.json(await loadTask(db, id))
})

/** Cancel keeps the row and its timer history. */
nativeRoutes.delete('/native/tasks/:id', async (c) => {
  const id = readId(c)
  const db = c.env.DB
  const row = await db
    .prepare("UPDATE tasks SET status = 'canceled', revision = revision + 1, updated_at = ?1 WHERE id = ?2 RETURNING id")
    .bind(Date.now(), id)
    .first()
  if (!row) throw notFound()
  await bumpRevision(db).run()
  return c.json(await loadTask(db, id))
})

/**
 * Rebuilds time_daily from task_sessions in SQL. Used inside the same db.batch() as a task
 * change, so the move and the new attribution commit together, and each batch sees the
 * task projects committed before it. Days come from task_sessions.local_date (planning
 * zone at import); sessions without one fall back to their UTC date.
 */
function rollupStatements(db: D1Database): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM time_daily'),
    db.prepare(
      'INSERT INTO time_daily (local_date, project_id, total_seconds, session_count, updated_at)' +
        " SELECT COALESCE(s.local_date, date(s.started_at / 1000, 'unixepoch')), t.project_id," +
        ' SUM(COALESCE(s.duration_seconds, 0)), COUNT(*), ?1' +
        ' FROM task_sessions s JOIN tasks t ON t.id = s.task_id WHERE s.ended_at IS NOT NULL GROUP BY 1, 2',
    ).bind(Date.now()),
  ]
}

// ------------------------------------------------------------------ subtasks

nativeRoutes.post('/native/tasks/:id/subtasks', async (c) => {
  const taskId = readId(c)
  const { title: text } = await readBody(c, subtaskCreate)
  const db = c.env.DB
  const task = await db.prepare('SELECT id FROM tasks WHERE id = ?').bind(taskId).first()
  if (!task) throw notFound()
  const now = Date.now()
  await db.batch([
    db
    .prepare(
      'INSERT INTO task_subtasks (id, task_id, title, completed, sort_order, created_at, updated_at)' +
        ' VALUES (?1, ?2, ?3, 0, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM task_subtasks WHERE task_id = ?2), ?4, ?4)',
    )
    .bind(newId('s'), taskId, text, now),
    bumpRevision(db),
  ])
  return c.json(await loadTask(db, taskId), 201)
})

nativeRoutes.patch('/native/subtasks/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, subtaskUpdate)
  const db = c.env.DB
  const now = Date.now()
  const [updatedSub] = await db.batch<{ task_id: string }>([
    db
    .prepare(
      'UPDATE task_subtasks SET title = COALESCE(?1, title), completed = COALESCE(?2, completed),' +
        ' completed_at = CASE WHEN ?2 = 1 THEN COALESCE(completed_at, ?3) WHEN ?2 = 0 THEN NULL ELSE completed_at END,' +
        ' updated_at = ?3 WHERE id = ?4 RETURNING task_id',
    )
    .bind(input.title ?? null, input.completed === undefined ? null : Number(input.completed), now, id),
    bumpRevision(db),
  ])
  const row = updatedSub?.results[0]
  if (!row) throw notFound()
  return c.json(await loadTask(db, row.task_id))
})

nativeRoutes.delete('/native/subtasks/:id', async (c) => {
  const db = c.env.DB
  const [deletedSub] = await db.batch<{ task_id: string }>([
    db.prepare('DELETE FROM task_subtasks WHERE id = ? RETURNING task_id').bind(readId(c)),
    bumpRevision(db),
  ])
  const row = deletedSub?.results[0]
  if (!row) throw notFound()
  return c.json(await loadTask(db, row.task_id))
})

async function withSubtasks(db: D1Database, rows: (TaskRow & { project_name: string })[]) {
  if (rows.length === 0) return []
  const subtasks = await all<SubtaskRow>(
    db.prepare(
      'SELECT * FROM task_subtasks WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY sort_order, id',
    ).bind(JSON.stringify(rows.map((r) => r.id))),
  )
  return rows.map((r) => ({
    ...taskDto(r, r.project_name),
    subtasks: subtasks.filter((s) => s.task_id === r.id).map(subtaskDto),
  }))
}

// ------------------------------------------------------------------ today

nativeRoutes.get('/native/today', async (c) => {
  const db = c.env.DB
  const { today, zone } = await planningToday(db)
  const date = readQuery(c, z.object({ date: planDate.optional() })).date ?? today
  const rows = await all<TaskRow & { project_name: string }>(
    db
      .prepare(
        'SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id' +
          ' WHERE ' + LIVE_TASKS + ' AND ((' + taskViewPredicate('today') +
          ") OR (t.status='done' AND t.completed_at>=?2 AND t.completed_at<?3))" +
          " ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'blocked' THEN 2 WHEN 'done' THEN 3 ELSE 1 END," +
          ' t.focus_pin DESC, t.planned_for_date, t.board_rank, t.id LIMIT 300',
      )
      .bind(date,startOfLocalDay(date,zone),startOfLocalDay(addDays(date,1),zone)),
  )
  const tracked = await db
    .prepare('SELECT COALESCE(SUM(total_seconds), 0) AS seconds FROM time_daily WHERE local_date = ?')
    .bind(date)
    .first<{ seconds: number }>()
  const settings = await db.prepare('SELECT ega_sync_enabled FROM settings WHERE id = 1').first<{ ega_sync_enabled: number }>()
  return c.json({
    date,
    planningZone: zone,
    tasks: await withSubtasks(db, rows),
    trackedSeconds: tracked?.seconds ?? 0,
    egaSyncEnabled: (settings?.ega_sync_enabled ?? 1) === 1,
  })
})

// ------------------------------------------------------------------ EGA sync switch

nativeRoutes.get('/native/sync', async (c) => {
  const row = await c.env.DB.prepare('SELECT ega_sync_enabled FROM settings WHERE id = 1').first<{ ega_sync_enabled: number }>()
  return c.json({ egaSyncEnabled: (row?.ega_sync_enabled ?? 1) === 1 })
})

nativeRoutes.put('/native/sync', async (c) => {
  const { egaSyncEnabled } = await readBody(c, syncSetting)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE settings SET ega_sync_enabled = ?1, revision = revision + 1 WHERE id = 1').bind(egaSyncEnabled ? 1 : 0),
    bumpRevision(c.env.DB),
  ])
  return c.json({ egaSyncEnabled })
})
