import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import {
  assessMoneyRollover,
  calculateMoneyDailyReference,
  calculateMoneyReserves,
  canonicalDirection,
  defaultCountsInDaily,
  defaultMoneyRolloverRange,
  formatMadMinor,
  parseMadToMinor,
} from '../src/domain/money.ts'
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
  const app = new Hono()
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
    throw error
  })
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

test('money domain math matches EGA House formulas on centime fixtures', () => {
  const reserves = calculateMoneyReserves({
    recordedCashMinor: 500_000,
    unpaidCommitmentsMinor: 100_000,
    savingsTargetMinor: 80_000,
    savingsFundedMinor: 30_000,
    emergencyTargetMinor: 50_000,
    emergencyUsedMinor: 10_000,
  })
  assert.equal(reserves.unfundedSavingsMinor, 50_000)
  assert.equal(reserves.remainingEmergencyMinor, 40_000)
  assert.equal(reserves.safeFlexibleMinor, 500_000 - 100_000 - 50_000 - 40_000)

  const daily = calculateMoneyDailyReference({
    startCashMinor: 500_000,
    startCommitmentsMinor: 100_000,
    startSavingsTargetMinor: 80_000,
    savingsFundedBeforeMinor: 30_000,
    startEmergencyTargetMinor: 50_000,
    emergencyUsedBeforeMinor: 10_000,
    periodEnd: '2026-12-31',
    selectedDate: '2026-12-22', // 10 days inclusive
    dailyIncludedExpenseMinor: 4_550,
    periodLifecycle: 'tracking',
  })
  assert.equal(daily.available, true)
  if (daily.available) {
    assert.equal(daily.daysRemaining, 10)
    assert.equal(daily.safePoolMinor, 310_000)
    assert.equal(daily.referenceMinor, 31_000)
    assert.equal(daily.dailyRemainingMinor, 31_000 - 4_550)
  }

  // Zero days left and incomplete baseline
  assert.deepEqual(
    calculateMoneyDailyReference({
      startCashMinor: null,
      startCommitmentsMinor: 0,
      startSavingsTargetMinor: 0,
      savingsFundedBeforeMinor: 0,
      startEmergencyTargetMinor: 0,
      emergencyUsedBeforeMinor: 0,
      periodEnd: '2026-12-31',
      selectedDate: '2026-12-31',
      dailyIncludedExpenseMinor: 0,
      periodLifecycle: 'tracking',
    }),
    { available: false, reason: 'baseline_incomplete' },
  )

  assert.equal(defaultCountsInDaily('expense', null, 'bills'), false)
  assert.equal(defaultCountsInDaily('expense', null, 'food'), true)
  assert.equal(defaultCountsInDaily('expense', 'fixed', 'food'), false)
  assert.equal(defaultCountsInDaily('expense', 'emergency', 'bills'), true)
  assert.equal(defaultCountsInDaily('savings_transfer', null, null), false)
  assert.equal(canonicalDirection('income'), 'in')
  assert.equal(canonicalDirection('savings_transfer'), 'out')

  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2026-12-01', endDate: '2026-12-31' }), {
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  })
  assert.equal(formatMadMinor(131_950), '1,319.50 MAD')
  assert.equal(parseMadToMinor('45.5'), 4550)
  assert.equal(parseMadToMinor('45.555'), null)

  const ro = assessMoneyRollover({
    modeledClosingCashMinor: 100_000,
    verifiedClosingCashMinor: 95_000,
    differenceAccepted: false,
    pendingOccurrences: [{ id: 'o1', amountMinor: 10_000 }],
    unpaidTreatment: null,
    openingMode: 'verified',
  })
  assert.equal(ro.canProceed, false)
  assert.equal(ro.differenceMinor, -5_000)
  assert.equal(ro.choices.length, 2)
})

test('money API: period, movements, obligations pay/undo, caps, day close and rollover', async () => {
  const { call } = setup()

  const p = await call('POST', '/api/native/money/periods', {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    openingAmountMinor: 500_000,
  })
  assert.equal(p.status, 201)

  // Budget plan & cap
  const bp = await call('PUT', '/api/native/money/budget', {
    periodId: p.body.id,
    savingsTargetMinor: 100_000,
    emergencyTargetMinor: 50_000,
  })
  assert.equal(bp.status, 200)
  const cap = await call('PUT', '/api/native/money/caps', { category: 'food', capMinor: 80_000 })
  assert.equal(cap.status, 200)
  assert.equal(cap.body.caps[0].capMinor, 80_000)

  // Quick expense with idempotency
  const e1 = await call('POST', '/api/native/money/movements', {
    periodId: p.body.id,
    kind: 'expense',
    amountMinor: 4_550,
    bookingDate: '2026-12-01',
    category: 'food',
    itemLabel: 'Lunch',
    idempotencyKey: 'lunch-1',
  })
  assert.equal(e1.status, 201)
  const e1Dup = await call('POST', '/api/native/money/movements', {
    periodId: p.body.id,
    kind: 'expense',
    amountMinor: 4_550,
    bookingDate: '2026-12-01',
    category: 'food',
    idempotencyKey: 'lunch-1',
  })
  assert.equal(e1Dup.status, 200)
  assert.equal(e1Dup.body.id, e1.body.id)

  // Income
  await call('POST', '/api/native/money/movements', {
    periodId: p.body.id,
    kind: 'income',
    amountMinor: 120_000,
    bookingDate: '2026-12-01',
    itemLabel: 'Client',
  })

  // Recurring obligation template -> generates occurrence in current period
  const tpl = await call('POST', '/api/native/money/obligation-templates', {
    description: 'Fiber internet',
    amountMinor: 25_000,
    cadence: 'monthly',
    dueDayOfMonth: 5,
  })
  assert.equal(tpl.status, 201)
  const obs = await call('GET', '/api/native/money/obligations?periodId=' + p.body.id)
  assert.equal(obs.body.obligations.length, 1)
  const obId = obs.body.obligations[0].id

  // Pay obligation -> creates expense & marks paid
  const paid = await call('POST', '/api/native/money/obligations/' + obId + '/pay', { paidDate: '2026-12-01' })
  assert.equal(paid.status, 200)
  assert.equal(paid.body.state, 'paid')
  assert.ok(paid.body.paymentExpenseId)

  // Undo obligation -> reverts to pending & soft-deletes payment expense
  const undone = await call('POST', '/api/native/money/obligations/' + obId + '/undo', {})
  assert.equal(undone.status, 200)
  assert.equal(undone.body.state, 'pending')

  // Summary cash = 500000 + 120000 - 4550 = 615450; unpaid commitments = 25000
  const sum = await call('GET', '/api/native/money/summary?periodId=' + p.body.id + '&date=2026-12-01')
  assert.equal(sum.body.cash.recordedCashMinor, 615_450)
  assert.equal(sum.body.reserves.unpaidCommitmentsMinor, 25_000)
  assert.equal(sum.body.reserves.safeFlexibleMinor, 615_450 - 25_000 - 100_000 - 50_000)
  assert.equal(sum.body.caps[0].spentMinor, 4_550)

  // Day close advances active_date from 2026-12-01 to 2026-12-02
  const dc = await call('POST', '/api/native/money/day-close', {
    periodId: p.body.id,
    closeDate: '2026-12-01',
    note: 'Clean day',
    operationId: 'dc-1',
  })
  assert.equal(dc.status, 201)
  assert.equal(dc.body.activeDateAfter, '2026-12-02')

  // Period rollover carries forward cash & pending obligation and generates template occurrence
  const ro = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id,
    openingMode: 'carry_forward',
    unpaidTreatment: 'carry_forward',
    operationId: 'ro-1',
  })
  assert.equal(ro.status, 201)
  assert.equal(ro.body.openingMinor, 615_450)
  assert.equal(ro.body.carriedCount, 1)
  assert.equal(ro.body.generatedCount, 1)

  const nextSum = await call('GET', '/api/native/money/summary?periodId=' + ro.body.successorPeriodId)
  assert.equal(nextSum.body.period.startDate, '2027-01-01')
  assert.equal(nextSum.body.cash.recordedCashMinor, 615_450)
})
