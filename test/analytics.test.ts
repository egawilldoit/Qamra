import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { addSessionToRhythm, emptyRhythm, sessionSecondsWithin, workWindow } from '../src/domain/analytics.ts'
import { localDate, startOfLocalDay } from '../src/domain/time.ts'
import { analyticsRoutes } from '../src/worker/routes/analytics.ts'
import { moneyRoutes } from '../src/worker/routes/money.ts'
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
  db.exec("UPDATE settings SET planning_zone = 'Africa/Casablanca'")
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
  app.route('/api', analyticsRoutes)
  app.route('/api', moneyRoutes)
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

const ZONE = 'Africa/Casablanca'
const at = (local: string) => {
  // local 'YYYY-MM-DD HH:MM' in Casablanca
  const [date, time] = local.split(' ') as [string, string]
  const [h, m] = time.split(':').map(Number)
  return startOfLocalDay(date, ZONE) + ((h ?? 0) * 60 + (m ?? 0)) * 60_000
}

test('work windows compare with the previous equal period', () => {
  const w = workWindow('7d', '2026-12-29', null)
  assert.deepEqual([w.startDate, w.dayCount, w.previous], ['2026-12-23', 7, { startDate: '2026-12-16', endDate: '2026-12-22' }])
  const y = workWindow('ytd', '2026-12-29', null)
  assert.equal(y.startDate, '2026-01-01')
  assert.equal(y.dayCount, 363)
  assert.equal(y.previous?.endDate, '2025-12-31')
  const a = workWindow('all', '2026-12-29', '2026-03-02')
  assert.equal(a.startDate, '2026-03-02')
  assert.equal(a.previous, null)
})

test('rhythm splits a session across local hours and midnight', () => {
  const m = emptyRhythm()
  const start = at('2026-12-28 23:30')
  addSessionToRhythm(m, { startedAt: start, endedAt: start + 90 * 60_000, durationSeconds: 5400 }, ZONE, 0, Infinity, start)
  // Monday 2026-12-28: 30 min in hour 23. Tuesday: 60 min in hour 0.
  assert.equal(Math.round(m[0]![23]!), 1800)
  assert.equal(Math.round(m[1]![0]!), 3600)
  const from = start
  assert.equal(sessionSecondsWithin({ startedAt: start, endedAt: start + 90 * 60_000, durationSeconds: 5400 }, from, from + 30 * 60_000, start), 1800)
})

test('work analytics aggregates time, projects, tasks, actors and target', async () => {
  const { db, call } = setup()
  const today = localDate(Date.now(), ZONE)
  db.exec("INSERT INTO projects (id, name, status, created_at, updated_at) VALUES ('p_a', 'Alpha', 'active', 0, 0), ('p_b', 'Beta', 'active', 0, 0), ('p_old', 'Old', 'active', 0, 0)")
  db.exec("INSERT INTO tasks (id, project_id, title, status, estimate_minutes, completed_at, created_at, updated_at) VALUES " +
    "('t_a', 'p_a', 'Task A', 'done', 60, " + Date.now() + ", 0, 0), ('t_b', 'p_b', 'Task B', 'blocked', NULL, NULL, 0, 0), ('t_o', 'p_old', 'Old task', 'todo', NULL, NULL, 0, 0)")
  const session = (id: string, task: string, startLocal: string, minutes: number, actor = 'owner') => {
    const s = at(startLocal)
    db.prepare('INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, actor_kind, local_date, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(id, task, s, s + minutes * 60_000, minutes * 60, actor, startLocal.slice(0, 10), s, s)
  }
  session('s1', 't_a', today + ' 09:00', 60)
  session('s2', 't_b', today + ' 11:00', 30)
  session('s3', 't_a', today + ' 14:00', 45, 'agent')
  const old = new Date(Date.parse(today + 'T12:00:00Z') - 40 * 86_400_000).toISOString().slice(0, 10)
  session('s4', 't_o', old + ' 10:00', 20)

  const res = await call('GET', '/api/native/analytics/work?range=7d')
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.totals.totalSeconds, 5400)
  assert.equal(res.body.totals.excludedOtherActorSeconds, 2700)
  assert.equal(res.body.bucket, 'day')
  assert.equal(res.body.series.length, 7)
  assert.equal(res.body.series[6].seconds, 5400)
  assert.deepEqual(res.body.projects.map((p: any) => [p.name, p.seconds]), [['Alpha', 3600], ['Beta', 1800]])
  assert.equal(res.body.tasks.completed, 1)
  assert.equal(res.body.tasks.blockedNow, 1)
  assert.equal(res.body.estimates.taskCount, 1)
  assert.equal(res.body.estimates.actualMinutes, 60)
  assert.equal(res.body.estimates.enoughData, false)
  assert.ok(res.body.staleProjects.some((p: any) => p.name === 'Old' && p.daysSince >= 39))
  const rhythmTotal = res.body.rhythm.flat().reduce((a: number, b: number) => a + b, 0)
  assert.equal(rhythmTotal, 5400)

  const drill = await call('GET', '/api/native/analytics/work?range=7d&projectId=p_a')
  assert.deepEqual(drill.body.drilldown.tasks.map((t: any) => [t.title, t.seconds]), [['Task A', 3600]])

  const target = await call('PUT', '/api/native/analytics/target', { dailyTargetMinutes: 360 })
  assert.equal(target.status, 200)
  const withTarget = await call('GET', '/api/native/analytics/work?range=90d')
  assert.equal(withTarget.body.dailyTargetMinutes, 360)
  assert.equal(withTarget.body.bucket, 'week')
  assert.equal(withTarget.body.series[0].targetSeconds !== null, true)
  assert.equal((await call('GET', '/api/native/analytics/work?range=2d')).status, 400)
})

test('money analytics excludes deleted movements and compares periods only when possible', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 200_000 })
  assert.equal(p.status, 201, JSON.stringify(p.body))
  const add = (body: Record<string, unknown>) => call('POST', '/api/native/money/movements', { periodId: p.body.id, ...body })
  const e1 = await add({ kind: 'expense', amountMinor: 10_000, bookingDate: '2026-12-03', category: 'groceries', needVsWant: 'need' })
  await add({ kind: 'expense', amountMinor: 5_000, bookingDate: '2026-12-04', category: 'fun', needVsWant: 'want' })
  const gone = await add({ kind: 'expense', amountMinor: 7_000, bookingDate: '2026-12-05', category: 'other' })
  await add({ kind: 'income', amountMinor: 50_000, bookingDate: '2026-12-02' })
  await add({ kind: 'savings_transfer', amountMinor: 20_000, bookingDate: '2026-12-06' })
  assert.equal(e1.status, 201, JSON.stringify(e1.body))
  db.prepare('UPDATE personal_expenses SET deleted_at = ? WHERE id = ?').run(Date.now(), gone.body.id)

  const res = await call('GET', '/api/native/analytics/money')
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.totals.spendMinor, 15_000)
  assert.equal(res.body.totals.incomeMinor, 50_000)
  assert.equal(res.body.totals.savingsMinor, 20_000)
  assert.equal(res.body.totals.netCashflowMinor, 15_000)
  assert.equal(res.body.needVsWant.needMinor, 10_000)
  assert.equal(res.body.needVsWant.wantMinor, 5_000)
  assert.equal(res.body.needVsWant.unsetMinor, 0)
  assert.equal(res.body.comparisonAvailable, false)
  assert.equal(res.body.comparison, null)
  assert.equal(res.body.categories.find((c: any) => c.category === 'groceries').spendMinor, 10_000)

  const summary = await call('GET', '/api/native/money/summary')
  if (summary.body.dailyAllowance.available && summary.body.dailyAllowance.allowanceAvailable) {
    assert.equal(res.body.daily.allowanceMinor, summary.body.dailyAllowance.referenceMinor)
  }

  const patched = await call('PATCH', '/api/native/money/movements/' + e1.body.id, { needVsWant: 'want', version: e1.body.version })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  const after = await call('GET', '/api/native/analytics/money')
  assert.equal(after.body.needVsWant.wantMinor, 15_000)

  db.prepare("INSERT INTO money_periods (id, start_date, end_date, currency, timezone, active_date, lifecycle, initialization, version, created_at, updated_at) VALUES ('mp_prev', '2026-11-01', '2026-11-30', 'MAD', 'Africa/Casablanca', '2026-11-30', 'rolled_over', 'initialized', 1, 0, 0)").run()
  const compared = await call('GET', '/api/native/analytics/money?periodId=' + p.body.id)
  assert.equal(compared.body.comparisonAvailable, true)
  assert.equal(compared.body.comparison.periodId, 'mp_prev')
})
