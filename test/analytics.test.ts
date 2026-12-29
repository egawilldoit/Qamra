import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { addSessionToRhythm, distributeSession, emptyRhythm, sessionSecondsWithin, WORK_RANGES, workWindow } from '../src/domain/analytics.ts'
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


test('API returns every work range and every money period, with or without data', async (t) => {
  const now = Date.parse('2026-12-29T18:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now })
  const { db, call } = setup()
  const sum = (rows: { seconds: number }[]) => rows.reduce((a, r) => a + r.seconds, 0)

  for (const range of WORK_RANGES) {
    const res = await call('GET', '/api/native/analytics/work?range=' + range)
    assert.equal(res.status, 200, range + ': ' + JSON.stringify(res.body))
    assert.equal(res.body.totals.totalSeconds, 0)
  }
  const noMoney = await call('GET', '/api/native/analytics/money')
  assert.equal(noMoney.status, 200)
  assert.equal(noMoney.body.hasPeriod, false)

  db.exec("INSERT INTO projects (id, name, status, created_at, updated_at) VALUES ('p_a', 'Alpha', 'active', 0, 0)")
  db.exec("INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('t_a', 'p_a', 'Task A', 'todo', 0, 0)")
  const insert = (id: string, startLocal: string, minutes: number) => {
    const s = at(startLocal)
    db.prepare('INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, actor_kind, local_date, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(id, 't_a', s, s + minutes * 60_000, minutes * 60, 'owner', startLocal.slice(0, 10), s, s)
  }
  insert('old', '2025-06-01 10:00', 60)
  insert('autumn', '2026-10-20 10:00', 30)
  insert('month', '2026-12-10 10:00', 20)
  // Starts before the seven-day window (2026-12-23) and crosses into it.
  insert('boundary', '2026-12-22 23:30', 60)
  insert('midnight', '2026-12-27 23:15', 90)

  const expected: Record<(typeof WORK_RANGES)[number], number> = {
    '7d': 30 * 60 + 90 * 60,
    '30d': (20 + 60 + 90) * 60,
    '90d': (30 + 20 + 60 + 90) * 60,
    ytd: (30 + 20 + 60 + 90) * 60,
    all: (60 + 30 + 20 + 60 + 90) * 60,
  }
  for (const range of WORK_RANGES) {
    for (const filter of ['', '&projectId=p_a']) {
      const res = await call('GET', '/api/native/analytics/work?range=' + range + filter)
      assert.equal(res.status, 200, range + ': ' + JSON.stringify(res.body))
      assert.equal(res.body.range, range)
      assert.equal(res.body.totals.totalSeconds, expected[range], range)
      assert.equal(sum(res.body.series), expected[range], range + ' series')
      assert.equal(res.body.rhythm.flat().reduce((a: number, b: number) => a + b, 0), expected[range], range + ' rhythm')
      if (filter) assert.equal(sum(res.body.drilldown.tasks), expected[range])
      if (range === '7d') {
        assert.equal(res.body.series[0].key, '2026-12-23')
        assert.equal(res.body.series[0].seconds, 1800)
        assert.equal(res.body.series.find((d: any) => d.key === '2026-12-27').seconds, 2700)
        assert.equal(res.body.series.find((d: any) => d.key === '2026-12-28').seconds, 2700)
        assert.equal(res.body.totals.previousSeconds, 1800)
      }
    }
  }
  const defaults = await call('GET', '/api/native/analytics/work')
  assert.equal(defaults.status, 200)
  assert.equal(defaults.body.range, '30d')

  db.exec("INSERT INTO money_periods (id, start_date, end_date, currency, timezone, active_date, lifecycle, initialization, version, created_at, updated_at) VALUES " +
    "('mp_oct', '2026-10-01', '2026-10-31', 'MAD', 'Africa/Casablanca', '2026-10-31', 'ended', 'initialized', 1, 0, 0), " +
    "('mp_nov', '2026-11-01', '2026-11-30', 'MAD', 'Africa/Casablanca', '2026-11-30', 'rolled_over', 'initialized', 1, 0, 0)")
  const current = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 200_000 })
  assert.equal(current.status, 201, JSON.stringify(current.body))

  const periods: [string, string][] = [['mp_oct', '2026-10-03'], ['mp_nov', '2026-11-03'], [current.body.id, '2026-12-03']]
  for (const [i, [id, date]] of periods.entries()) {
    for (const [suffix, amount, counts] of [['daily', 1000 * (i + 1), 1], ['fixed', 50000, 0]] as const) {
      const key = 'ex_' + suffix + '_' + i
      db.prepare("INSERT INTO personal_expenses (id, kind, direction, booking_date, amount_minor, period_id, counts_in_daily, category, idempotency_key, create_fingerprint, created_at, updated_at) VALUES (?, 'expense', 'out', ?, ?, ?, ?, 'other', ?, ?, 0, 0)")
        .run(key, date, amount, id, counts, key, key)
    }
  }
  for (const [i, [id, date]] of periods.entries()) {
    const res = await call('GET', '/api/native/analytics/money?periodId=' + encodeURIComponent(id))
    assert.equal(res.status, 200, id + ': ' + JSON.stringify(res.body))
    assert.equal(res.body.period.id, id)
    assert.equal(res.body.totals.spendMinor, 1000 * (i + 1) + 50000)
    const day = res.body.daily.days.find((d: any) => d.date === date)
    assert.equal(day.spendMinor, 1000 * (i + 1) + 50000)
    assert.equal(day.dailySpendMinor, 1000 * (i + 1))
  }
  const active = await call('GET', '/api/native/analytics/money')
  assert.equal(active.status, 200, JSON.stringify(active.body))
  assert.equal(active.body.period.id, current.body.id)
  assert.equal((await call('GET', '/api/native/analytics/money?periodId=missing')).status, 404)
})

test('rhythm splits short sessions near hour boundaries, long sessions and clock changes', () => {
  const utc = (s: string) => Date.parse(s)
  const total = (m: number[][]) => Math.round(m.flat().reduce((a, b) => a + b, 0))

  const short = emptyRhythm()
  const a = utc('2026-12-28T09:59:00Z')
  addSessionToRhythm(short, { startedAt: a, endedAt: a + 120_000, durationSeconds: 120 }, 'UTC', 0, Infinity, a)
  assert.equal(short[0]![9], 60)
  assert.equal(short[0]![10], 60)

  const nearMidnight = emptyRhythm()
  const b = utc('2026-12-28T23:59:30Z')
  addSessionToRhythm(nearMidnight, { startedAt: b, endedAt: b + 60_000, durationSeconds: 60 }, 'UTC', 0, Infinity, b)
  assert.equal(nearMidnight[0]![23], 30)
  assert.equal(nearMidnight[1]![0], 30)

  const start = utc('2025-01-01T00:00:00Z')
  const end = start + 450 * 86_400_000
  const long = emptyRhythm()
  const session = { startedAt: start, endedAt: end, durationSeconds: 450 * 86_400 }
  const days = distributeSession(long, session, 'Europe/Paris', 0, Infinity, end, 450 * 86_400)
  assert.equal(total(long), 450 * 86_400)
  assert.equal([...days.values()].reduce((x, y) => x + y, 0), 450 * 86_400)
  assert.equal(days.get('2025-03-30'), 23 * 3600)
  assert.equal(days.get('2025-10-26'), 25 * 3600)
  assert.ok(days.has(localDate(end - 1, 'Europe/Paris')))

  // Europe/Paris spring forward and fall back, both on Sunday.
  const spring = emptyRhythm()
  const f = utc('2025-03-30T00:30:00Z')
  addSessionToRhythm(spring, { startedAt: f, endedAt: f + 3_600_000, durationSeconds: 3600 }, 'Europe/Paris', 0, Infinity, f)
  assert.equal(spring[6]![1], 1800)
  assert.equal(spring[6]![2], 0)
  assert.equal(spring[6]![3], 1800)

  const fall = emptyRhythm()
  const g = utc('2025-10-26T00:30:00Z')
  addSessionToRhythm(fall, { startedAt: g, endedAt: g + 3_600_000, durationSeconds: 3600 }, 'Europe/Paris', 0, Infinity, g)
  assert.equal(fall[6]![2], 3600)

  const half = emptyRhythm()
  const h = utc('2026-12-28T04:29:00Z') // 09:59 in India
  addSessionToRhythm(half, { startedAt: h, endedAt: h + 120_000, durationSeconds: 120 }, 'Asia/Kolkata', 0, Infinity, h)
  assert.equal(half[0]![9], 60)
  assert.equal(half[0]![10], 60)
})

test('daily split keeps a stored duration that differs from elapsed time', () => {
  const s = at('2026-12-28 23:30')
  const days = distributeSession(emptyRhythm(), { startedAt: s, endedAt: s + 60 * 60_000, durationSeconds: 1801 }, ZONE, 0, Infinity, s, 1801)
  assert.equal(days.size, 2)
  assert.equal([...days.values()].reduce((x, y) => x + y, 0), 1801)
})
