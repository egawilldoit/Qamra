import { Hono } from 'hono'
import { z } from 'zod'
import { all, bumpRevision, readSettings } from '../../db/rows'
import { addDays, localDate } from '../../domain/time'
import { ApiError, conflict, invalid, notFound } from '../errors'
import { type AppEnv, readBody, readId, readQuery } from './input'
import { recurrenceStatements } from '../recurrence'
import { AVAILABLE_TASKS, LIVE_TASKS } from '../task-views'

export const timerRoutes = new Hono<AppEnv>()

const OUTCOMES = ['done', 'in_progress', 'blocked', 'no_change'] as const
type TimerOutcome = (typeof OUTCOMES)[number]

type SessionJoinRow = {
  id: string
  task_id: string
  task_title: string
  task_status: string
  project_id: string
  project_name: string
  work_block_id: string | null
  started_at: number
  ended_at: number | null
  duration_seconds: number | null
  outcome: string | null
  handoff_note: string | null
  local_date: string | null
  idempotency_key: string | null
  revision: number
  created_at: number
  updated_at: number
}

const sessionDto = (row: SessionJoinRow) => ({
  id: row.id,
  taskId: row.task_id,
  taskTitle: row.task_title,
  taskStatus: row.task_status,
  projectId: row.project_id,
  projectName: row.project_name,
  workBlockId: row.work_block_id,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationSeconds: row.duration_seconds,
  outcome: row.outcome,
  handoffNote: row.handoff_note,
  localDate: row.local_date,
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const SELECT_SESSION =
  'SELECT s.*, t.title AS task_title, t.status AS task_status, t.project_id AS project_id, p.name AS project_name' +
  ' FROM task_sessions s JOIN tasks t ON t.id = s.task_id JOIN projects p ON p.id = t.project_id'

const newId = () => 'ts_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const optNote = z.string().trim().max(2000).nullable().optional()
const optKey = z.string().trim().min(1).max(128).optional()
const optEpoch = z.number().int().positive().optional()
const optRevision = z.number().int().positive().optional()

const startBody = z.object({
  taskId: z.string().trim().min(1).max(64),
  startedAt: optEpoch,
  idempotencyKey: optKey,
  switchIfRunning: z.boolean().optional(),
  outcome: z.enum(OUTCOMES).optional(),
  handoffNote: optNote,
  blockedReason: z.string().trim().max(500).nullable().optional(),
})

const stopBody = z.object({
  sessionId: z.string().trim().min(1).max(64).optional(),
  endedAt: optEpoch,
  outcome: z.enum(OUTCOMES).default('no_change'),
  handoffNote: optNote,
  blockedReason: z.string().trim().max(500).nullable().optional(),
  revision: optRevision,
})

const manualBody = z.object({
  taskId: z.string().trim().min(1).max(64),
  startedAt: z.number().int().positive(),
  endedAt: z.number().int().positive(),
  outcome: z.enum(OUTCOMES).nullable().optional(),
  handoffNote: optNote,
  idempotencyKey: optKey,
})

const editBody = z.object({
  taskId: z.string().trim().min(1).max(64).optional(),
  startedAt: optEpoch,
  endedAt: optEpoch,
  outcome: z.enum(OUTCOMES).nullable().optional(),
  handoffNote: optNote,
  revision: optRevision,
})

/** Rebuilds time_daily atomically inside the same db.batch() as any session write. */
function rollupStatements(db: D1Database, now: number): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM time_daily'),
    db.prepare(
      'INSERT INTO time_daily (local_date, project_id, total_seconds, session_count, updated_at)' +
        " SELECT COALESCE(s.local_date, date(s.started_at / 1000, 'unixepoch')), t.project_id," +
        ' SUM(COALESCE(s.duration_seconds, 0)), COUNT(*), ?1' +
        ' FROM task_sessions s JOIN tasks t ON t.id = s.task_id' +
        ' WHERE s.ended_at IS NOT NULL GROUP BY 1, 2',
    ).bind(now),
  ]
}

function outcomeTaskStatements(
  db: D1Database,
  taskId: string,
  outcome: TimerOutcome,
  blockedReason: string | null | undefined,
  now: number,
): D1PreparedStatement[] {
  if (outcome === 'no_change') return []
  if (outcome === 'done') {
    return [
      db
        .prepare(
          "UPDATE tasks SET status = 'done', completed_at = COALESCE(completed_at, ?1), start_time = CASE WHEN planned_for_date IS NOT NULL THEN start_time END, end_time = CASE WHEN planned_for_date IS NOT NULL THEN end_time END, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
        )
        .bind(now, taskId),
    ]
  }
  if (outcome === 'blocked') {
    return [
      db
        .prepare(
          "UPDATE tasks SET status = 'blocked', completed_at = NULL, blocked_reason = COALESCE(?1, blocked_reason), revision = revision + 1, updated_at = ?2 WHERE id = ?3",
        )
        .bind(blockedReason ?? null, now, taskId),
    ]
  }
  return [
    db
      .prepare(
        "UPDATE tasks SET status = 'in_progress', completed_at = NULL, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
      )
      .bind(now, taskId),
  ]
}

/** Next-occurrence statements when a timer outcome completes a recurring task that was not already done. */
async function recurrenceForOutcome(db: D1Database, taskId: string, outcome: string | null | undefined, now: number) {
  if (outcome !== 'done') return []
  const task = await db.prepare('SELECT status, recurrence FROM tasks WHERE id = ?').bind(taskId).first<{ status: string; recurrence: string | null }>()
  if (!task || task.status === 'done' || !task.recurrence) return []
  return recurrenceStatements(db, taskId, task.recurrence, now, 't_' + crypto.randomUUID())
}

async function checkTaskExists(db: D1Database, taskId: string) {
  const row = await db.prepare('SELECT id, status FROM tasks WHERE id = ?').bind(taskId).first<{ id: string; status: string }>()
  if (!row) throw invalid('That task does not exist.')
  return row
}

async function checkOverlap(
  db: D1Database,
  startedAt: number,
  endedAt: number,
  excludeSessionId?: string,
) {
  const whereExclude = excludeSessionId ? ' AND id <> ?3' : ''
  const sql =
    'SELECT id, started_at, ended_at FROM task_sessions' +
    ' WHERE started_at < ?2 AND COALESCE(ended_at, ?2 + 1) > ?1' +
    whereExclude +
    ' LIMIT 1'
  const stmt = excludeSessionId
    ? db.prepare(sql).bind(startedAt, endedAt, excludeSessionId)
    : db.prepare(sql).bind(startedAt, endedAt)
  const hit = await stmt.first<{ id: string }>()
  if (hit) throw new ApiError(409, 'timer_overlap', 'That time range overlaps an existing session.')
}

/**
 * Aborts the whole db.batch() unless `conditionSql` (with `binds`) matches a row.
 * A conditional UPDATE that matches 0 rows does not fail a batch by itself, so
 * this guard turns a lost optimistic-concurrency race into a rolled-back batch.
 */
function guardStatement(db: D1Database, conditionSql: string, binds: unknown[]): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO lease_guard (id, ok) VALUES (1, (SELECT 1 WHERE ' + conditionSql + '))' +
        ' ON CONFLICT (id) DO UPDATE SET ok = excluded.ok',
    )
    .bind(...binds)
}

const isGuardFailure = (error: unknown) => String(error).includes('lease_guard')
const isOverlapFailure = (error: unknown) => String(error).includes('timer_overlap')
const overlapError = () => new ApiError(409, 'timer_overlap', 'That time range overlaps an existing session.')

function weekStartMonday(isoDate: string): string {
  const ms = Date.parse(isoDate + 'T00:00:00Z')
  const dow = new Date(ms).getUTCDay() // 0 = Sun, 1 = Mon
  const offset = dow === 0 ? -6 : 1 - dow
  return addDays(isoDate, offset)
}

async function loadSession(db: D1Database, id: string) {
  const row = await db.prepare(SELECT_SESSION + ' WHERE s.id = ?').bind(id).first<SessionJoinRow>()
  if (!row) throw notFound()
  return sessionDto(row)
}

// ---------------------------------------------------------------------- reads

timerRoutes.get('/native/timer', async (c) => {
  const db = c.env.DB
  const {projectId}=readQuery(c,z.object({projectId:z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).optional()}))
  if(projectId&&!await db.prepare('SELECT id FROM projects WHERE id=?').bind(projectId).first())throw notFound()
  const settings = await readSettings(db)
  const now = Date.now()
  const today = localDate(now, settings.planning_zone)
  const weekStart = weekStartMonday(today)
  const sevenDaysAgo = now - 7 * 86_400_000
  // Session ownership follows its task's current project, the same as time_daily.
  const taskScope=projectId?' AND t.project_id=?':''
  const rollupScope=projectId?' AND project_id=?':''
  const binds=projectId?[projectId]:[]
  const [running,todayRow,weekRow,recentSessions,recentTasks,byProject,byDay,byTask]=await Promise.all([
    db.prepare(SELECT_SESSION+' WHERE s.ended_at IS NULL'+taskScope+' LIMIT 1').bind(...binds).first<SessionJoinRow>(),
    db.prepare('SELECT COALESCE(SUM(total_seconds),0) AS seconds FROM time_daily WHERE local_date=?'+rollupScope).bind(today,...binds).first<{seconds:number}>(),
    db.prepare('SELECT COALESCE(SUM(total_seconds),0) AS seconds FROM time_daily WHERE local_date>=? AND local_date<=?'+rollupScope).bind(weekStart,today,...binds).first<{seconds:number}>(),
    all<SessionJoinRow>(db.prepare(SELECT_SESSION+(projectId?' WHERE t.project_id=?':'')+' ORDER BY s.started_at DESC,s.id LIMIT 30').bind(...binds)),
    all<{task_id:string;task_title:string;task_status:string;project_id:string;project_name:string;last_started_at:number;total_seconds:number}>(
      db.prepare('SELECT s.task_id,t.title AS task_title,t.status AS task_status,t.project_id,p.name AS project_name,'+
        ' MAX(s.started_at) AS last_started_at,COALESCE(SUM(s.duration_seconds),0) AS total_seconds'+
        ' FROM task_sessions s JOIN tasks t ON t.id=s.task_id JOIN projects p ON p.id=t.project_id'+
        " WHERE s.started_at>=? AND "+LIVE_TASKS+" AND t.someday=0 AND "+AVAILABLE_TASKS+taskScope+
        ' GROUP BY s.task_id ORDER BY last_started_at DESC,s.task_id LIMIT 8').bind(sevenDaysAgo,...binds)),
    all<{project_id:string;project_name:string;total_seconds:number;session_count:number}>(
      db.prepare('SELECT d.project_id,p.name AS project_name,SUM(d.total_seconds) AS total_seconds,SUM(d.session_count) AS session_count'+
        ' FROM time_daily d JOIN projects p ON p.id=d.project_id'+(projectId?' WHERE d.project_id=?':'')+
        ' GROUP BY d.project_id ORDER BY total_seconds DESC,d.project_id LIMIT 20').bind(...binds)),
    all<{local_date:string;total_seconds:number;session_count:number}>(
      db.prepare('SELECT local_date,SUM(total_seconds) AS total_seconds,SUM(session_count) AS session_count'+
        ' FROM time_daily WHERE local_date>=?'+rollupScope+' GROUP BY local_date ORDER BY local_date DESC').bind(addDays(today,-13),...binds)),
    // Only the project Time tab needs the bounded all-time task breakdown.
    projectId?all<{task_id:string;task_title:string;total_seconds:number;session_count:number}>(
      db.prepare('SELECT t.id AS task_id,t.title AS task_title,SUM(s.duration_seconds) AS total_seconds,COUNT(*) AS session_count'+
        ' FROM task_sessions s JOIN tasks t ON t.id=s.task_id WHERE s.ended_at IS NOT NULL AND t.project_id=?'+
        ' GROUP BY t.id ORDER BY total_seconds DESC,t.id LIMIT 50').bind(projectId)):Promise.resolve([]),
  ])

  return c.json({
    projectId:projectId??null,
    byTask:byTask.map(r=>({taskId:r.task_id,taskTitle:r.task_title,totalSeconds:Number(r.total_seconds),sessionCount:Number(r.session_count)})),
    running: running ? sessionDto(running) : null,
    today,
    weekStart,
    todaySeconds: Number(todayRow?.seconds ?? 0),
    weekSeconds: Number(weekRow?.seconds ?? 0),
    recentTasks: recentTasks.map((r) => ({
      taskId: r.task_id,
      taskTitle: r.task_title,
      taskStatus: r.task_status,
      projectId: r.project_id,
      projectName: r.project_name,
      lastStartedAt: r.last_started_at,
      totalSeconds: Number(r.total_seconds),
    })),
    recentSessions: recentSessions.map(sessionDto),
    byProject: byProject.map((r) => ({
      projectId: r.project_id,
      projectName: r.project_name,
      totalSeconds: Number(r.total_seconds),
      sessionCount: Number(r.session_count),
    })),
    byDay: byDay.map((r) => ({
      localDate: r.local_date,
      totalSeconds: Number(r.total_seconds),
      sessionCount: Number(r.session_count),
    })),
  })
})

timerRoutes.get('/native/timer/summary', async (c) => {
  const db = c.env.DB
  const settings = await readSettings(db)
  const today = localDate(Date.now(), settings.planning_zone)
  const from = c.req.query('from') ?? addDays(today, -29)
  const to = c.req.query('to') ?? today
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw invalid('Provide valid YYYY-MM-DD dates with from <= to.')
  }
  const [byDay, byProject, allTime] = await Promise.all([
    all<{ local_date: string; total_seconds: number; session_count: number }>(
      db
        .prepare(
          'SELECT local_date, SUM(total_seconds) AS total_seconds, SUM(session_count) AS session_count' +
            ' FROM time_daily WHERE local_date >= ? AND local_date <= ? GROUP BY local_date ORDER BY local_date DESC',
        )
        .bind(from, to),
    ),
    all<{ project_id: string; project_name: string; total_seconds: number; session_count: number }>(
      db
        .prepare(
          'SELECT d.project_id, p.name AS project_name, SUM(d.total_seconds) AS total_seconds, SUM(d.session_count) AS session_count' +
            ' FROM time_daily d JOIN projects p ON p.id = d.project_id' +
            ' WHERE d.local_date >= ? AND d.local_date <= ? GROUP BY d.project_id ORDER BY total_seconds DESC',
        )
        .bind(from, to),
    ),
    db
      .prepare('SELECT COALESCE(SUM(total_seconds), 0) AS total_seconds, COALESCE(SUM(session_count), 0) AS session_count FROM time_daily')
      .first<{ total_seconds: number; session_count: number }>(),
  ])
  return c.json({
    from,
    to,
    rangeSeconds: byDay.reduce((sum, r) => sum + Number(r.total_seconds), 0),
    allTimeSeconds: Number(allTime?.total_seconds ?? 0),
    allTimeSessions: Number(allTime?.session_count ?? 0),
    byDay: byDay.map((r) => ({
      localDate: r.local_date,
      totalSeconds: Number(r.total_seconds),
      sessionCount: Number(r.session_count),
    })),
    byProject: byProject.map((r) => ({
      projectId: r.project_id,
      projectName: r.project_name,
      totalSeconds: Number(r.total_seconds),
      sessionCount: Number(r.session_count),
    })),
  })
})

// --------------------------------------------------------------------- writes

timerRoutes.post('/native/timer/start', async (c) => {
  const input = await readBody(c, startBody)
  const db = c.env.DB
  if (input.idempotencyKey) {
    const existing = await db
      .prepare(SELECT_SESSION + ' WHERE s.idempotency_key = ?')
      .bind(input.idempotencyKey)
      .first<SessionJoinRow>()
    if (existing) return c.json({ session: sessionDto(existing), switchedFrom: null }, 200)
  }

  const task = await db.prepare('SELECT t.id,t.status FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=? AND t.someday=0 AND '+AVAILABLE_TASKS+' AND '+LIVE_TASKS).bind(input.taskId).first<{id:string;status:string}>()
  if(!task)throw invalid('That task is unavailable or archived.')
  const settings = await readSettings(db)
  const now = Date.now()
  const startedAt = input.startedAt ?? now
  if (startedAt > now + 60_000) throw invalid('Start time cannot be in the future.')

  const running = await db
    .prepare(SELECT_SESSION + ' WHERE s.ended_at IS NULL LIMIT 1')
    .first<SessionJoinRow>()

  if (running && !input.switchIfRunning) {
    throw new ApiError(409, 'timer_already_running', 'A timer is already running. Stop or switch it first.')
  }

  if (running && startedAt < running.started_at) {
    throw invalid('Cannot switch to a start time earlier than the running timer.')
  }

  // Check overlap against closed sessions (excluding the running one we are about to stop).
  await checkOverlap(db, startedAt, Math.max(now, startedAt + 1), running?.id)

  const newSessionId = newId()
  const day = localDate(startedAt, settings.planning_zone)
  const statements: D1PreparedStatement[] = [guardStatement(db,'EXISTS (SELECT 1 FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=? AND t.someday=0 AND '+AVAILABLE_TASKS+' AND '+LIVE_TASKS+')',[input.taskId])]

  if (running) {
    const stopAt = Math.max(running.started_at, startedAt)
    const duration = Math.max(0, Math.round((stopAt - running.started_at) / 1000))
    const outcome = input.outcome ?? 'no_change'
    statements.push(
      db
        .prepare(
          'UPDATE task_sessions SET ended_at = ?1, duration_seconds = ?2, outcome = ?3, handoff_note = ?4,' +
            ' revision = revision + 1, updated_at = ?5 WHERE id = ?6 AND ended_at IS NULL AND revision = ?7 RETURNING id',
        )
        .bind(stopAt, duration, outcome, input.handoffNote ?? null, now, running.id, running.revision),
    )
    // If the running session changed since it was read, abort before the outcome or the new session is written.
    statements.push(
      guardStatement(db, 'EXISTS (SELECT 1 FROM task_sessions WHERE id = ? AND ended_at = ? AND revision = ?)', [
        running.id,
        stopAt,
        running.revision + 1,
      ]),
    )
    statements.push(...outcomeTaskStatements(db, running.task_id, outcome, input.blockedReason, now))
    statements.push(...(await recurrenceForOutcome(db, running.task_id, outcome, now)))
  } else {
    // Starting without switching must not race another start that committed after the pre-read.
    statements.push(guardStatement(db, 'NOT EXISTS (SELECT 1 FROM task_sessions WHERE ended_at IS NULL AND id <> ?)', [newSessionId]))
  }

  statements.push(
    db
      .prepare(
        'INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, actor_kind, local_date, idempotency_key, revision, created_at, updated_at)' +
          " VALUES (?1, ?2, ?3, NULL, NULL, 'owner', ?4, ?5, 1, ?6, ?6)",
      )
      .bind(newSessionId, input.taskId, startedAt, day, input.idempotencyKey ?? null, now),
  )

  // The predicate, not the pre-read, decides: a task completed meanwhile is not moved back to in progress.
  statements.push(
    db
      .prepare("UPDATE tasks SET status = 'in_progress', revision = revision + 1, updated_at = ?1 WHERE id = ?2 AND status = 'todo'")
      .bind(now, input.taskId),
  )
  void task

  statements.push(...rollupStatements(db, now), bumpRevision(db))

  try {
    const results = await db.batch<{ id?: string }>(statements)
    void results
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (isOverlapFailure(error)) throw overlapError()
    if (isGuardFailure(error)) {
      const live=await db.prepare('SELECT t.id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=? AND '+LIVE_TASKS).bind(input.taskId).first()
      if(!live)throw conflict()
      if (running) throw conflict()
      throw new ApiError(409, 'timer_already_running', 'A timer is already running. Stop or switch it first.')
    }
    if (String(error).includes('UNIQUE constraint failed')) {
      if (input.idempotencyKey) {
        const existing = await db
          .prepare(SELECT_SESSION + ' WHERE s.idempotency_key = ?')
          .bind(input.idempotencyKey)
          .first<SessionJoinRow>()
        if (existing) return c.json({ session: sessionDto(existing), switchedFrom: null }, 200)
      }
      throw new ApiError(409, 'timer_already_running', 'Another timer was started at the same time.')
    }
    throw error
  }

  return c.json(
    {
      session: await loadSession(db, newSessionId),
      switchedFrom: running ? running.id : null,
    },
    201,
  )
})

timerRoutes.post('/native/timer/stop', async (c) => {
  const input = await readBody(c, stopBody)
  const db = c.env.DB
  const current = input.sessionId
    ? await db.prepare(SELECT_SESSION + ' WHERE s.id = ?').bind(input.sessionId).first<SessionJoinRow>()
    : await db.prepare(SELECT_SESSION + ' WHERE s.ended_at IS NULL LIMIT 1').first<SessionJoinRow>()
  if (!current) throw notFound()
  if (current.ended_at !== null) throw new ApiError(409, 'timer_already_stopped', 'That timer is already stopped.')

  const now = Date.now()
  const endedAt = input.endedAt ?? now
  if (endedAt < current.started_at) throw invalid('Stop time cannot be before start time.')
  if (endedAt > now + 60_000) throw invalid('Stop time cannot be in the future.')
  await checkOverlap(db, current.started_at, endedAt, current.id)

  const duration = Math.max(0, Math.round((endedAt - current.started_at) / 1000))
  const expectedRev = input.revision ?? current.revision

  const [stopped] = await db.batch<{ id: string }>([
    db
      .prepare(
        'UPDATE task_sessions SET ended_at = ?1, duration_seconds = ?2, outcome = ?3, handoff_note = ?4,' +
          ' revision = revision + 1, updated_at = ?5 WHERE id = ?6 AND ended_at IS NULL AND revision = ?7 RETURNING id',
      )
      .bind(endedAt, duration, input.outcome, input.handoffNote ?? null, now, current.id, expectedRev),
    // A rejected stop must not still apply the outcome to the task.
    guardStatement(db, 'EXISTS (SELECT 1 FROM task_sessions WHERE id = ? AND ended_at = ? AND revision = ?)', [
      current.id,
      endedAt,
      expectedRev + 1,
    ]),
    ...outcomeTaskStatements(db, current.task_id, input.outcome, input.blockedReason, now),
    ...(await recurrenceForOutcome(db, current.task_id, input.outcome, now)),
    ...rollupStatements(db, now),
    bumpRevision(db),
  ]).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    if (isOverlapFailure(error)) throw overlapError()
    throw error
  })
  if (!stopped?.results[0]) throw conflict()
  return c.json({ session: await loadSession(db, current.id) })
})

timerRoutes.post('/native/timer/sessions', async (c) => {
  const input = await readBody(c, manualBody)
  const db = c.env.DB
  if (input.idempotencyKey) {
    const existing = await db
      .prepare(SELECT_SESSION + ' WHERE s.idempotency_key = ?')
      .bind(input.idempotencyKey)
      .first<SessionJoinRow>()
    if (existing) return c.json(sessionDto(existing), 200)
  }

  await checkTaskExists(db, input.taskId)
  const settings = await readSettings(db)
  const now = Date.now()
  if (input.endedAt <= input.startedAt) throw invalid('End time must be after start time.')
  if (input.endedAt > now + 60_000) throw invalid('End time cannot be in the future.')
  await checkOverlap(db, input.startedAt, input.endedAt)

  const id = newId()
  const duration = Math.max(0, Math.round((input.endedAt - input.startedAt) / 1000))
  const day = localDate(input.startedAt, settings.planning_zone)

  try {
    await db.batch([
      db
        .prepare(
          'INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, outcome, handoff_note, actor_kind, local_date, idempotency_key, revision, created_at, updated_at)' +
            " VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'owner', ?8, ?9, 1, ?10, ?10)",
        )
        .bind(
          id,
          input.taskId,
          input.startedAt,
          input.endedAt,
          duration,
          input.outcome ?? null,
          input.handoffNote ?? null,
          day,
          input.idempotencyKey ?? null,
          now,
        ),
      ...rollupStatements(db, now),
      bumpRevision(db),
    ])
  } catch (error) {
    if (input.idempotencyKey && String(error).includes('UNIQUE constraint failed')) {
      const existing = await db
        .prepare(SELECT_SESSION + ' WHERE s.idempotency_key = ?')
        .bind(input.idempotencyKey)
        .first<SessionJoinRow>()
      if (existing) return c.json(sessionDto(existing), 200)
    }
    if (isOverlapFailure(error)) throw overlapError()
    throw error
  }

  return c.json(await loadSession(db, id), 201)
})

timerRoutes.patch('/native/timer/sessions/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, editBody)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM task_sessions WHERE id = ?').bind(id).first<{
    id: string
    task_id: string
    started_at: number
    ended_at: number | null
    outcome: string | null
    handoff_note: string | null
    revision: number
  }>()
  if (!current) throw notFound()
  if (input.taskId) await checkTaskExists(db, input.taskId)

  const settings = await readSettings(db)
  const now = Date.now()
  const startedAt = input.startedAt ?? current.started_at
  const endedAt = input.endedAt !== undefined ? input.endedAt : current.ended_at
  if (startedAt > now + 60_000) throw invalid('Start time cannot be in the future.')
  if (endedAt !== null) {
    if (endedAt <= startedAt) throw invalid('End time must be after start time.')
    if (endedAt > now + 60_000) throw invalid('End time cannot be in the future.')
  }
  await checkOverlap(db, startedAt, endedAt ?? Math.max(now, startedAt + 1), id)

  const duration = endedAt === null ? null : Math.max(0, Math.round((endedAt - startedAt) / 1000))
  const day = localDate(startedAt, settings.planning_zone)
  const expectedRev = input.revision ?? current.revision

  const [updated] = await db.batch<{ id: string }>([
    db
      .prepare(
        'UPDATE task_sessions SET task_id = ?1, started_at = ?2, ended_at = ?3, duration_seconds = ?4,' +
          ' outcome = CASE WHEN ?5 = 1 THEN ?6 ELSE outcome END,' +
          ' handoff_note = CASE WHEN ?7 = 1 THEN ?8 ELSE handoff_note END,' +
          ' local_date = ?9, revision = revision + 1, updated_at = ?10' +
          ' WHERE id = ?11 AND revision = ?12 RETURNING id',
      )
      .bind(
        input.taskId ?? current.task_id,
        startedAt,
        endedAt,
        duration,
        input.outcome !== undefined ? 1 : 0,
        input.outcome ?? null,
        input.handoffNote !== undefined ? 1 : 0,
        input.handoffNote ?? null,
        day,
        now,
        id,
        expectedRev,
      ),
    guardStatement(db, 'EXISTS (SELECT 1 FROM task_sessions WHERE id = ? AND revision = ?)', [id, expectedRev + 1]),
    ...rollupStatements(db, now),
    bumpRevision(db),
  ]).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    if (isOverlapFailure(error)) throw overlapError()
    throw error
  })
  if (!updated?.results[0]) throw conflict()
  return c.json(await loadSession(db, id))
})

timerRoutes.delete('/native/timer/sessions/:id', async (c) => {
  const id = readId(c)
  const db = c.env.DB
  const revisionRaw = c.req.query('revision')
  const revision = revisionRaw === undefined ? NaN : Number(revisionRaw)
  if (!Number.isInteger(revision) || revision < 1) throw invalid('Pass the session revision you saw as ?revision=.')
  const existing = await db.prepare('SELECT id, revision FROM task_sessions WHERE id = ?').bind(id).first<{ id: string; revision: number }>()
  if (!existing) throw notFound()
  if (existing.revision !== revision) throw conflict()
  const now = Date.now()
  const [deleted] = await db.batch<{ id: string }>([
    db.prepare('DELETE FROM task_sessions WHERE id = ? AND revision = ? RETURNING id').bind(id, revision),
    guardStatement(db, 'NOT EXISTS (SELECT 1 FROM task_sessions WHERE id = ?)', [id]),
    ...rollupStatements(db, now),
    bumpRevision(db),
  ]).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!deleted?.results[0]) throw conflict()
  return c.json({ deleted: id })
})
