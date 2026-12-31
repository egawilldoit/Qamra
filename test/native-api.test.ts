import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { searchRoutes } from '../src/worker/routes/search.ts'
import { nativeRoutes } from '../src/worker/routes/native.ts'
import { ApiError } from '../src/worker/errors.ts'

/** Minimal D1Database over node:sqlite, enough for the native routes. */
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
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
  app.route('/api', nativeRoutes)
  app.route('/api', searchRoutes)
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

test('areas: create, update, archive', async () => {
  const { call } = setup()
  const created = await call('POST', '/api/native/areas', { name: 'Work', color: 'slate' })
  assert.equal(created.status, 201)
  const id = created.body.id
  const updated = await call('PATCH', '/api/native/areas/' + id, { name: 'Deep work', color: null })
  assert.equal(updated.body.name, 'Deep work')
  assert.equal(updated.body.color, null)
  const archived = await call('POST', '/api/native/areas/' + id + '/archive')
  assert.ok(archived.body.archivedAt)
  const list = await call('GET', '/api/native/areas')
  assert.equal(list.body.data.length, 1)
})

test('projects: inbox exists, create, detail with links, archive rules', async () => {
  const { db, call } = setup()
  const list = await call('GET', '/api/native/projects')
  assert.equal(list.body.data[0].id, 'p_inbox')
  assert.equal(list.body.data[0].isInbox, true)

  const created = await call('POST', '/api/native/projects', { name: 'Qamra', status: 'planned' })
  assert.equal(created.status, 201)
  const id = created.body.id
  db.exec("INSERT INTO project_links (id, connection_id, identity_type, native_id, label, project_id) VALUES ('l1', 'hermes', 'hermes_bot', 'bot-1', 'Builder', '" + id + "')")
  const detail = await call('GET', '/api/native/projects/' + id)
  assert.equal(detail.body.project.status, 'planned')
  assert.equal(detail.body.project.links[0].label, 'Builder')

  const patched = await call('PATCH', '/api/native/projects/' + id, { status: 'active', description: 'Dashboard' })
  assert.equal(patched.body.status, 'active')
  assert.equal(patched.body.description, 'Dashboard')
  const stale = await call('PATCH', '/api/native/projects/' + id, { name: 'x', revision: 1 })
  assert.equal(stale.status, 409)

  assert.equal((await call('POST', '/api/native/projects/p_inbox/archive')).status, 400)
  const archived = await call('POST', '/api/native/projects/' + id + '/archive')
  assert.equal(archived.body.status, 'archived')
  const visible = await call('GET', '/api/native/projects')
  assert.ok(!visible.body.data.some((p: { id: string }) => p.id === id))
})

test('tasks: loose tasks go to Inbox, filters, update, revision conflict, cancel', async () => {
  const { call } = setup()
  const loose = await call('POST', '/api/native/tasks', { title: 'Loose task', plannedForDate: '2026-12-28' })
  assert.equal(loose.status, 201)
  assert.equal(loose.body.projectId, 'p_inbox')

  const project = await call('POST', '/api/native/projects', { name: 'Work' })
  const task = await call('POST', '/api/native/tasks', { title: 'Pinned', projectId: project.body.id, focusPin: true, priority: 'high' })
  assert.equal(task.body.focusPin, true)

  const byProject = await call('GET', '/api/native/tasks?projectId=' + project.body.id)
  assert.deepEqual(byProject.body.data.map((t: { title: string }) => t.title), ['Pinned'])
  const pinned = await call('GET', '/api/native/tasks?focusPin=1')
  assert.equal(pinned.body.data.length, 1)
  const planned = await call('GET', '/api/native/tasks?plannedForDate=2026-12-28')
  assert.equal(planned.body.data[0].title, 'Loose task')

  const done = await call('PATCH', '/api/native/tasks/' + task.body.id, { status: 'done', revision: task.body.revision })
  assert.equal(done.body.status, 'done')
  assert.ok(done.body.completedAt)
  const conflict = await call('PATCH', '/api/native/tasks/' + task.body.id, { title: 'Again', revision: task.body.revision })
  assert.equal(conflict.status, 409)
  assert.equal((await call('PATCH', '/api/native/tasks/' + task.body.id, { status: 'nope' })).status, 400)
  assert.equal((await call('POST', '/api/native/tasks', { title: 'x', projectId: 'missing' })).status, 400)

  const canceled = await call('DELETE', '/api/native/tasks/' + loose.body.id)
  assert.equal(canceled.body.status, 'canceled')
  const open = await call('GET', '/api/native/tasks?status=canceled')
  assert.equal(open.body.data.length, 1)
})

test('subtasks: create, toggle, delete', async () => {
  const { call } = setup()
  const task = await call('POST', '/api/native/tasks', { title: 'Parent' })
  const added = await call('POST', '/api/native/tasks/' + task.body.id + '/subtasks', { title: 'Step one' })
  assert.equal(added.status, 201)
  const sub = added.body.subtasks[0]
  const toggled = await call('PATCH', '/api/native/subtasks/' + sub.id, { completed: true })
  assert.equal(toggled.body.subtasks[0].completed, true)
  const removed = await call('DELETE', '/api/native/subtasks/' + sub.id)
  assert.equal(removed.body.subtasks.length, 0)
})

test('today feed: planned, pinned and in progress tasks; sync switch', async () => {
  const { db, call } = setup()
  db.exec("UPDATE settings SET planning_zone = 'Africa/Casablanca'")
  await call('POST', '/api/native/tasks', { title: 'Past plan', plannedForDate: '2020-01-01' })
  await call('POST', '/api/native/tasks', { title: 'Future plan', plannedForDate: '2999-01-01' })
  await call('POST', '/api/native/tasks', { title: 'Pinned', focusPin: true })
  await call('POST', '/api/native/tasks', { title: 'Doing', status: 'in_progress' })
  await call('POST', '/api/native/tasks', { title: 'Someday' })
  const donePast = await call('POST', '/api/native/tasks', { title: 'Done earlier', plannedForDate: '2020-01-01' })
  await call('PATCH', '/api/native/tasks/' + donePast.body.id, { status: 'done' })

  const today = await call('GET', '/api/native/today')
  assert.deepEqual(today.body.tasks.map((t: { title: string }) => t.title).sort(), ['Doing', 'Done earlier', 'Past plan', 'Pinned'])
  assert.equal(today.body.egaSyncEnabled, true)

  const off = await call('PUT', '/api/native/sync', { egaSyncEnabled: false })
  assert.equal(off.body.egaSyncEnabled, false)
  assert.equal((await call('GET', '/api/native/sync')).body.egaSyncEnabled, false)
  assert.equal((await call('GET', '/api/native/today')).body.egaSyncEnabled, false)
})

test('moving a task to another project moves its tracked time', async () => {
  const { db, call } = setup()
  const a = await call('POST', '/api/native/projects', { name: 'A' })
  const b = await call('POST', '/api/native/projects', { name: 'B' })
  const task = await call('POST', '/api/native/tasks', { title: 'Timed', projectId: a.body.id })
  db.exec("INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, created_at, updated_at) VALUES ('s1', '" + task.body.id + "', 1798000000000, 1798000600000, 600, 0, 0)")
  db.exec("INSERT INTO time_daily (local_date, project_id, total_seconds, session_count, updated_at) VALUES ('2026-12-23', '" + a.body.id + "', 600, 1, 0)")
  await call('PATCH', '/api/native/tasks/' + task.body.id, { projectId: b.body.id })
  const detail = await call('GET', '/api/native/projects/' + b.body.id)
  assert.equal(detail.body.project.trackedSeconds, 600)
  assert.equal((await call('GET', '/api/native/projects/' + a.body.id)).body.project.trackedSeconds, 0)
})

test('project and task PATCH conflict when revision is omitted and another write won', async () => {
  const { db, call } = setup()
  const project = await call('POST', '/api/native/projects', { name: 'Race' })
  const task = await call('POST', '/api/native/tasks', { title: 'Race task', projectId: project.body.id })

  const projectRevision = (await call('GET', '/api/native/projects/' + project.body.id)).body.project.revision
  db.exec("UPDATE projects SET revision = revision + 1, description = 'other writer' WHERE id = '" + project.body.id + "'")
  const staleProject = await call('PATCH', '/api/native/projects/' + project.body.id, { description: 'mine', revision: projectRevision })
  assert.equal(staleProject.status, 409)

  // Omitted revision must still be guarded by the revision read at the start of the request.
  const before = db.prepare('SELECT revision FROM tasks WHERE id = ?').get(task.body.id).revision
  const original = db.prepare.bind(db)
  let bumped = false
  db.prepare = (sql: string) => {
    const stmt = original(sql)
    if (!bumped && sql.startsWith('SELECT * FROM tasks WHERE id')) {
      const get = stmt.get.bind(stmt)
      stmt.get = (...args: unknown[]) => {
        const row = get(...args)
        bumped = true
        db.exec("UPDATE tasks SET revision = revision + 1, title = 'other writer' WHERE id = '" + task.body.id + "'")
        return row
      }
    }
    return stmt
  }
  const raced = await call('PATCH', '/api/native/tasks/' + task.body.id, { title: 'mine' })
  db.prepare = original
  assert.equal(bumped, true)
  assert.equal(raced.status, 409)
  assert.equal(db.prepare('SELECT title FROM tasks WHERE id = ?').get(task.body.id).title, 'other writer')
  assert.equal(db.prepare('SELECT revision FROM tasks WHERE id = ?').get(task.body.id).revision, before + 1)
})

test('today feed includes subtasks', async () => {
  const { call } = setup()
  const task = await call('POST', '/api/native/tasks', { title: 'Pinned', focusPin: true })
  await call('POST', '/api/native/tasks/' + task.body.id + '/subtasks', { title: 'Step one' })
  const today = await call('GET', '/api/native/today')
  const row = today.body.tasks.find((t: { id: string }) => t.id === task.body.id)
  assert.equal(row.subtasks.length, 1)
  assert.equal(row.subtasks[0].title, 'Step one')
})

test('area and subtask mutations bump the projection revision', async () => {
  const { db, call } = setup()
  const rev = () => Number(db.prepare('SELECT projection_revision AS n FROM settings WHERE id = 1').get().n)
  let before = rev()
  const area = await call('POST', '/api/native/areas', { name: 'Work' })
  assert.ok(rev() > before)
  before = rev()
  await call('PATCH', '/api/native/areas/' + area.body.id, { name: 'Deep work' })
  assert.ok(rev() > before)
  const task = await call('POST', '/api/native/tasks', { title: 'With steps' })
  before = rev()
  const added = await call('POST', '/api/native/tasks/' + task.body.id + '/subtasks', { title: 'One' })
  assert.ok(rev() > before)
  const sub = added.body.subtasks[0].id
  before = rev()
  await call('PATCH', '/api/native/subtasks/' + sub, { completed: true })
  assert.ok(rev() > before)
  before = rev()
  await call('DELETE', '/api/native/subtasks/' + sub)
  assert.ok(rev() > before)
})

test('native view totals and shared counts agree, excluding archived tasks and projects', async () => {
  const {db,call}=setup()
  const project=await call('POST','/api/native/projects',{name:'Count fixture'})
  const id=project.body.id
  for (const [title,status] of [['Open','todo'],['Blocked fixture','blocked'],['Done fixture','done']]) {
    assert.equal((await call('POST','/api/native/tasks',{title,status,projectId:id})).status,201)
  }
  const archived=await call('POST','/api/native/tasks',{title:'Archived blocked',status:'blocked',projectId:id})
  db.prepare('UPDATE tasks SET archived_at=? WHERE id=?').run(Date.now(),archived.body.id)
  const hidden=await call('POST','/api/native/projects',{name:'Archived project'})
  await call('POST','/api/native/tasks',{title:'Hidden blocked',status:'blocked',projectId:hidden.body.id})
  await call('POST','/api/native/projects/'+hidden.body.id+'/archive')
  const counts=await call('GET','/api/native/tasks/counts')
  assert.equal(counts.body.blocked,1)
  for (const view of ['inbox','today','upcoming','anytime','blocked','done']) {
    const list=await call('GET','/api/native/tasks?view='+view+'&limit=50')
    assert.equal(list.status,200)
    assert.equal(list.body.total,counts.body[view],view)
  }
  const today=await call('GET','/api/native/today')
  assert.equal(counts.body.planningZone,today.body.planningZone)
  assert.equal(counts.body.date,today.body.date)
  assert.equal(today.body.tasks.filter((task:{status:string})=>task.status!=='done').length,counts.body.today)
})

test('global search is bounded, case-insensitive, escaped, and excludes archives',async()=>{
  const {db,call}=setup()
  const p=(await call('POST','/api/native/projects',{name:'Search demo'})).body
  const match=(await call('POST','/api/native/tasks',{title:'Exact Needle 100%_ literal',projectId:p.id})).body
  const gone=(await call('POST','/api/native/tasks',{title:'Archived Needle',projectId:p.id})).body
  db.prepare('UPDATE tasks SET archived_at=? WHERE id=?').run(Date.now(),gone.id)
  for(let i=0;i<14;i++)await call('POST','/api/native/tasks',{title:'Needle '+i,projectId:p.id})
  const archived=(await call('POST','/api/native/projects',{name:'Needle archive'})).body
  await call('POST','/api/native/tasks',{title:'Needle hidden',projectId:archived.id})
  await call('POST','/api/native/projects/'+archived.id+'/archive')
  const exact=await call('GET','/api/search?q='+encodeURIComponent('exact needle 100%_ literal'))
  assert.equal(exact.status,200);assert.equal(exact.body.groups.tasks[0].id,match.id)
  const wildcard=await call('GET','/api/search?q='+encodeURIComponent('%_'))
  assert.deepEqual(wildcard.body.groups.tasks.map((x:any)=>x.id),[match.id])
  const broad=await call('GET','/api/search?q=needle')
  assert.equal(broad.body.groups.tasks.length,8)
  assert.ok(!broad.body.groups.tasks.some((x:any)=>x.id===gone.id||x.projectId===archived.id))
  assert.ok(!broad.body.groups.projects.some((x:any)=>x.id===archived.id))
  assert.equal((await call('GET','/api/search?q=x')).body.groups.tasks.length,0)
  const recent=(await call('GET','/api/search?recent='+encodeURIComponent('tasks:'+match.id+',tasks:'+gone.id+',projects:'+archived.id))).body.groups
  assert.deepEqual(recent.tasks.map((x:any)=>x.id),[match.id]);assert.deepEqual(recent.projects,[])
})

test('global search returns expense values and bot/session names only under titles policy',async()=>{
  const {db,call}=setup()
  db.prepare("INSERT INTO personal_expenses(id,kind,direction,booking_date,amount_minor,currency,category,item_label,merchant,counts_in_daily,idempotency_key,create_fingerprint,created_at,updated_at) VALUES ('search-exp','expense','out','2026-12-31',1100,'MAD','coffee','Search coffee','Cafe search',1,'search-key','fixture',1,1)").run()
  db.prepare("INSERT INTO items(id,connection_id,kind,native_key,title,native_state,state,observed_at,digest) VALUES ('search-bot','hermes','bot','search-bot','Search private bot','online','online',1,'fixture')").run()
  db.prepare("INSERT INTO items(id,connection_id,kind,native_key,title,native_state,state,observed_at,digest) VALUES ('search-thread','t3','thread','search-thread','Search private session','running','running',1,'fixture')").run()
  db.prepare("UPDATE connections SET auth_state='connected' WHERE id IN ('hermes','t3')").run()
  db.prepare("UPDATE settings SET title_policy='titles' WHERE id=1").run()
  const results=(await call('GET','/api/search?q=search')).body.groups
  assert.equal(results.expenses[0].amountMinor,1100)
  assert.equal(results.bots[0].label,'Search private bot')
  assert.equal(results.sessions[0].label,'Search private session')
  db.prepare("UPDATE settings SET title_policy='alias' WHERE id=1").run()
  const privateResult=(await call('GET','/api/search?q=private')).body.groups
  assert.deepEqual(privateResult.bots,[])
  assert.deepEqual(privateResult.sessions,[])
  assert.ok(!JSON.stringify(privateResult).includes('Search private'))
  const fresh=(await call('GET','/api/search?recent=bots:search-bot,sessions:search-thread')).body.groups
  assert.equal(fresh.bots.length,1);assert.equal(fresh.sessions.length,1)
  assert.ok(!JSON.stringify(fresh).includes('Search private'))
  db.prepare("UPDATE connections SET auth_state='disconnected' WHERE id='hermes'").run()
  const disconnected=(await call('GET','/api/search?recent=bots:search-bot,sessions:search-thread')).body.groups
  assert.deepEqual(disconnected.bots,[]);assert.equal(disconnected.sessions.length,1)
})

test('timer picker filters eligibility before a limited query',async()=>{
  const {call}=setup()
  const p=(await call('POST','/api/native/projects',{name:'Picker fixture'})).body
  for(let i=0;i<15;i++)await call('POST','/api/native/tasks',{title:'Picker '+i,status:'blocked',projectId:p.id})
  const eligible=(await call('POST','/api/native/tasks',{title:'Picker eligible',projectId:p.id})).body
  const rows=(await call('GET','/api/native/tasks?view=all_open&timerEligible=1&limit=12&q=Picker')).body.data
  assert.deepEqual(rows.map((r:any)=>r.id),[eligible.id])
})

test('expense exact displayed-label fallback ranks before newer partial matches',async()=>{
  const {db,call}=setup()
  const insert=db.prepare("INSERT INTO personal_expenses(id,kind,direction,booking_date,amount_minor,currency,category,item_label,merchant,counts_in_daily,idempotency_key,create_fingerprint,created_at,updated_at) VALUES (?,'expense','out',?,100,'MAD','coffee',?,?,1,?,?,1,1)")
  insert.run('exact-coffee','2026-12-01',null,'Exact coffee','exact-coffee','exact')
  for(let i=0;i<10;i++)insert.run('partial-'+i,'2026-12-30','Exact coffee '+i,null,'partial-'+i,'fixture')
  const rows=(await call('GET','/api/search?q=Exact%20coffee')).body.groups.expenses
  assert.equal(rows.length,8);assert.equal(rows[0].id,'exact-coffee')
})
