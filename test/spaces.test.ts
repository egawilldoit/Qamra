import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { routeTitle, spaceForRoute } from '../src/ui/lib/spaces.ts'
import { ApiError } from '../src/worker/errors.ts'
import { nativeRoutes } from '../src/worker/routes/native.ts'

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
  db.exec("UPDATE settings SET planning_zone = 'Africa/Casablanca'")
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
  app.route('/api', nativeRoutes)
  const env = { DB: d1(db) }
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(
      'http://qamra.test' + path,
      {
        method,
        headers:
          body === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': String(JSON.stringify(body).length) },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    )
    return { status: response.status, body: (await response.json()) as any }
  }
  return { db, call }
}

test('space routing maps Work, Money, Agents, and shared pages accurately', () => {
  assert.equal(spaceForRoute('/'), 'work')
  assert.equal(spaceForRoute('/today'), 'work')
  assert.equal(spaceForRoute('/inbox'), 'work')
  assert.equal(spaceForRoute('/projects/p1'), 'work')
  assert.equal(spaceForRoute('/analytics'), 'work')
  assert.equal(spaceForRoute('/analytics', 'work'), 'work')
  assert.equal(spaceForRoute('/analytics', 'money'), 'money')
  assert.equal(spaceForRoute('/money'), 'money')
  assert.equal(spaceForRoute('/agents'), 'agents')
  assert.equal(spaceForRoute('/needs-me'), 'agents')
  assert.equal(spaceForRoute('/bots'), 'agents')
  assert.equal(spaceForRoute('/items/abc'), 'agents')
  assert.equal(spaceForRoute('/settings'), null)
  assert.equal(spaceForRoute('/activity'), null)

  assert.equal(routeTitle('/'), 'Today')
  assert.equal(routeTitle('/money', { section: 'obligations' }), 'Bills')
  assert.equal(routeTitle('/analytics', { tab: 'money' }), 'Money analytics')
  assert.equal(routeTitle('/analytics', { tab: 'work' }), 'Work analytics')
})

test('native task views, search, pagination, and counts work cleanly', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T12:00:00Z') })
  const { db, call } = setup()

  const proj = await call('POST', '/api/native/projects', { name: 'Qamra' })
  assert.equal(proj.status, 201)
  const pid = proj.body.id

  // Inbox task (no projectId defaults to Inbox)
  const tInbox = await call('POST', '/api/native/tasks', { title: 'Sort receipts' })
  assert.equal(tInbox.status, 201)

  // Today planned task
  const tToday = await call('POST', '/api/native/tasks', { title: 'Ship redesign', projectId: pid, plannedForDate: '2026-12-29', priority: 'high' })
  assert.equal(tToday.status, 201)

  // Upcoming task
  const tUp = await call('POST', '/api/native/tasks', { title: 'Prepare January budget', projectId: pid, plannedForDate: '2027-01-03' })
  assert.equal(tUp.status, 201)

  // Anytime task (unscheduled in project)
  const tAny = await call('POST', '/api/native/tasks', { title: 'Clean up old notes', projectId: pid })
  assert.equal(tAny.status, 201)

  // Blocked task
  const tBlock = await call('POST', '/api/native/tasks', { title: 'Wait for DNS propagation', projectId: pid, status: 'blocked' })
  assert.equal(tBlock.status, 201)

  // Done task
  const tDone = await call('POST', '/api/native/tasks', { title: 'Merge analytics PR', projectId: pid, status: 'done' })
  assert.equal(tDone.status, 201)

  // Tracked time for today
  db.prepare("INSERT INTO time_daily (local_date, project_id, total_seconds, session_count, updated_at) VALUES ('2026-12-29', ?, 5400, 2, 0)").run(pid)

  const counts = await call('GET', '/api/native/tasks/counts')
  assert.equal(counts.status, 200)
  assert.equal(counts.body.inbox, 1)
  assert.equal(counts.body.today, 1)
  assert.equal(counts.body.upcoming, 1)
  assert.equal(counts.body.anytime, 1) // only unscheduled Clean up old notes; Today is disjoint
  assert.equal(counts.body.blocked, 1)
  assert.equal(counts.body.done, 1)
  assert.equal(counts.body.todayTrackedSeconds, 5400)

  const inbox = await call('GET', '/api/native/tasks?view=inbox')
  assert.equal(inbox.body.total, 1)
  assert.equal(inbox.body.data[0].title, 'Sort receipts')

  const upcoming = await call('GET', '/api/native/tasks?view=upcoming')
  assert.equal(upcoming.body.total, 1)
  assert.equal(upcoming.body.data[0].title, 'Prepare January budget')

  const blocked = await call('GET', '/api/native/tasks?view=blocked')
  assert.equal(blocked.body.total, 1)
  assert.equal(blocked.body.data[0].title, 'Wait for DNS propagation')

  const done = await call('GET', '/api/native/tasks?view=done')
  assert.equal(done.body.total, 1)
  assert.equal(done.body.data[0].title, 'Merge analytics PR')

  // Search filter
  const searchRes = await call('GET', '/api/native/tasks?view=all_open&q=budget')
  assert.equal(searchRes.body.total, 1)
  assert.equal(searchRes.body.data[0].title, 'Prepare January budget')

  // Pagination across all_open (5 open tasks)
  const page1 = await call('GET', '/api/native/tasks?view=all_open&limit=2&offset=0')
  assert.equal(page1.body.total, 5)
  assert.equal(page1.body.data.length, 2)
  assert.equal(page1.body.hasMore, true)
  assert.equal(page1.body.nextOffset, 2)

  const page2 = await call('GET', '/api/native/tasks?view=all_open&limit=2&offset=2')
  assert.equal(page2.body.data.length, 2)
  assert.equal(page2.body.hasMore, true)
  assert.equal(page2.body.nextOffset, 4)

  const page3 = await call('GET', '/api/native/tasks?view=all_open&limit=2&offset=4')
  assert.equal(page3.body.data.length, 1)
  assert.equal(page3.body.hasMore, false)
  assert.equal(page3.body.nextOffset, null)
})

test('/completed belongs to Agents and keeps its own title', () => {
  assert.equal(spaceForRoute('/completed'), 'agents')
  assert.equal(routeTitle('/completed'), 'Completed')
  assert.equal(spaceForRoute('/done'), 'work')
  assert.equal(routeTitle('/done'), 'Done')
})

test('task search matches a literal backslash', async () => {
  const { call } = setup()
  const slash = await call('POST', '/api/native/tasks', { title: 'Fix path\\file lookup' })
  assert.equal(slash.status, 201)
  const other = await call('POST', '/api/native/tasks', { title: 'Fix pathXfile lookup' })
  assert.equal(other.status, 201)

  const found = await call('GET', '/api/native/tasks?view=all_open&q=' + encodeURIComponent('path\\file'))
  assert.equal(found.status, 200)
  assert.equal(found.body.total, 1)
  assert.equal(found.body.data[0].title, 'Fix path\\file lookup')

  const percent = await call('POST', '/api/native/tasks', { title: 'Reach 100% coverage' })
  assert.equal(percent.status, 201)
  const pct = await call('GET', '/api/native/tasks?view=all_open&q=' + encodeURIComponent('100%'))
  assert.equal(pct.body.total, 1)
})
