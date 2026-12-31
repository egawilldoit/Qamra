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

test('bulk project archive and restore is atomic, revision-guarded and replay safe',async()=>{
  const {db,call}=setup()
  const make=async(name:string)=>(await call('POST','/api/native/projects',{name})).body
  const a=await make('Cleanup A'),b=await make('Cleanup B')
  const task=(await call('POST','/api/native/tasks',{title:'Cleanup task',projectId:a.id,focusPin:true})).body
  const bulk={action:'archive',projects:[{id:a.id,revision:a.revision},{id:b.id,revision:b.revision}]}
  const invalid=await call('POST','/api/native/projects/bulk',{...bulk,projects:[...bulk.projects,{id:'p_inbox',revision:1}]})
  assert.equal(invalid.status,400)
  assert.equal((await call('POST','/api/native/projects/bulk',{...bulk,projects:[bulk.projects[0],bulk.projects[0]]})).status,400)
  assert.equal((await call('GET','/api/native/projects/'+a.id)).body.project.archived,false)
  assert.equal((await call('POST','/api/native/projects/bulk',{...bulk,projects:[bulk.projects[0],{id:b.id,revision:b.revision+10}]})).status,409)
  assert.equal((await call('GET','/api/native/projects/'+a.id)).body.project.archived,false)
  const beforeRev=Number((db.prepare('SELECT projection_revision FROM settings WHERE id=1').get() as {projection_revision:number}).projection_revision)
  const archived=await call('POST','/api/native/projects/bulk',bulk)
  assert.equal(archived.status,200);assert.equal(archived.body.changed,2)
  const afterRev=Number((db.prepare('SELECT projection_revision FROM settings WHERE id=1').get() as {projection_revision:number}).projection_revision)
  assert.equal(afterRev,beforeRev+1)
  const replay=await call('POST','/api/native/projects/bulk',{...bulk,projects:[...bulk.projects].reverse()})
  assert.equal(replay.status,200);assert.equal(replay.body.changed,0)
  assert.equal(Number((db.prepare('SELECT projection_revision FROM settings WHERE id=1').get() as {projection_revision:number}).projection_revision),afterRev)
  assert.equal((db.prepare('SELECT revision FROM projects WHERE id=?').get(a.id) as {revision:number}).revision,a.revision+1)
  assert.ok(!(await call('GET','/api/native/projects')).body.data.some((p:any)=>p.id===a.id))
  assert.ok((await call('GET','/api/native/projects?includeArchived=1')).body.data.some((p:any)=>p.id===a.id&&p.archived))
  assert.ok(!(await call('GET','/api/native/today')).body.tasks.some((t:any)=>t.id===task.id))
  assert.equal((await call('GET','/api/search?q=Cleanup task')).body.groups.tasks.length,0)
  assert.equal((await call('POST','/api/native/tasks',{title:'Should not create',projectId:a.id})).status,400)
  const renamed=await call('PATCH','/api/native/tasks/'+task.id,{title:'Edited archived task',projectId:a.id,revision:task.revision})
  assert.equal(renamed.status,200);assert.equal(renamed.body.title,'Edited archived task')
  const elsewhere=(await call('POST','/api/native/tasks',{title:'Elsewhere'})).body
  assert.equal((await call('PATCH','/api/native/tasks/'+elsewhere.id,{projectId:a.id,revision:elsewhere.revision})).status,400)
  const restored=await call('POST','/api/native/projects/bulk',{action:'restore',projects:bulk.projects.map(p=>({...p,revision:p.revision+1}))})
  assert.equal(restored.status,200);assert.equal(restored.body.changed,2)
  assert.ok((await call('GET','/api/native/today')).body.tasks.some((t:any)=>t.id===task.id))
  assert.equal((await call('POST','/api/native/projects/bulk',bulk)).status,409)
})

test('project merge moves all tasks, identities, current items and timer rollup atomically',async()=>{
  const {db,call}=setup()
  const a=(await call('POST','/api/native/projects',{name:'Merge source'})).body
  const b=(await call('POST','/api/native/projects',{name:'Merge target'})).body
  const t=(await call('POST','/api/native/tasks',{title:'Move me',projectId:a.id})).body
  const hidden=(await call('POST','/api/native/tasks',{title:'Archived task',projectId:a.id})).body
  db.prepare('UPDATE tasks SET archived_at=1 WHERE id=?').run(hidden.id)
  db.prepare("UPDATE projects SET ega_project_id='ega-source' WHERE id=?").run(a.id)
  db.prepare("INSERT INTO ega_project_map(ega_project_id,project_id,metadata_applied,imported_at) VALUES ('ega-source',?,1,1),('ega-secondary',?,1,1)").run(a.id,a.id)
  db.prepare("INSERT INTO project_links(id,connection_id,identity_type,native_id,label,project_id) VALUES ('merge-link','hermes','hermes_bot','merge-bot','Bot',?)").run(a.id)
  const now=Date.now(),day='2026-12-30'
  db.prepare("INSERT INTO items(id,connection_id,kind,native_key,title,native_state,state,observed_at,digest,project_id) VALUES ('merge-item','hermes','bot','merge-bot','Merge bot','online','online',1,'fixture',?)").run(a.id)
  db.prepare("INSERT INTO routine_blocks(id,title,kind,start_local_time,end_local_time,project_id,created_at,updated_at) VALUES ('merge-routine','Routine','core','09:00','10:00',?,?,?)").run(a.id,now,now)
  db.prepare("INSERT INTO daily_work_blocks(id,local_date,title,kind,starts_at,ends_at,project_id,created_at,updated_at,routine_block_id) VALUES ('merge-block',?,'Block','core',?,?,?,?,?,'merge-routine')").run(day,now-600000,now,a.id,now,now)
  db.prepare("INSERT INTO task_sessions(id,task_id,started_at,ended_at,duration_seconds,local_date,created_at,updated_at) VALUES ('merge-session',?,?,?,600,?,?,?)").run(t.id,now-600000,now,day,now,now)
  db.prepare("UPDATE task_sessions SET work_block_id='merge-block' WHERE id='merge-session'").run()
  db.prepare('INSERT INTO time_daily(local_date,project_id,total_seconds,session_count,updated_at) VALUES (?,?,600,1,?)').run(day,a.id,now)
  const merge=(source:string,target:string,revision?:number)=>call('POST','/api/native/projects/'+source+'/merge',{targetId:target,...(revision?{revision}:{})})
  assert.equal((await merge(a.id,a.id)).status,400)
  assert.equal((await merge('p_inbox',b.id)).status,400)
  assert.equal((await merge(a.id,'p_inbox')).status,400)
  assert.equal((await merge(a.id,b.id,a.revision+9)).status,409)
  assert.equal((await call('POST','/api/native/projects/'+a.id+'/merge',{targetId:b.id,targetRevision:b.revision+5})).status,409)
  assert.equal((await call('GET','/api/native/tasks/'+t.id)).body.projectId,a.id)
  const target=(await call('GET','/api/native/projects/'+b.id)).body.project
  db.exec("CREATE TRIGGER fixture_fail_merge BEFORE UPDATE ON project_links WHEN OLD.id='merge-link' BEGIN SELECT RAISE(ABORT,'fixture merge failure'); END")
  await assert.rejects(()=>merge(a.id,b.id),/fixture merge failure/)
  assert.equal((await call('GET','/api/native/tasks/'+t.id)).body.projectId,a.id)
  assert.equal((await call('GET','/api/native/projects/'+a.id)).body.project.archived,false)
  db.exec('DROP TRIGGER fixture_fail_merge')
  const result=await call('POST','/api/native/projects/'+a.id+'/merge',{targetId:b.id,revision:a.revision,targetRevision:target.revision})
  assert.equal(result.status,200);assert.equal(result.body.targetId,b.id);assert.equal(result.body.movedTasks,2)
  assert.equal((await call('GET','/api/native/projects/'+a.id)).body.project.archived,true)
  assert.equal((await call('GET','/api/native/tasks/'+t.id)).body.projectId,b.id)
  assert.equal((db.prepare('SELECT project_id FROM tasks WHERE id=?').get(hidden.id) as {project_id:string}).project_id,b.id)
  assert.equal((db.prepare("SELECT task_id FROM task_sessions WHERE id='merge-session'").get() as {task_id:string}).task_id,t.id)
  assert.equal((db.prepare("SELECT project_id FROM time_daily WHERE local_date=?").get(day) as {project_id:string}).project_id,b.id)
  assert.equal((await call('GET','/api/native/projects/'+b.id)).body.project.trackedSeconds,600)
  assert.equal((db.prepare("SELECT project_id FROM project_links WHERE id='merge-link'").get() as {project_id:string}).project_id,b.id)
  assert.equal((db.prepare("SELECT project_id FROM items WHERE id='merge-item'").get() as {project_id:string}).project_id,b.id)
  assert.equal((db.prepare("SELECT project_id FROM routine_blocks WHERE id='merge-routine'").get() as {project_id:string}).project_id,b.id)
  assert.equal((db.prepare("SELECT project_id FROM daily_work_blocks WHERE id='merge-block'").get() as {project_id:string}).project_id,b.id)
  assert.equal((db.prepare("SELECT work_block_id FROM task_sessions WHERE id='merge-session'").get() as {work_block_id:string}).work_block_id,'merge-block')
  assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM ega_project_map WHERE project_id=?').get(b.id) as {n:number}).n),2)
  assert.equal((db.prepare('SELECT ega_project_id FROM projects WHERE id=?').get(b.id) as {ega_project_id:string}).ega_project_id,'ega-source')
  assert.equal((db.prepare('SELECT ega_project_id FROM projects WHERE id=?').get(a.id) as {ega_project_id:null}).ega_project_id,null)
  assert.equal((await merge(a.id,b.id)).status,409)
})

test('native project creation uses a stable retry identity',async()=>{
  const {call}=setup()
  const payload={name:'Retry project',idempotencyKey:'ui:12345678-1234-4321-a123-123456789abc'}
  const a=await call('POST','/api/native/projects',payload),b=await call('POST','/api/native/projects',payload)
  assert.equal(a.status,201);assert.equal(b.status,200);assert.equal(a.body.id,b.body.id)
  const renamed=await call('PATCH','/api/native/projects/'+a.body.id,{name:'New name',status:'archived',revision:a.body.revision})
  assert.equal(renamed.status,200)
  const replay=await call('POST','/api/native/projects',payload)
  assert.equal(replay.status,200);assert.equal(replay.body.name,'New name');assert.equal(replay.body.archived,true)
  assert.equal((await call('POST','/api/native/projects',{...payload,name:'Different'})).status,409)
  assert.equal((await call('POST','/api/native/projects',{...payload,name:'New name',status:'archived'})).status,400)
})

test('bulk no-op receipt conflicts after intervening rename even when archive state stays the same',async()=>{
  const {call}=setup()
  const p=(await call('POST','/api/native/projects',{name:'No-op restore'})).body
  const payload={action:'restore',projects:[{id:p.id,revision:p.revision}]}
  assert.equal((await call('POST','/api/native/projects/bulk',payload)).body.changed,0)
  assert.equal((await call('POST','/api/native/projects/bulk',payload)).status,200)
  const renamed=await call('PATCH','/api/native/projects/'+p.id,{name:'Renamed',revision:p.revision})
  assert.equal(renamed.status,200)
  assert.equal((await call('POST','/api/native/projects/bulk',payload)).status,409)
})

test('work lists are mutually exclusive with explicit plan precedence and local-day triage',async()=>{
  const {db,call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const {addDays}=await import('../src/domain/time.ts')
  const yesterday=addDays(date,-1),tomorrow=addDays(date,1)
  const project=(await call('POST','/api/native/projects',{name:'Plan fixture'})).body
  const create=async(title:string,fields:Record<string,unknown>={})=>(await call('POST','/api/native/tasks',{title,projectId:project.id,...fields})).body
  const a=await create('Past deadline',{dueDate:yesterday})
  const b=await create('Decided today',{plannedForDate:date,dueDate:yesterday})
  const c=await create('Decided later',{plannedForDate:tomorrow,dueDate:yesterday})
  const d=await create('Someday priority',{someday:true,plannedForDate:date})
  const e=await create('Blocked priority',{status:'blocked',someday:true,plannedForDate:date})
  const f=await create('Available')
  const g=await create('Inbox now',{projectId:'p_inbox',status:'in_progress',plannedForDate:tomorrow})
  const h=await create('Inbox capture',{projectId:'p_inbox'})
  const i=await create('Future start')
  db.prepare('UPDATE tasks SET start_date=? WHERE id=?').run(tomorrow,i.id)
  const j=await create('Evening',{evening:true,plannedForDate:date})
  const counts=(await call('GET','/api/native/tasks/counts')).body
  const ids=new Set<string>()
  const expected={inbox:[h.id],today:[a.id,b.id,g.id,j.id],upcoming:[c.id,i.id],anytime:[f.id],someday:[d.id],blocked:[e.id]}
  for(const [view,want] of Object.entries(expected)){
    const list=(await call('GET','/api/native/tasks?view='+view)).body
    assert.equal(list.total,counts[view])
    assert.deepEqual(list.data.map((t:{id:string})=>t.id).sort(),want.sort())
    for(const t of list.data){assert.ok(!ids.has(t.id));ids.add(t.id)}
  }
  assert.equal(ids.size,10)
  const result=(await call('GET','/api/native/today')).body
  assert.deepEqual(result.sections.overdue.map((t:{id:string})=>t.id),[a.id])
  assert.deepEqual(result.sections.also.map((t:{id:string})=>t.id).sort(),[b.id,g.id].sort())
  assert.deepEqual(result.sections.evening.map((t:{id:string})=>t.id),[j.id])
  const old=(await call('GET','/api/native/today?date='+yesterday)).body
  assert.ok(!old.tasks.some((t:{id:string})=>t.id===g.id))
})

test('bulk task triage is atomic, immutable, replay safe, and completion generates recurrence once',async()=>{
  const {db,call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const {addDays}=await import('../src/domain/time.ts')
  const yesterday=addDays(date,-1),tomorrow=addDays(date,1)
  const create=async(title:string)=>(await call('POST','/api/native/tasks',{title,dueDate:yesterday})).body
  const a=await create('Triage A'),b=await create('Triage B'),c=await create('Triage C'),d=await create('Triage D')
  const e=await create('Recurring triage')
  const recurring=(await call('PATCH','/api/native/tasks/'+e.id,{recurrence:{rule:'daily',anchorDate:date,timezone:'Africa/Casablanca'},revision:e.revision})).body
  const changes=[{id:a.id,revision:a.revision,action:'today'},{id:b.id,revision:b.revision,action:'reschedule',date:tomorrow},{id:c.id,revision:c.revision,action:'someday'},{id:d.id,revision:d.revision,action:'drop'},{id:e.id,revision:recurring.revision,action:'done'}]
  const payload={date,operationId:crypto.randomUUID(),changes}
  const invalid=await call('POST','/api/native/tasks/bulk',{...payload,changes:[...changes.slice(0,4),{...changes[4],revision:999}]})
  assert.equal(invalid.status,409)
  assert.equal((await call('GET','/api/native/tasks/'+a.id)).body.plannedForDate,null)
  db.exec("CREATE TRIGGER failing_triage BEFORE UPDATE ON tasks WHEN OLD.title='Triage D' BEGIN SELECT RAISE(ABORT,'fixture triage failure'); END")
  await assert.rejects(()=>call('POST','/api/native/tasks/bulk',payload),/fixture triage failure/)
  assert.equal((await call('GET','/api/native/tasks/'+a.id)).body.plannedForDate,null)
  db.exec('DROP TRIGGER failing_triage')
  const result=await call('POST','/api/native/tasks/bulk',payload)
  assert.equal(result.status,200);assert.equal(result.body.changed,5)
  assert.equal((await call('GET','/api/native/tasks/'+b.id)).body.dueDate,yesterday)
  assert.equal((await call('GET','/api/native/tasks/'+b.id)).body.plannedForDate,tomorrow)
  assert.equal((await call('GET','/api/native/tasks/'+c.id)).body.someday,true)
  assert.equal((await call('GET','/api/native/tasks/'+d.id)).body.status,'canceled')
  assert.equal((await call('GET','/api/native/tasks/'+e.id)).body.status,'done')
  const count=()=>Number((db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE title='Recurring triage'").get() as {n:number}).n)
  assert.equal(count(),2)
  assert.equal((await call('POST','/api/native/tasks/bulk',payload)).body.changed,0)
  assert.equal(count(),2)
  assert.equal((await call('POST','/api/native/tasks/bulk',{...payload,changes:changes.slice(0,1)})).status,409)
  assert.equal((await call('POST','/api/native/tasks/bulk',{...payload,date:yesterday,operationId:crypto.randomUUID()})).status,400)
})

test('morning plan persists ordered picks, shutdown applies decisions atomically only after timer stops',async()=>{
  const {db,call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const make=async(title:string)=>(await call('POST','/api/native/tasks',{title})).body
  const a=await make('First'),b=await make('Second'),c=await make('Third')
  const input={date,operationId:crypto.randomUUID(),revision:0,picks:[a,b,c].map(t=>({id:t.id,revision:t.revision}))}
  assert.equal((await call('POST','/api/native/day-plan',{...input,picks:[]})).status,400)
  const result=await call('POST','/api/native/day-plan',input)
  assert.equal(result.status,200);assert.deepEqual(result.body.pickIds,[a.id,b.id,c.id])
  assert.ok(result.body.plannedAt)
  assert.equal((await call('POST','/api/native/day-plan',input)).body.revision,1)
  const today=(await call('GET','/api/native/today')).body
  assert.deepEqual(today.sections.picks.map((t:{id:string})=>t.id),[a.id,b.id,c.id])
  const changes=today.sections.picks.map((t:{id:string;revision:number},n:number)=>({id:t.id,revision:t.revision,action:['done','someday','anytime'][n]}))
  const shutdown={date,operationId:crypto.randomUUID(),revision:1,changes,note:'Finished focused work'}
  assert.equal((await call('POST','/api/native/day-plan/shutdown',{...shutdown,changes:changes.slice(0,2)})).status,409)
  const now=Date.now()
  db.prepare("INSERT INTO task_sessions(id,task_id,started_at,created_at,updated_at) VALUES('plan-running',?,?,?,?)").run(a.id,now-1000,now,now)
  assert.equal((await call('POST','/api/native/day-plan/shutdown',shutdown)).status,400)
  db.prepare("UPDATE task_sessions SET ended_at=?,duration_seconds=1 WHERE id='plan-running'").run(now)
  const closed=await call('POST','/api/native/day-plan/shutdown',shutdown)
  assert.equal(closed.status,200);assert.ok(closed.body.shutdownAt);assert.equal(closed.body.note,'Finished focused work')
  assert.equal((await call('POST','/api/native/day-plan/shutdown',shutdown)).body.revision,2)
  const final=(await call('GET','/api/native/today')).body
  assert.equal(final.sections.picks.length,0);assert.equal(final.plan.shutdownAt,closed.body.shutdownAt)
  assert.equal((await call('GET','/api/native/tasks/'+a.id)).body.status,'done')
  assert.equal((await call('GET','/api/native/tasks/'+b.id)).body.someday,true)
  assert.equal((await call('POST','/api/native/day-plan',{...input,operationId:crypto.randomUUID()})).status,409)
})

test('one pick is a plan, and changing the plan keeps the picks already finished',async()=>{
  const {call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const make=async(title:string)=>(await call('POST','/api/native/tasks',{title})).body
  const a=await make('Only one'),b=await make('Added later'),c=await make('Never picked')
  const first=await call('POST','/api/native/day-plan',{date,operationId:crypto.randomUUID(),revision:0,picks:[{id:a.id,revision:a.revision}]})
  assert.equal(first.status,200);assert.deepEqual(first.body.pickIds,[a.id])
  const picked=(await call('GET','/api/native/tasks/'+a.id)).body
  assert.equal((await call('PATCH','/api/native/tasks/'+a.id,{status:'done',revision:picked.revision})).status,200)
  const second=await call('POST','/api/native/day-plan',{date,operationId:crypto.randomUUID(),revision:1,picks:[{id:b.id,revision:b.revision}]})
  assert.equal(second.status,200)
  const {sections}=(await call('GET','/api/native/today')).body
  assert.deepEqual(sections.picks.map((t:{id:string})=>t.id),[b.id])
  assert.deepEqual(sections.done.map((t:{id:string;todayPickDate:string})=>[t.id,t.todayPickDate]),[[a.id,date]])
  // An unfinished pick that is left out does leave the plan.
  const third=await call('POST','/api/native/day-plan',{date,operationId:crypto.randomUUID(),revision:2,picks:[{id:c.id,revision:c.revision}]})
  assert.equal(third.status,200)
  assert.equal((await call('GET','/api/native/tasks/'+b.id)).body.todayPickDate,null)
})

test('undo restores a pick in one write, and never past five or over a newer pick',async()=>{
  const {call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const make=async(title:string)=>(await call('POST','/api/native/tasks',{title})).body
  const get=async(id:string)=>(await call('GET','/api/native/tasks/'+id)).body
  const picks=async()=>(await call('GET','/api/native/today')).body.sections.picks.map((t:{title:string})=>t.title)
  const plan=async(ids:string[])=>{
    const refs=[];for(const id of ids)refs.push({id,revision:(await get(id)).revision})
    const revision=(await call('GET','/api/native/today')).body.plan.revision
    assert.equal((await call('POST','/api/native/day-plan',{date,operationId:crypto.randomUUID(),revision,picks:refs})).status,200)
  }
  const [a,b,c,d,e,f]=await Promise.all(['A','B','C','D','E','F'].map(make))
  await plan([a.id,b.id])
  const before=await get(a.id)
  assert.equal((await call('POST','/api/native/tasks/bulk',{date,operationId:crypto.randomUUID(),changes:[{id:a.id,revision:before.revision,action:'someday'}]})).status,200)
  await plan([b.id,f.id])
  const undo=async(task:{id:string;revision:number;todayPickDate:string;todayPickRank:number})=>call('PATCH','/api/native/tasks/'+task.id,{revision:task.revision+1,status:'todo',someday:false,evening:false,plannedForDate:date,todayPick:{date:task.todayPickDate,rank:task.todayPickRank}})
  const restored=await undo(before)
  assert.equal(restored.status,200);assert.equal(restored.body.todayPickDate,date)
  assert.deepEqual((await picks()).sort(),['A','B','F'])
  assert.equal((await undo(before)).status,409)
  // With five open picks, a finished one that is reopened comes back as an ordinary task for today.
  assert.equal((await call('PATCH','/api/native/tasks/'+a.id,{status:'done'})).status,200)
  await plan([b.id,c.id,d.id,e.id,f.id])
  const reopened=await call('PATCH','/api/native/tasks/'+a.id,{status:'todo'})
  assert.equal(reopened.body.todayPickDate,null);assert.equal(reopened.body.plannedForDate,date)
  assert.deepEqual(await picks(),['B','C','D','E','F'])
  // A stale day is ignored rather than planned.
  const other=await call('PATCH','/api/native/tasks/'+a.id,{todayPick:{date:'2020-01-01',rank:1}})
  assert.equal(other.status,200);assert.equal(other.body.todayPickDate,null)
})

test('task creation exact retry retains identity after editing the task',async()=>{
  const {call}=setup()
  const payload={title:'Lost task response',idempotencyKey:'ui:12345678-1234-4321-a123-123456789abc'}
  const a=await call('POST','/api/native/tasks',payload)
  assert.equal(a.status,201)
  const changed=await call('PATCH','/api/native/tasks/'+a.body.id,{title:'New title',revision:a.body.revision})
  assert.equal(changed.status,200)
  const retry=await call('POST','/api/native/tasks',payload)
  assert.equal(retry.status,200);assert.equal(retry.body.id,a.body.id);assert.equal(retry.body.title,'New title')
  assert.equal((await call('POST','/api/native/tasks',{...payload,title:'Different'})).status,409)
})

test('planning uses Casablanca local midnight, not the UTC calendar date',async(t)=>{
  const {localDate,localHourStart}=await import('../src/domain/time.ts')
  const instant=Date.parse('2026-09-15T23:30:00Z')
  t.mock.method(Date,'now',()=>instant)
  const {db,call}=setup()
  db.exec("UPDATE settings SET planning_zone='Africa/Casablanca' WHERE id=1")
  const date=localDate(instant,'Africa/Casablanca')
  assert.equal(date,'2026-09-16')
  assert.equal(localDate(localHourStart(date,18,'Africa/Casablanca'),'Africa/Casablanca'),date)
  const task=(await call('POST','/api/native/tasks',{title:'Local plan',plannedForDate:date})).body
  assert.ok((await call('GET','/api/native/today')).body.sections.also.some((x:{id:string})=>x.id===task.id))
  const bad=await call('POST','/api/native/tasks/bulk',{date:'2026-09-15',operationId:crypto.randomUUID(),changes:[{id:task.id,revision:task.revision,action:'today'}]})
  assert.equal(bad.status,400)
})

test('upcoming ordering uses future plan/start/deadline, never a past start date',async()=>{
  const {db,call}=setup()
  const {addDays}=await import('../src/domain/time.ts')
  const today=(await call('GET','/api/native/today')).body.date
  const a=(await call('POST','/api/native/tasks',{title:'Later deadline',dueDate:addDays(today,8)})).body
  db.prepare('UPDATE tasks SET start_date=? WHERE id=?').run(addDays(today,-3),a.id)
  const b=(await call('POST','/api/native/tasks',{title:'Earlier start',dueDate:addDays(today,10)})).body
  db.prepare('UPDATE tasks SET start_date=? WHERE id=?').run(addDays(today,2),b.id)
  const c=(await call('POST','/api/native/tasks',{title:'Middle plan',dueDate:addDays(today,-1),plannedForDate:addDays(today,4)})).body
  const list=await call('GET','/api/native/tasks?view=upcoming')
  assert.equal(list.status,200)
  assert.deepEqual(list.body.data.map((t:{id:string})=>t.id),[b.id,c.id,a.id])
})

test('half-hour timezone offset transitions keep the exact 08:00 and 18:00 capacity bounds',async()=>{
  const {localHourStart,zonedParts}=await import('../src/domain/time.ts')
  for(const date of ['2026-04-05','2026-10-04'])for(const hour of [8,18]){
    const parts=zonedParts(localHourStart(date,hour,'Australia/Lord_Howe'),'Australia/Lord_Howe')
    assert.equal(parts.hour,hour);assert.equal(parts.minute,0)
  }
})

test('overlapping exact retries acknowledge the winner for bulk, morning plan and shutdown',async()=>{
  const {call}=setup()
  const date=(await call('GET','/api/native/today')).body.date
  const a=(await call('POST','/api/native/tasks',{title:'Overlap A'})).body
  const b=(await call('POST','/api/native/tasks',{title:'Overlap B'})).body
  const c=(await call('POST','/api/native/tasks',{title:'Overlap C'})).body
  const bulk={date,operationId:crypto.randomUUID(),changes:[{id:a.id,revision:a.revision,action:'today'}]}
  const simultaneous=await Promise.all([call('POST','/api/native/tasks/bulk',bulk),call('POST','/api/native/tasks/bulk',bulk)])
  assert.deepEqual(simultaneous.map(x=>x.status),[200,200])
  assert.deepEqual(simultaneous.map(x=>x.body.changed).sort(),[0,1])
  const a2=(await call('GET','/api/native/tasks/'+a.id)).body
  const plan={date,operationId:crypto.randomUUID(),revision:0,picks:[a2,b,c].map(t=>({id:t.id,revision:t.revision}))}
  const plans=await Promise.all([call('POST','/api/native/day-plan',plan),call('POST','/api/native/day-plan',plan)])
  assert.deepEqual(plans.map(x=>x.status),[200,200]);assert.deepEqual(plans.map(x=>x.body.revision),[1,1])
  const state=(await call('GET','/api/native/today')).body
  const updated=await call('PATCH','/api/native/tasks/'+c.id,{revision:state.sections.picks.find((x:{id:string})=>x.id===c.id).revision,evening:true,plannedForDate:date})
  assert.equal(updated.status,200);assert.equal(updated.body.todayPickDate,null);assert.equal(updated.body.todayPickRank,null)
  const after=(await call('GET','/api/native/today')).body
  assert.deepEqual(after.sections.evening.map((x:{id:string})=>x.id),[c.id])
  const shutdown={date,operationId:crypto.randomUUID(),revision:1,changes:after.sections.picks.map((x:{id:string;revision:number})=>({id:x.id,revision:x.revision,action:'done'})),note:'Parallel retry'}
  const closes=await Promise.all([call('POST','/api/native/day-plan/shutdown',shutdown),call('POST','/api/native/day-plan/shutdown',shutdown)])
  assert.deepEqual(closes.map(x=>x.status),[200,200]);assert.deepEqual(closes.map(x=>x.body.revision),[2,2])
})
