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
  MONEY_CATEGORIES,
  defaultMoneyRolloverRange,
  formatMadMinor,
  isMoneyCategory,
  moneyCategoryLabel,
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
  assert.equal(defaultCountsInDaily('expense', null, 'eating_out'), true)
  assert.equal(defaultCountsInDaily('expense', 'fixed', 'eating_out'), false)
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

test('money API: period, movements, obligations pay/undo, caps, day close and rollover', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T12:00:00Z') })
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
  const cap = await call('PUT', '/api/native/money/caps', { category: 'eating_out', capMinor: 80_000 })
  assert.equal(cap.status, 200)
  assert.equal(cap.body.caps[0].capMinor, 80_000)

  // Quick expense with idempotency
  const e1 = await call('POST', '/api/native/money/movements', {
    periodId: p.body.id,
    kind: 'expense',
    amountMinor: 4_550,
    bookingDate: '2026-12-01',
    category: 'eating_out',
    itemLabel: 'Lunch',
    idempotencyKey: 'lunch-1',
  })
  assert.equal(e1.status, 201)
  const e1Dup = await call('POST', '/api/native/money/movements', {
    periodId: p.body.id,
    kind: 'expense',
    amountMinor: 4_550,
    bookingDate: '2026-12-01',
    category: 'eating_out',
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
  // Dec 1 is earlier than the active date (today, Dec 29), so recording it does not move the active date backward.
  assert.equal(dc.body.activeDateAfter, p.body.activeDate)

  // Period rollover carries forward cash & pending obligation and generates template occurrence
  const ro = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id,
    openingMode: 'carry_forward',
    unpaidTreatment: 'carry_forward',
    operationId: 'ro-1',
  })
  assert.equal(ro.status, 201)
  assert.equal(ro.body.openingMinor, 615_450)
  // Template-backed unpaid bills are regenerated by their template, not carried (EGA House rule).
  assert.equal(ro.body.carriedCount, 0)
  assert.equal(ro.body.generatedCount, 1)

  const nextSum = await call('GET', '/api/native/money/summary?periodId=' + ro.body.successorPeriodId)
  assert.equal(nextSum.body.period.startDate, '2027-01-01')
  assert.equal(nextSum.body.cash.recordedCashMinor, 615_450)
})

test('money categories are exactly the EGA House taxonomy with readable labels', () => {
  assert.deepEqual([...MONEY_CATEGORIES], [
    'coffee', 'groceries', 'eating_out', 'transport', 'bills', 'subscriptions', 'household',
    'health', 'other', 'daily_usage', 'personal_care', 'work_tools', 'fun', 'emergency',
  ])
  for (const invented of ['food', 'shopping', 'entertainment', 'education', 'family', 'personal']) {
    assert.equal(isMoneyCategory(invented), false)
  }
  assert.equal(moneyCategoryLabel('eating_out'), 'Eating out')
  assert.equal(moneyCategoryLabel('work_tools'), 'Work tools')
  assert.equal(moneyCategoryLabel('legacy_snack'), 'Legacy snack')
})

test('defaultMoneyRolloverRange matches EGA House for whole months and custom spans', () => {
  // Whole calendar month -> next whole month.
  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2026-12-01', endDate: '2026-12-31' }), { startDate: '2027-01-01', endDate: '2027-01-31' })
  // Two whole months -> the next two whole months (the old rule stopped after one).
  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2026-11-01', endDate: '2026-12-31' }), { startDate: '2027-01-01', endDate: '2027-02-28' })
  // February across a leap year.
  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2027-12-01', endDate: '2028-01-31' }), { startDate: '2028-02-01', endDate: '2028-03-31' })
  // Not a whole-month span but the successor starts on the 1st: keep the day count (15 days).
  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2026-12-18', endDate: '2027-01-01' }), { startDate: '2027-01-02', endDate: '2027-01-16' })
  // Mid-month span keeps its length.
  assert.deepEqual(defaultMoneyRolloverRange({ startDate: '2026-12-05', endDate: '2026-12-14' }), { startDate: '2026-12-15', endDate: '2026-12-24' })
})

test('money API: categories are validated on new writes, imported categories stay editable', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 100_000 })
  assert.equal(p.status, 201)

  const bad = await call('POST', '/api/native/money/movements', { periodId: p.body.id, kind: 'expense', amountMinor: 1_000, category: 'food' })
  assert.equal(bad.status, 400)
  const badCap = await call('PUT', '/api/native/money/caps', { category: 'shopping', capMinor: 5_000 })
  assert.equal(badCap.status, 400)
  const badBill = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Gym', amountMinor: 5_000, category: 'personal' })
  assert.equal(badBill.status, 400)
  const badKind = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Gym', amountMinor: 5_000, kind: 'loan' })
  assert.equal(badKind.status, 400)
  const incomeCat = await call('POST', '/api/native/money/movements', { periodId: p.body.id, kind: 'income', amountMinor: 1_000, category: 'groceries' })
  assert.equal(incomeCat.status, 400)

  const ok = await call('POST', '/api/native/money/movements', { periodId: p.body.id, kind: 'expense', amountMinor: 2_500, bookingDate: '2026-12-03', category: 'eating_out', itemLabel: 'Lunch' })
  assert.equal(ok.status, 201)

  // Edit amount, category, label, date and note through PATCH.
  const edited = await call('PATCH', '/api/native/money/movements/' + ok.body.id, {
    amountMinor: 3_000, category: 'groceries', itemLabel: 'Market', bookingDate: '2026-12-04', note: 'weekly', version: ok.body.version,
  })
  assert.equal(edited.status, 200)
  assert.equal(edited.body.amountMinor, 3_000)
  assert.equal(edited.body.category, 'groceries')
  assert.equal(edited.body.itemLabel, 'Market')
  assert.equal(edited.body.bookingDate, '2026-12-04')
  assert.equal(edited.body.note, 'weekly')
  const badEdit = await call('PATCH', '/api/native/money/movements/' + ok.body.id, { category: 'entertainment' })
  assert.equal(badEdit.status, 400)

  // An imported row with a category outside the EGA list keeps it when other fields change.
  db.prepare("UPDATE personal_expenses SET category = 'food' WHERE id = ?").run(ok.body.id)
  const keep = await call('PATCH', '/api/native/money/movements/' + ok.body.id, { category: 'food', note: 'kept' })
  assert.equal(keep.status, 200)
  assert.equal(keep.body.category, 'food')
  const list = await call('GET', '/api/native/money/movements?periodId=' + p.body.id)
  assert.ok(list.body.data.some((m: { category: string | null }) => m.category === 'food'))
})

test('money API: rollover stores EGA enum values and cancels carried source bills', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 100_000 })
  const bill = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Internet', amountMinor: 25_000, dueDate: '2026-12-10' })
  assert.equal(bill.status, 201)
  const ro = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id,
    openingMode: 'verified_source',
    verifiedOpeningMinor: 90_000,
    differenceAccepted: true,
    unpaidTreatment: 'carry_forward',
    operationId: 'ro-verified',
  })
  assert.equal(ro.status, 201, JSON.stringify(ro.body))
  const row = db.prepare('SELECT opening_mode, unpaid_treatment FROM money_period_rollovers WHERE id = ?').get(ro.body.rolloverId) as { opening_mode: string; unpaid_treatment: string }
  assert.equal(row.opening_mode, 'verified_source')
  assert.equal(row.unpaid_treatment, 'carry_forward')
  const successor = db.prepare('SELECT initialization, active_date, start_date, end_date FROM money_periods WHERE id = ?').get(ro.body.successorPeriodId) as { initialization: string; active_date: string; start_date: string; end_date: string }
  assert.equal(successor.initialization, 'reconciled')
  assert.equal(successor.active_date, successor.start_date)
  assert.equal(successor.start_date, '2027-01-01')
  assert.equal(successor.end_date, '2027-01-31')
  const source = db.prepare('SELECT state FROM money_obligations WHERE id = ?').get(bill.body.id) as { state: string }
  assert.equal(source.state, 'cancelled')
  const carried = db.prepare("SELECT description, due_date, state FROM money_obligations WHERE period_start = '2027-01-01'").all() as { description: string; due_date: string | null; state: string }[]
  assert.equal(carried.length, 1)
  assert.equal(carried[0]!.description, 'Internet')
  assert.equal(carried[0]!.due_date, '2027-01-10')
})

test('money API: rollover rejects overlap and missing verified amount, and generates non-monthly templates', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 100_000 })
  assert.equal(p.status, 201)

  const overlap = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id, startDate: '2026-12-15', endDate: '2027-01-15', openingMode: 'carry_forward', unpaidTreatment: 'carry_forward', operationId: 'ro-overlap',
  })
  assert.equal(overlap.status, 400, JSON.stringify(overlap.body))

  const missing = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id, openingMode: 'verified_source', differenceAccepted: true, unpaidTreatment: 'carry_forward', operationId: 'ro-missing',
  })
  assert.equal(missing.status, 400, JSON.stringify(missing.body))
  assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM money_periods').get() as { n: number }).n), 1)

  const quarterly = await call('POST', '/api/native/money/obligation-templates', {
    periodId: p.body.id, description: 'Quarterly tax', amountMinor: 30_000, cadence: 'quarterly', dueDayOfMonth: 15, startDate: '2026-10-01',
  })
  assert.equal(quarterly.status, 201, JSON.stringify(quarterly.body))
  const weekly = await call('POST', '/api/native/money/obligation-templates', {
    periodId: p.body.id, description: 'Weekly market', amountMinor: 5_000, cadence: 'weekly', dueWeekday: 3, startDate: '2026-12-01',
  })
  assert.equal(weekly.status, 201, JSON.stringify(weekly.body))

  const ro = await call('POST', '/api/native/money/rollover', {
    sourcePeriodId: p.body.id, openingMode: 'carry_forward', unpaidTreatment: 'carry_forward', operationId: 'ro-cadence',
  })
  assert.equal(ro.status, 201, JSON.stringify(ro.body))
  const generated = db.prepare("SELECT description, period_start FROM money_obligations WHERE template_id IS NOT NULL AND period_start >= '2027-01-01' ORDER BY description, period_start").all() as { description: string; period_start: string }[]
  assert.equal(generated.filter((g) => g.description === 'Quarterly tax').length, 1)
  assert.equal(generated.filter((g) => g.description === 'Weekly market').length, 4)
})

test('money API: booking dates stay in the period, opening movements are refused, linked payments cannot be deleted', async () => {
  const { db, call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 100_000 })
  const outside = await call('POST', '/api/native/money/movements', { periodId: p.body.id, kind: 'expense', amountMinor: 1_000, bookingDate: '2027-01-02', category: 'groceries' })
  assert.equal(outside.status, 400, JSON.stringify(outside.body))
  const opening = await call('POST', '/api/native/money/movements', { periodId: p.body.id, kind: 'opening', amountMinor: 1_000, bookingDate: '2026-12-02' })
  assert.equal(opening.status, 400, JSON.stringify(opening.body))

  const bill = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Water', amountMinor: 8_000, dueDate: '2026-12-10' })
  const paid = await call('POST', '/api/native/money/obligations/' + bill.body.id + '/pay', { version: bill.body.version, paidDate: '2026-12-10' })
  assert.equal(paid.status, 200, JSON.stringify(paid.body))
  const paymentId = (db.prepare('SELECT payment_expense_id FROM money_obligations WHERE id = ?').get(bill.body.id) as { payment_expense_id: string }).payment_expense_id
  const del = await call('DELETE', '/api/native/money/movements/' + paymentId)
  assert.equal(del.status, 409, JSON.stringify(del.body))
  assert.equal((db.prepare('SELECT state FROM money_obligations WHERE id = ?').get(bill.body.id) as { state: string }).state, 'paid')
})

// The first day of a period has no day before it, so it follows its own rule.
for (const [day, reference] of [['2026-12-01', 2_419], ['2026-12-15', 4_411]] as const) {
  test('money API: paying a fixed bill today does not raise the start-of-day daily reference (' + day + ')', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(day + 'T12:00:00Z') })
    const { db, call } = setup()
    const today = new Date().toISOString().slice(0, 10)
    const monthStart = today.slice(0, 7) + '-01'
    const [y, m] = today.split('-').map(Number)
    const monthEnd = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)
    const p = await call('POST', '/api/native/money/periods', { startDate: monthStart, endDate: monthEnd, openingAmountMinor: 100_000 })
    assert.equal(p.status, 201, JSON.stringify(p.body))
    const bill = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Rent', amountMinor: 25_000, dueDate: today, purpose: 'fixed' })
    assert.equal(bill.status, 201, JSON.stringify(bill.body))
    // The bill existed before today, so it is part of today's start-of-day commitments.
    db.prepare('UPDATE money_obligations SET created_at = ? WHERE id = ?').run(Date.now() - 3 * 86_400_000, bill.body.id)
    const before = await call('GET', '/api/native/money/summary')
    const paid = await call('POST', '/api/native/money/obligations/' + bill.body.id + '/pay', { version: bill.body.version, paidDate: today })
    assert.equal(paid.status, 200, JSON.stringify(paid.body))
    const after = await call('GET', '/api/native/money/summary')
    assert.equal(before.body.dailyAllowance.available, true)
    assert.equal(before.body.dailyAllowance.referenceMinor, reference)
    assert.equal(after.body.dailyAllowance.referenceMinor, reference)
  })
}

test('money API: a bill made later does not change the reference of an earlier day, even when its payment is backdated', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T12:00:00Z') })
  const { call } = setup()
  const p = await call('POST', '/api/native/money/periods', { startDate: '2026-12-01', endDate: '2026-12-31', openingAmountMinor: 100_000 })
  const bill = await call('POST', '/api/native/money/obligations', { periodId: p.body.id, description: 'Rent', amountMinor: 25_000, dueDate: '2026-12-20', purpose: 'fixed' })
  const first = async () => (await call('GET', '/api/native/money/summary?date=2026-12-01')).body.dailyAllowance.referenceMinor
  assert.equal(await first(), 3_225)
  const paid = await call('POST', '/api/native/money/obligations/' + bill.body.id + '/pay', { version: bill.body.version, paidDate: '2026-12-01' })
  assert.equal(paid.status, 200, JSON.stringify(paid.body))
  assert.equal(await first(), 3_225)
})
