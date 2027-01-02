import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { suggestWhen, timesProblem, withEnd, withStart } from '../src/domain/task-times.ts'
import { localClock } from '../src/domain/time.ts'
import { ApiError } from '../src/worker/errors.ts'
import { nativeRoutes } from '../src/worker/routes/native.ts'
import { timerRoutes } from '../src/worker/routes/timer.ts'

const dir = new URL('../migrations/', import.meta.url)
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const apply = (db: DatabaseSync, file: string) => db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))

function setup() {
  const db = new DatabaseSync(':memory:')
  for (const file of files) apply(db, file)
  const statement = (sql: string, params: unknown[] = []): any => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => db.prepare(sql).get(...(params as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(params as never[])).changes) } }),
  })
  const DB = {
    prepare: (sql: string) => statement(sql),
    batch: async (list: any[]) => {
      db.exec('BEGIN')
      try { const out = []; for (const s of list) out.push(await s.all()); db.exec('COMMIT'); return out } catch (e) { db.exec('ROLLBACK'); throw e }
    },
  }
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
  app.route('/api', nativeRoutes)
  app.route('/api', timerRoutes)
  const call = async (method: string, path: string, body?: unknown) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const response = await app.request('http://qamra.test/api/native' + path, { method, ...(text ? { body: text, headers: { 'content-type': 'application/json', 'content-length': String(text.length) } } : {}) }, { DB })
    return { status: response.status, body: (await response.json()) as any }
  }
  const times = (t: any) => [t.plannedForDate, t.startTime, t.endTime]
  return { db, call, times }
}

test('a start keeps the length, an end changes it, and nothing runs past the day', () => {
  const when = { day: '2027-01-05', start: '09:00', end: '10:00', length: 60 }
  assert.equal(withStart(when, '14:15').end, '15:15')
  const longer = withEnd(when, '11:30')
  assert.deepEqual([longer.length, withStart(longer, '20:00').end], [150, '22:30'])
  // Late, then early again: the length the owner chose comes back.
  const late = withStart(longer, '23:00')
  assert.deepEqual([late.end, withStart(late, '08:00').end], ['23:59', '10:30'])
  // An end before the start is an error to show, not a new length.
  assert.equal(withEnd(when, '08:00').length, 60)
  assert.equal(timesProblem(null, null, null), null)
  assert.equal(timesProblem('2027-01-05', '09:00', '09:01'), null)
  for (const [day, start, end] of [['2027-01-05', '09:00', null], ['2027-01-05', null, '09:00'], [null, '09:00', '10:00'], ['2027-01-05', '09:00', '09:00'], ['2027-01-05', '22:00', '01:00']] as const) assert.ok(timesProblem(day, start, end))
})

test('a new task starts at the next half hour, also late in the evening and for another day', () => {
  const at = (clock: string, viewed?: string) => { const w = suggestWhen(Date.parse('2027-01-05T' + clock + ':00Z'), 'UTC', viewed); return [w.day, w.start, w.end] }
  assert.deepEqual(at('14:07'), ['2027-01-05', '14:30', '15:30'])
  assert.deepEqual(at('14:30'), ['2027-01-05', '15:00', '16:00'])
  assert.deepEqual(at('22:45'), ['2027-01-05', '23:00', '23:59'])
  assert.deepEqual(at('23:10'), ['2027-01-05', '23:30', '23:59'])
  assert.deepEqual(at('23:30'), ['2027-01-06', '09:00', '10:00'])
  assert.deepEqual(at('14:07', '2027-02-01'), ['2027-02-01', '14:30', '15:30'])
  assert.deepEqual(at('23:40', '2027-02-01'), ['2027-02-01', '09:00', '10:00'])
})

test('local hours become the right instant around a clock change', () => {
  const iso = (day: string, clock: string, zone: string) => new Date(localClock(zone)(day, clock)).toISOString().slice(0, 16)
  assert.equal(iso('2027-03-27', '09:00', 'Europe/Paris'), '2027-03-27T08:00')
  assert.equal(iso('2027-03-28', '09:00', 'Europe/Paris'), '2027-03-28T07:00')
  assert.equal(iso('2027-03-28', '00:30', 'Europe/Paris'), '2027-03-27T23:30')
  assert.equal(iso('2027-07-01', '23:30', 'America/New_York'), '2027-07-02T03:30')
  // Twice on the clock: the first one. Skipped: counted from before the change, so never earlier than typed.
  assert.equal(iso('2027-10-31', '02:30', 'Europe/Paris'), '2027-10-31T00:30')
  assert.equal(iso('2027-10-31', '03:00', 'Europe/Paris'), '2027-10-31T02:00')
  assert.equal(iso('2027-11-07', '01:30', 'America/New_York'), '2027-11-07T05:30')
  assert.equal(iso('2027-03-14', '02:30', 'America/New_York'), '2027-03-14T07:30')
  assert.equal(iso('2027-03-14', '03:00', 'America/New_York'), '2027-03-14T07:00')
  assert.equal(iso('2027-03-28', '02:30', 'Europe/Paris'), '2027-03-28T01:30')
  assert.equal(iso('2027-01-05', '00:30', 'Pacific/Kiritimati'), '2027-01-04T10:30')
  assert.equal(iso('0099-01-01', '09:00', 'UTC'), '0099-01-01T09:00')
  assert.equal(iso('0001-01-01', '09:00', 'UTC'), '0001-01-01T09:00')
})

test('times are optional, and both, on a day, in order when given', async () => {
  const { call, times } = setup()
  const plain = await call('POST', '/tasks', { title: 'Quick add', plannedForDate: '2027-01-05' })
  assert.deepEqual([plain.status, ...times(plain.body)], [201, '2027-01-05', null, null])
  const timed = await call('POST', '/tasks', { title: 'Timed', plannedForDate: '2027-01-05', startTime: '09:00', endTime: '10:30' })
  assert.deepEqual([timed.status, ...times(timed.body)], [201, '2027-01-05', '09:00', '10:30'])
  for (const bad of [
    { plannedForDate: '2027-01-05', startTime: '09:00' }, { plannedForDate: '2027-01-05', endTime: '09:00' }, { startTime: '09:00', endTime: '10:00' },
    { plannedForDate: '2027-01-05', startTime: '10:00', endTime: '10:00' }, { plannedForDate: '2027-01-05', startTime: '23:00', endTime: '00:30' },
    { plannedForDate: '2027-01-05', startTime: '9:00', endTime: '10:00' }, { plannedForDate: '2027-01-05', startTime: '09:00', endTime: '24:00' }, { plannedForDate: '2027-01-05', startTime: '09:60', endTime: '10:00' },
  ]) assert.equal((await call('POST', '/tasks', { title: 'Bad', ...bad })).status, 400, JSON.stringify(bad))
  const path = '/tasks/' + timed.body.id
  for (const bad of [{ endTime: '08:00' }, { startTime: null }, { plannedForDate: null, startTime: '09:00', endTime: '10:00' }]) assert.equal((await call('PATCH', path, bad)).status, 400, JSON.stringify(bad))
  assert.deepEqual(times((await call('PATCH', path, { startTime: '08:00' })).body), ['2027-01-05', '08:00', '10:30'])
  assert.deepEqual(times((await call('PATCH', path, { startTime: null, endTime: null })).body), ['2027-01-05', null, null])
})

test('a repeated create with the same key returns the same task, and other hours are a conflict', async () => {
  const { call } = setup()
  const body = { title: 'Once', idempotencyKey: 'ui:11111111-1111-4111-8111-111111111111', plannedForDate: '2027-01-05', startTime: '09:00', endTime: '10:00' }
  const first = await call('POST', '/tasks', body)
  const again = await call('POST', '/tasks', body)
  assert.deepEqual([again.status, again.body.id], [200, first.body.id])
  assert.equal((await call('POST', '/tasks', { ...body, endTime: '11:00' })).status, 409)
})

test('moving a task keeps its hours, and taking its day away clears them', async () => {
  const { db, call, times } = setup()
  const today = (await call('GET', '/today')).body.date as string
  const make = async () => (await call('POST', '/tasks', { title: 'T' + Math.random(), plannedForDate: today, startTime: '09:00', endTime: '10:00' })).body
  const task = await make()
  const moved = await call('PATCH', '/tasks/' + task.id, { plannedForDate: '2027-03-01' })
  assert.deepEqual(times(moved.body), ['2027-03-01', '09:00', '10:00'])
  // A title or status change from a client that knows nothing about hours leaves them alone.
  assert.deepEqual(times((await call('PATCH', '/tasks/' + task.id, { title: 'Renamed' })).body), ['2027-03-01', '09:00', '10:00'])
  assert.deepEqual(times((await call('PATCH', '/tasks/' + task.id, { plannedForDate: null })).body), [null, null, null])
  assert.deepEqual(times((await call('PATCH', '/tasks/' + task.id, { plannedForDate: today })).body), [today, null, null])

  const bulk = async (action: string, extra = {}) => {
    const row = await make()
    const done = await call('POST', '/tasks/bulk', { date: today, operationId: crypto.randomUUID(), changes: [{ id: row.id, revision: row.revision, action, ...extra }] })
    assert.equal(done.status, 200, action)
    const after = (await call('GET', '/tasks/' + row.id)).body
    return { row, after }
  }
  for (const action of ['today', 'evening']) assert.deepEqual(times((await bulk(action)).after), [today, '09:00', '10:00'], action)
  assert.deepEqual(times((await bulk('reschedule', { date: '2099-01-01' })).after), ['2099-01-01', '09:00', '10:00'])
  for (const action of ['someday', 'anytime', 'drop', 'done']) assert.deepEqual(times((await bulk(action)).after), [null, null, null], action)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE planned_for_date IS NULL AND (start_time IS NOT NULL OR end_time IS NOT NULL)').get()!.n, 0)

  // What Undo sends.
  const { row, after } = await bulk('someday')
  const back = await call('PATCH', '/tasks/' + row.id, { revision: after.revision, plannedForDate: row.plannedForDate, startTime: row.startTime, endTime: row.endTime, someday: false })
  assert.deepEqual(times(back.body), [today, '09:00', '10:00'])
})

test('the next occurrence of a repeating task keeps its hours, and without hours it is only due as before', async () => {
  const { db, call } = setup()
  const today = (await call('GET', '/today')).body.date as string
  const next = (title: string) => ({ ...db.prepare("SELECT due_date = planned_for_date AS same, planned_for_date IS NULL AS unplanned, start_time, end_time FROM tasks WHERE title = ? AND status = 'todo'").get(title) })
  for (const [title, hours, finish] of [['Timed', true, 'patch'], ['Plain', false, 'patch'], ['Shut down', true, 'bulk']] as const) {
    const task = (await call('POST', '/tasks', { title, plannedForDate: today, ...(hours ? { startTime: '09:00', endTime: '10:00' } : {}) })).body
    const set = (await call('PATCH', '/tasks/' + task.id, { recurrence: { rule: 'daily' } })).body
    if (finish === 'patch') await call('PATCH', '/tasks/' + task.id, { status: 'done' })
    else await call('POST', '/tasks/bulk', { date: today, operationId: crypto.randomUUID(), changes: [{ id: task.id, revision: set.revision, action: 'done' }] })
    assert.deepEqual(next(title), hours ? { same: 1, unplanned: 0, start_time: '09:00', end_time: '10:00' } : { same: null, unplanned: 1, start_time: null, end_time: null }, title)
  }
})

test('hours left behind without a day never come back', async () => {
  const { db, call, times } = setup()
  const today = (await call('GET', '/today')).body.date as string
  const orphan = async (title: string) => {
    const task = (await call('POST', '/tasks', { title, plannedForDate: today })).body
    const set = (await call('PATCH', '/tasks/' + task.id, { recurrence: { rule: 'daily' } })).body
    // What the release before this one leaves when it takes the day away.
    db.prepare("UPDATE tasks SET planned_for_date=NULL,start_time='09:00',end_time='10:00' WHERE id=?").run(task.id)
    return set
  }
  const a = await orphan('patched')
  assert.deepEqual(times((await call('PATCH', '/tasks/' + a.id, { plannedForDate: today })).body), [today, null, null])
  for (const [action, extra, day] of [['today', {}, today], ['evening', {}, today], ['reschedule', { date: '2099-01-01' }, '2099-01-01']] as const) {
    const b = await orphan(action)
    assert.equal((await call('POST', '/tasks/bulk', { date: today, operationId: crypto.randomUUID(), changes: [{ id: b.id, revision: b.revision, action, ...extra }] })).status, 200)
    assert.deepEqual(times((await call('GET', '/tasks/' + b.id)).body), [day, null, null], action)
  }
  const c = await orphan('picked')
  const picked = await call('POST', '/day-plan', { date: today, operationId: crypto.randomUUID(), revision: 0, picks: [{ id: c.id, revision: c.revision }] })
  assert.equal(picked.status, 200, JSON.stringify(picked.body))
  assert.deepEqual(times((await call('GET', '/tasks/' + c.id)).body), [today, null, null])
  // Finishing it makes the next one without hours, whichever way it is finished.
  const d = await orphan('bulk done'), e = await orphan('patch done'), f = await orphan('timer done')
  await call('POST', '/tasks/bulk', { date: today, operationId: crypto.randomUUID(), changes: [{ id: d.id, revision: d.revision, action: 'done' }] })
  await call('PATCH', '/tasks/' + e.id, { status: 'done' })
  assert.equal((await call('POST', '/timer/start', { taskId: f.id })).status, 201)
  assert.equal((await call('POST', '/timer/stop', { outcome: 'done' })).status, 200)
  for (const title of ['bulk done', 'patch done', 'timer done'])
    assert.deepEqual({ ...db.prepare("SELECT planned_for_date,start_time,end_time FROM tasks WHERE title=? AND status='todo'").get(title) }, { planned_for_date: null, start_time: null, end_time: null }, title)
})

test('the migration keeps existing tasks, and a Worker that does not know the columns still works on it', () => {
  const db = new DatabaseSync(':memory:')
  for (const file of files.filter((f) => f < '0015')) apply(db, file)
  db.exec("INSERT INTO projects (id,name,sort_order,status,created_at,updated_at) VALUES ('p1','P',1,'active',1,1)")
  const old = "INSERT INTO tasks (id,project_id,title,planned_for_date,created_at,updated_at) VALUES (?,'p1','Old','2027-01-05',1,1)"
  db.prepare(old).run('before')
  apply(db, '0015_task_times.sql')
  db.prepare(old).run('after')
  // The release before this one clears a day without knowing about hours.
  db.exec("UPDATE tasks SET start_time='09:00',end_time='10:00' WHERE id='after'")
  db.exec("UPDATE tasks SET planned_for_date=NULL WHERE id='after'")
  assert.deepEqual(db.prepare('SELECT id,start_time FROM tasks ORDER BY id').all().map((r) => ({ ...r })), [{ id: 'after', start_time: '09:00' }, { id: 'before', start_time: null }])
  for (const bad of ["start_time='09:00'", "start_time='10:00',end_time='09:00'", "start_time='9:00',end_time='9:30'", "start_time='24:00',end_time='24:30'"]) assert.throws(() => db.exec(`UPDATE tasks SET ${bad} WHERE id='before'`), /CHECK/, bad)
})
