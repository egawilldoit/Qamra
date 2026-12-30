import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { nativeRoutes } from '../src/worker/routes/native.ts'
import { timerRoutes } from '../src/worker/routes/timer.ts'
import { ApiError } from '../src/worker/errors.ts'
import {
  buildRecurrence,
  firstRecurrenceDateAfter,
  nextRecurrenceDateFromAnchor,
  parseRecurrence,
  planNextOccurrence,
} from '../src/worker/recurrence.ts'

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
  app.route('/api', timerRoutes)
  const env = { DB: d1(db) }
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request('http://qamra.test' + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(JSON.stringify(body))) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env)
    return { status: response.status, body: (await response.json()) as any }
  }
  return { db, call }
}

const imported = (rule: string, anchorDate: string, nextOccurrenceDate: string, timezone = 'Africa/Casablanca') =>
  JSON.stringify({ rule, anchorDate, timezone, nextOccurrenceDate })

function seed(db: DatabaseSync, id: string, recurrence: string | null, extra: Record<string, string | null> = {}) {
  db.prepare(
    "INSERT OR IGNORE INTO projects (id, name, sort_order, status, is_inbox, created_at, updated_at) VALUES ('p_inbox', 'Inbox', 0, 'active', 1, 0, 0)",
  ).run()
  db.prepare(
    "INSERT INTO tasks (id, project_id, title, status, priority, due_date, planned_for_date, recurrence, created_at, updated_at) VALUES (?, 'p_inbox', ?, 'todo', 'high', ?, ?, ?, 0, 0)",
  ).run(id, extra.title ?? 'Review', extra.due ?? null, extra.planned ?? null, recurrence)
}

const tasksTitled = (db: DatabaseSync, title = 'Review') =>
  db.prepare('SELECT id, status, due_date, planned_for_date, priority, recurrence FROM tasks WHERE title = ? ORDER BY created_at, id').all(title) as any[]

test('recurrence dates follow EGA rules', () => {
  assert.equal(nextRecurrenceDateFromAnchor('daily', '2026-12-31', '2026-12-31'), '2027-01-01')
  assert.equal(nextRecurrenceDateFromAnchor('weekdays', '2026-12-31', '2026-12-31'), '2027-01-01') // Thursday
  assert.equal(nextRecurrenceDateFromAnchor('weekdays', '2027-01-01', '2027-01-01'), '2027-01-04') // Friday -> Monday
  assert.equal(nextRecurrenceDateFromAnchor('weekly:monday', '2026-12-28', '2026-12-07'), '2027-01-04')
  assert.equal(nextRecurrenceDateFromAnchor('weekly:monday', '2026-12-30', '2026-12-07'), '2027-01-04')
  assert.equal(nextRecurrenceDateFromAnchor('monthly:day-of-month', '2027-01-31', '2027-01-31'), '2027-02-28')
  assert.equal(nextRecurrenceDateFromAnchor('monthly:day-of-month', '2027-02-28', '2027-01-31'), '2027-03-31')
  assert.deepEqual(buildRecurrence('weekly:monday', '2026-12-07', 'Africa/Casablanca'), {
    rule: 'weekly:monday', anchorDate: '2026-12-07', timezone: 'Africa/Casablanca', nextOccurrenceDate: '2026-12-14',
  })
  assert.equal(parseRecurrence('{"rule":"yearly"}'), null)
  assert.equal(parseRecurrence('not json'), null)
})

test('next occurrence is the first date after the completion day in the recurrence timezone', () => {
  const weekly = parseRecurrence(imported('weekly:monday', '2026-12-07', '2026-12-28'))!
  // Completed Monday 2026-12-28 10:00 Casablanca: next Monday.
  assert.equal(firstRecurrenceDateAfter(weekly, Date.parse('2026-12-28T09:00:00Z')), '2027-01-04')
  // Completed late, weeks after the stored next date: skip missed occurrences.
  assert.equal(firstRecurrenceDateAfter(weekly, Date.parse('2027-01-20T09:00:00Z')), '2027-01-25')

  const daily = parseRecurrence(imported('daily', '2026-12-01', '2026-12-30', 'America/Los_Angeles'))!
  // 2026-12-31T03:00Z is still 2026-12-30 in Los Angeles, so the next day is 2026-12-31.
  assert.equal(firstRecurrenceDateAfter(daily, Date.parse('2026-12-31T03:00:00Z')), '2026-12-31')
  const tokyo = parseRecurrence(imported('daily', '2026-12-01', '2026-12-30', 'Asia/Tokyo'))!
  // 2026-12-30T16:00Z is already 2026-12-31 in Tokyo, so the next day is 2027-01-01.
  assert.equal(firstRecurrenceDateAfter(tokyo, Date.parse('2026-12-30T16:00:00Z')), '2027-01-01')

  const plan = planNextOccurrence(imported('daily', '2026-12-01', '2026-12-30'), Date.parse('2026-12-30T12:00:00Z'))!
  assert.equal(plan.generationDate, '2026-12-31')
  assert.equal(JSON.parse(plan.nextJson).nextOccurrenceDate, '2027-01-01')
  assert.equal(planNextOccurrence(plan.completedJson, Date.parse('2026-12-30T12:00:00Z')), null)
})

test('completing a recurring task creates the next occurrence once, like EGA', async () => {
  const { db, call } = setup()
  seed(db, 't1', imported('daily', '2026-12-01', '2020-01-01'), { planned: '2020-01-01' })
  const done = await call('PATCH', '/api/native/tasks/t1', { status: 'done', revision: 1 })
  assert.equal(done.status, 200)
  let rows = tasksTitled(db)
  assert.equal(rows.length, 2)
  const next = rows.find((r) => r.id !== 't1')
  assert.equal(next.status, 'todo')
  assert.equal(next.priority, 'high')
  assert.equal(next.planned_for_date, null)
  assert.match(next.due_date, /^\d{4}-\d{2}-\d{2}$/)
  assert.ok(next.due_date > '2020-01-01')
  const nextRec = JSON.parse(next.recurrence)
  assert.equal(nextRec.rule, 'daily')
  assert.ok(nextRec.nextOccurrenceDate > next.due_date)
  assert.equal(nextRec.lastGeneratedAt, undefined)
  assert.ok(JSON.parse(rows.find((r) => r.id === 't1').recurrence).lastGeneratedAt)

  // Completing again (same status) does not create another task.
  const again = await call('PATCH', '/api/native/tasks/t1', { status: 'done' })
  assert.equal(again.status, 200)
  // Reopening and completing again does not create another task either.
  await call('PATCH', '/api/native/tasks/t1', { status: 'todo' })
  await call('PATCH', '/api/native/tasks/t1', { status: 'done' })
  rows = tasksTitled(db)
  assert.equal(rows.length, 2)

  // A stale revision is rejected and creates nothing.
  const stale = await call('PATCH', '/api/native/tasks/' + next.id, { status: 'done', revision: 99 })
  assert.equal(stale.status, 409)
  assert.equal(tasksTitled(db).length, 2)

  // Completing the generated task continues the chain.
  const chain = await call('PATCH', '/api/native/tasks/' + next.id, { status: 'done' })
  assert.equal(chain.status, 200)
  assert.equal(tasksTitled(db).length, 3)
})

test('an existing matching task is not duplicated', async () => {
  const { db, call } = setup()
  seed(db, 't1', imported('daily', '2026-12-01', '2020-01-01'))
  const done = await call('PATCH', '/api/native/tasks/t1', { status: 'done' })
  assert.equal(done.status, 200)
  const generated = tasksTitled(db).find((r) => r.id !== 't1')
  // Another open task already sits on the date the next completion would generate.
  const following = JSON.parse(generated.recurrence).nextOccurrenceDate
  seed(db, 'twin', null, { due: following })
  await call('PATCH', '/api/native/tasks/' + generated.id, { status: 'done' })
  assert.equal(tasksTitled(db).length, 3)
  assert.ok(JSON.parse(tasksTitled(db).find((r) => r.id === generated.id).recurrence).lastGeneratedAt)
})

test('recurrence can be set, changed and removed from the task', async () => {
  const { db, call } = setup()
  seed(db, 't1', null, { planned: '2026-12-07' })
  const set = await call('PATCH', '/api/native/tasks/t1', { recurrence: { rule: 'weekly:monday' } })
  assert.equal(set.status, 200)
  assert.deepEqual(set.body.recurrence, {
    rule: 'weekly:monday', anchorDate: '2026-12-07', timezone: set.body.recurrence.timezone, nextOccurrenceDate: '2026-12-14',
  })
  const changed = await call('PATCH', '/api/native/tasks/t1', { recurrence: { rule: 'monthly:day-of-month' } })
  assert.equal(changed.body.recurrence.rule, 'monthly:day-of-month')
  assert.equal(changed.body.recurrence.nextOccurrenceDate, '2027-01-07')
  const bad = await call('PATCH', '/api/native/tasks/t1', { recurrence: { rule: 'yearly' } })
  assert.equal(bad.status, 400)
  const removed = await call('PATCH', '/api/native/tasks/t1', { recurrence: null })
  assert.equal(removed.body.recurrence, null)
  await call('PATCH', '/api/native/tasks/t1', { status: 'done' })
  assert.equal(tasksTitled(db).length, 1)
})

test('stopping a timer as done creates the next occurrence', async () => {
  const { db, call } = setup()
  seed(db, 't1', imported('weekdays', '2026-12-01', '2026-12-02'))
  const started = await call('POST', '/api/native/timer/start', { taskId: 't1' })
  assert.equal(started.status, 201)
  const stopped = await call('POST', '/api/native/timer/stop', { outcome: 'done' })
  assert.equal(stopped.status, 200)
  const rows = tasksTitled(db)
  assert.equal(rows.length, 2)
  assert.equal(rows.find((r) => r.id === 't1').status, 'done')
  const again = await call('POST', '/api/native/timer/stop', { outcome: 'done' })
  assert.equal(again.status, 404)
  assert.equal(tasksTitled(db).length, 2)
})
