import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { nativeRoutes } from '../src/worker/routes/native.ts'
import { timerRoutes } from '../src/worker/routes/timer.ts'
import { ApiError } from '../src/worker/errors.ts'

function d1(db: DatabaseSync) {
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values.map((v) => (v === undefined ? null : v))),
    first: async (column?: string) => {
      const row = db.prepare(sql).get(...(params as never[])) ?? null
      return column && row ? (row as Record<string, unknown>)[column] : row
    },
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])), success: true, meta: {} }),
    run: async () => {
      const result = db.prepare(sql).run(...(params as never[]))
      return { results: [], success: true, meta: { changes: Number(result.changes) } }
    },
    __sql: sql,
    __params: params,
  })
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: { __sql: string; __params: unknown[] }[]) => {
      db.exec('BEGIN')
      try {
        const out = statements.map((s) => ({ results: db.prepare(s.__sql).all(...(s.__params as never[])), success: true, meta: {} }))
        db.exec('COMMIT')
        return out
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  db.exec("UPDATE settings SET planning_zone = 'Etc/GMT-1'")
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
  app.route('/api', nativeRoutes)
  app.route('/api', timerRoutes)
  const env = { DB: d1(db) }
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request('http://qamra.test' + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(JSON.stringify(body).length) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env)
    return { status: response.status, body: (await response.json()) as any }
  }
  return { db, call }
}

test('timer: start, idempotency, conflict, switch, stop with outcome + atomic time_daily', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/projects', { name: 'TimerProj' })
  const t1 = await call('POST', '/api/native/tasks', { title: 'Task 1', projectId: p.body.id })
  const t2 = await call('POST', '/api/native/tasks', { title: 'Task 2', projectId: p.body.id })

  const base = Date.now() - 3600_000
  const s1 = await call('POST', '/api/native/timer/start', {
    taskId: t1.body.id,
    startedAt: base,
    idempotencyKey: 'k-start-1',
  })
  assert.equal(s1.status, 201)
  assert.equal(s1.body.session.taskId, t1.body.id)
  assert.equal(s1.body.session.endedAt, null)

  // Double-tap with same idempotencyKey returns existing session without creating a second one.
  const dup = await call('POST', '/api/native/timer/start', {
    taskId: t1.body.id,
    startedAt: base,
    idempotencyKey: 'k-start-1',
  })
  assert.equal(dup.status, 200)
  assert.equal(dup.body.session.id, s1.body.session.id)

  // Starting another task without switchIfRunning returns 409.
  const conflictRes = await call('POST', '/api/native/timer/start', { taskId: t2.body.id })
  assert.equal(conflictRes.status, 409)

  // Switching stops t1 (marking it done) and starts t2 in one atomic batch.
  const switched = await call('POST', '/api/native/timer/start', {
    taskId: t2.body.id,
    startedAt: base + 1200_000,
    switchIfRunning: true,
    outcome: 'done',
    handoffNote: 'Finished part 1',
  })
  assert.equal(switched.status, 201)
  assert.equal(switched.body.switchedFrom, s1.body.session.id)
  assert.equal((await call('GET', '/api/native/tasks/' + t1.body.id)).body.status, 'done')

  // Stopping t2 with blocked updates task status and rolls up time_daily.
  const stopped = await call('POST', '/api/native/timer/stop', {
    sessionId: switched.body.session.id,
    endedAt: base + 1800_000,
    outcome: 'blocked',
    blockedReason: 'Waiting on review',
    handoffNote: 'Paused before deploy',
    revision: switched.body.session.revision,
  })
  assert.equal(stopped.status, 200)
  assert.equal(stopped.body.session.durationSeconds, 600)
  const t2After = await call('GET', '/api/native/tasks/' + t2.body.id)
  assert.equal(t2After.body.status, 'blocked')
  assert.equal(t2After.body.blockedReason, 'Waiting on review')

  // Total tracked time in time_daily is 1200 + 600 = 1800s.
  const daily = db.prepare('SELECT COALESCE(SUM(total_seconds), 0) AS s FROM time_daily WHERE project_id = ?').get(p.body.id) as { s: number }
  assert.equal(Number(daily.s), 1800)

  // History preserves all sessions; Continue contains only eligible open tasks.
  const overview = await call('GET', '/api/native/timer')
  assert.equal(overview.status, 200)
  assert.equal(overview.body.running, null)
  assert.equal(overview.body.recentTasks.length,0)
  assert.ok(overview.body.recentSessions.length >= 2)
})

test('timer: manual sessions reject overlaps, support edit/delete and optimistic concurrency', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/projects', { name: 'ManualProj' })
  const t = await call('POST', '/api/native/tasks', { title: 'Deep work', projectId: p.body.id })

  const start = Date.now() - 7200_000
  const m1 = await call('POST', '/api/native/timer/sessions', {
    taskId: t.body.id,
    startedAt: start,
    endedAt: start + 1800_000,
    handoffNote: 'Session A',
    idempotencyKey: 'manual-1',
  })
  assert.equal(m1.status, 201)
  assert.equal(m1.body.durationSeconds, 1800)

  // Idempotent replay
  const m1Dup = await call('POST', '/api/native/timer/sessions', {
    taskId: t.body.id,
    startedAt: start,
    endedAt: start + 1800_000,
    idempotencyKey: 'manual-1',
  })
  assert.equal(m1Dup.status, 200)
  assert.equal(m1Dup.body.id, m1.body.id)

  // Overlapping session rejected with 409
  const overlap = await call('POST', '/api/native/timer/sessions', {
    taskId: t.body.id,
    startedAt: start + 900_000,
    endedAt: start + 2400_000,
  })
  assert.equal(overlap.status, 409)

  // Edit duration and check stale revision conflict
  const edited = await call('PATCH', '/api/native/timer/sessions/' + m1.body.id, {
    endedAt: start + 2400_000,
    revision: m1.body.revision,
  })
  assert.equal(edited.status, 200)
  assert.equal(edited.body.durationSeconds, 2400)

  const stale = await call('PATCH', '/api/native/timer/sessions/' + m1.body.id, {
    handoffNote: 'stale',
    revision: m1.body.revision,
  })
  assert.equal(stale.status, 409)

  // Delete clears time_daily
  const before = db.prepare('SELECT revision FROM task_sessions WHERE id = ?').get(m1.body.id) as { revision: number }
  const staleDel = await call('DELETE', '/api/native/timer/sessions/' + m1.body.id + '?revision=' + (before.revision + 5))
  assert.equal(staleDel.status, 409)
  const del = await call('DELETE', '/api/native/timer/sessions/' + m1.body.id + '?revision=' + before.revision)
  assert.equal(del.status, 200)
  const daily = db.prepare('SELECT COALESCE(SUM(total_seconds), 0) AS s FROM time_daily WHERE project_id = ?').get(p.body.id) as { s: number }
  assert.equal(Number(daily.s), 0)
})

test('timer: a rejected stop or switch leaves the task outcome untouched, and delete needs the revision', async () => {
  const { db, call } = setup()
  const project = await call('POST', '/api/native/projects', { name: 'Guard' })
  const task = await call('POST', '/api/native/tasks', { title: 'Guarded', projectId: project.body.id })
  const started = await call('POST', '/api/native/timer/start', { taskId: task.body.id })
  assert.equal(started.status, 201, JSON.stringify(started.body))
  const session = started.body.session ?? started.body
  const stale = await call('POST', '/api/native/timer/stop', { sessionId: session.id, outcome: 'done', revision: session.revision + 7 })
  assert.equal(stale.status, 409)
  assert.equal((db.prepare('SELECT status FROM tasks WHERE id = ?').get(task.body.id) as { status: string }).status, 'in_progress')
  assert.equal((db.prepare('SELECT ended_at FROM task_sessions WHERE id = ?').get(session.id) as { ended_at: number | null }).ended_at, null)
  const stopped = await call('POST', '/api/native/timer/stop', { sessionId: session.id, outcome: 'in_progress', revision: session.revision })
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body))
  const noRevision = await call('DELETE', '/api/native/timer/sessions/' + session.id)
  assert.equal(noRevision.status, 400)
})

test('archived task or project cannot be restarted; recents exclude archives',async()=>{
  const {db,call}=setup()
  const p=(await call('POST','/api/native/projects',{name:'Archive timer fixture'})).body
  const task=(await call('POST','/api/native/tasks',{title:'Old session',projectId:p.id})).body
  const session=(await call('POST','/api/native/timer/start',{taskId:task.id,startedAt:Date.now()-10000})).body.session
  assert.equal((await call('POST','/api/native/timer/stop',{sessionId:session.id,outcome:'no_change'})).status,200)
  assert.ok((await call('GET','/api/native/timer')).body.recentTasks.some((r:any)=>r.taskId===task.id))
  db.prepare('UPDATE tasks SET archived_at=? WHERE id=?').run(Date.now(),task.id)
  assert.equal((await call('POST','/api/native/timer/start',{taskId:task.id})).status,400)
  assert.ok(!(await call('GET','/api/native/timer')).body.recentTasks.some((r:any)=>r.taskId===task.id))
  db.prepare('UPDATE tasks SET archived_at=NULL WHERE id=?').run(task.id)
  await call('POST','/api/native/projects/'+p.id+'/archive')
  assert.equal((await call('POST','/api/native/timer/start',{taskId:task.id})).status,400)
  assert.ok(!(await call('GET','/api/native/timer')).body.recentTasks.some((r:any)=>r.taskId===task.id))
})

test('timer overview scopes totals, running, sessions, recents and by-task history to the selected project',async()=>{
  const {call}=setup()
  const p=(await call('POST','/api/native/projects',{name:'Timer project A'})).body
  const other=(await call('POST','/api/native/projects',{name:'Timer project B'})).body
  const a=(await call('POST','/api/native/tasks',{title:'Project A open task',projectId:p.id})).body
  const done=(await call('POST','/api/native/tasks',{title:'Project A finished task',projectId:p.id})).body
  const b=(await call('POST','/api/native/tasks',{title:'Project B open task',projectId:other.id})).body
  const base=Date.now()-3000_000
  for(const [taskId,start,seconds] of [[a.id,base,300],[done.id,base+600_000,600],[b.id,base+1500_000,900]] as const){
    assert.equal((await call('POST','/api/native/timer/sessions',{taskId,startedAt:start,endedAt:start+seconds*1000})).status,201)
  }
  await call('PATCH','/api/native/tasks/'+done.id,{status:'done'})
  assert.equal((await call('POST','/api/native/timer/start',{taskId:b.id})).status,201)
  const global=(await call('GET','/api/native/timer')).body
  const scoped=(await call('GET','/api/native/timer?projectId='+p.id)).body
  assert.equal(scoped.projectId,p.id)
  assert.equal(scoped.running,null);assert.equal(global.running.taskId,b.id)
  assert.equal(scoped.todaySeconds,scoped.byDay.filter((r:any)=>r.localDate===scoped.today).reduce((n:number,r:any)=>n+r.totalSeconds,0))
  assert.equal(scoped.weekSeconds,scoped.byDay.filter((r:any)=>r.localDate>=scoped.weekStart&&r.localDate<=scoped.today).reduce((n:number,r:any)=>n+r.totalSeconds,0))
  assert.deepEqual(scoped.recentTasks.map((r:any)=>r.taskId),[a.id])
  assert.equal(scoped.recentSessions.length,2)
  assert.ok(scoped.recentSessions.every((r:any)=>r.projectId===p.id))
  assert.equal(scoped.byProject.length,1)
  assert.equal(scoped.byProject[0].totalSeconds,900)
  assert.equal(scoped.byDay.reduce((sum:number,r:any)=>sum+r.totalSeconds,0),900)
  assert.deepEqual(scoped.byTask.map((r:any)=>[r.taskId,r.totalSeconds]),[[done.id,600],[a.id,300]])
  assert.equal((await call('GET','/api/native/timer?projectId=unknown')).status,404)
  assert.equal((await call('GET','/api/native/timer?projectId=%25')).status,400)
})

test('blocked, Someday and closed tasks cannot start a timer; existing running timer can still stop',async()=>{
  const {call}=setup()
  for(const fields of [{status:'blocked'},{status:'done'},{status:'canceled'},{someday:true}]){
    const task=(await call('POST','/api/native/tasks',{title:'Unavailable start',...fields})).body
    assert.equal((await call('POST','/api/native/timer/start',{taskId:task.id})).status,400)
  }
  const t=(await call('POST','/api/native/tasks',{title:'Becomes blocked'})).body
  const started=await call('POST','/api/native/timer/start',{taskId:t.id,startedAt:Date.now()-1000})
  assert.equal(started.status,201)
  await call('PATCH','/api/native/tasks/'+t.id,{status:'blocked',blockedReason:'Waiting'})
  assert.equal((await call('POST','/api/native/timer/stop',{sessionId:started.body.session.id,outcome:'no_change'})).status,200)
  assert.ok(!(await call('GET','/api/native/timer')).body.recentTasks.some((r:{taskId:string})=>r.taskId===t.id))
})
