import { Hono } from 'hono'
import { z } from 'zod'
import { all, bumpRevision, readSettings } from '../../db/rows'
import {
  MONEY_DAILY_REFERENCE_ALGORITHM,
  MONEY_KINDS,
  MONEY_PURPOSES,
  type MoneyKind,
  type MoneyPeriodLifecycle,
  type MoneyPurpose,
  assessMoneyRollover,
  calculateMoneyDailyReference,
  calculateMoneyReserves,
  canonicalDirection,
  defaultCountsInDaily,
  defaultMoneyRolloverRange,
  isMoneyCategory,
} from '../../domain/money'
import { addDays, daysBetween, isPlanDate, localDate } from '../../domain/time'
import { ApiError, conflict, invalid, notFound } from '../errors'
import { type AppEnv, planDate, readBody, readId } from './input'

export const moneyRoutes = new Hono<AppEnv>()

const newId = (prefix: string) => prefix + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)
const optText = (max: number) => z.string().trim().max(max).nullable().optional()
const minorInt = z.number().int().min(1).max(2_147_483_647)
const nonNegMinor = z.number().int().min(0).max(2_147_483_647)

/** New writes accept only EGA House categories; '' clears the category. */
function checkCategory(category: string | null | undefined, kind: string | null, keep: string | null = null): string | null {
  if (category === undefined || category === null || category === '') return null
  if (kind !== null && kind !== 'expense') throw invalid('Only expense movements have a spending category.')
  if (!isMoneyCategory(category) && category !== keep) throw invalid('Choose a supported category.')
  return category
}

const OBLIGATION_KINDS = ['bill', 'subscription'] as const

export type PeriodRow = {
  id: string
  start_date: string
  end_date: string
  currency: string
  timezone: string
  active_date: string
  lifecycle: MoneyPeriodLifecycle
  initialization: string
  opening_movement_id: string | null
  day_start_setup_completed: number
  successor_period_id: string | null
  rolled_over_at: number | null
  version: number
  created_at: number
  updated_at: number
}

type MovementRow = {
  id: string
  kind: MoneyKind
  direction: 'in' | 'out'
  occurred_at: number | null
  booking_date: string
  amount_minor: number
  currency: string
  category: string | null
  item_label: string | null
  note: string | null
  merchant: string | null
  need_vs_want: string | null
  payment_method: string | null
  purpose: MoneyPurpose | null
  counts_in_daily: number
  period_id: string | null
  idempotency_key: string
  version: number
  deleted_at: number | null
  created_at: number
  updated_at: number
}

type ObligationRow = {
  id: string
  template_id: string | null
  kind: string
  description: string
  amount_minor: number
  currency: string
  period_start: string
  period_end: string
  due_date: string | null
  need_vs_want: string | null
  purpose: string
  counts_in_daily: number
  category: string | null
  state: string
  state_effective_date: string
  state_reason: string | null
  state_history: string
  payment_expense_id: string | null
  payment_evidence: string | null
  version: number
  created_at: number
  updated_at: number
}

type TemplateRow = {
  id: string
  kind: string
  description: string
  amount_minor: number
  currency: string
  cadence: string
  due_day_of_month: number | null
  due_weekday: number | null
  start_date: string
  end_date: string | null
  need_vs_want: string | null
  purpose: string | null
  counts_in_daily: number | null
  category: string | null
  lifecycle: string
  version: number
  created_at: number
  updated_at: number
}

type BudgetPlanRow = {
  id: string
  period_id: string
  allocations: string
  savings_target_minor: number | null
  emergency_target_minor: number | null
  version: number
  updated_at: number
}

type BaselineRow = {
  id: string
  period_id: string
  date: string
  version: number
  availability: string
  unavailable_reason: string | null
  cash_minor: number | null
  commitments_minor: number | null
  savings_target_minor: number | null
  savings_funded_minor: number | null
  emergency_target_minor: number | null
  emergency_used_minor: number | null
}

type DayCloseRow = {
  id: string
  period_id: string
  close_date: string
  status: string
  note: string | null
  active_date_after: string
  lifecycle_after: string
  is_final_day: number
  snapshot: string
  created_at: number
}

const periodDto = (r: PeriodRow) => ({
  id: r.id,
  startDate: r.start_date,
  endDate: r.end_date,
  currency: r.currency,
  timezone: r.timezone,
  activeDate: r.active_date,
  lifecycle: r.lifecycle,
  initialization: r.initialization,
  openingMovementId: r.opening_movement_id,
  successorPeriodId: r.successor_period_id,
  rolledOverAt: r.rolled_over_at,
  version: r.version,
})

const movementDto = (r: MovementRow) => ({
  id: r.id,
  kind: r.kind,
  direction: r.direction,
  occurredAt: r.occurred_at,
  bookingDate: r.booking_date,
  amountMinor: r.amount_minor,
  currency: r.currency,
  category: r.category,
  itemLabel: r.item_label,
  note: r.note,
  merchant: r.merchant,
  needVsWant: r.need_vs_want,
  paymentMethod: r.payment_method,
  purpose: r.purpose,
  countsInDaily: r.counts_in_daily === 1,
  periodId: r.period_id,
  version: r.version,
  deletedAt: r.deleted_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

const obligationDto = (r: ObligationRow) => ({
  id: r.id,
  templateId: r.template_id,
  kind: r.kind,
  description: r.description,
  amountMinor: r.amount_minor,
  currency: r.currency,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  dueDate: r.due_date,
  purpose: r.purpose,
  countsInDaily: r.counts_in_daily === 1,
  category: r.category,
  state: r.state,
  stateEffectiveDate: r.state_effective_date,
  stateReason: r.state_reason,
  paymentExpenseId: r.payment_expense_id,
  version: r.version,
})

const templateDto = (r: TemplateRow) => ({
  id: r.id,
  kind: r.kind,
  description: r.description,
  amountMinor: r.amount_minor,
  currency: r.currency,
  cadence: r.cadence,
  dueDayOfMonth: r.due_day_of_month,
  dueWeekday: r.due_weekday,
  startDate: r.start_date,
  endDate: r.end_date,
  purpose: r.purpose,
  countsInDaily: r.counts_in_daily === null ? null : r.counts_in_daily === 1,
  category: r.category,
  lifecycle: r.lifecycle,
  version: r.version,
})


/**
 * Aborts the whole db.batch() unless `conditionSql` matches a row. A conditional
 * UPDATE that matches 0 rows does not fail a batch by itself, so dependent writes
 * would otherwise commit even though the handler answers 409.
 */
function guardStatement(db: D1Database, conditionSql: string, binds: unknown[]): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO lease_guard (id, ok) VALUES (1, (SELECT 1 WHERE ' + conditionSql + '))' +
        ' ON CONFLICT (id) DO UPDATE SET ok = excluded.ok',
    )
    .bind(...binds)
}
const isGuardFailure = (error: unknown) => String(error).includes('lease_guard')

/**
 * Marks the period as changed. Movement and obligation writes bump the period
 * version so day close and rollover, which snapshot the ledger, detect them.
 */
function touchPeriod(db: D1Database, periodId: string, now: number): D1PreparedStatement {
  return db.prepare('UPDATE money_periods SET version = version + 1, updated_at = ?1 WHERE id = ?2').bind(now, periodId)
}
function touchPeriodByRange(db: D1Database, start: string, end: string, now: number): D1PreparedStatement {
  // Obligation ranges can be a week or quarter, so match every Money period that overlaps them.
  return db
    .prepare('UPDATE money_periods SET version = version + 1, updated_at = ?1 WHERE start_date <= ?3 AND end_date >= ?2')
    .bind(now, start, end)
}

function assertInPeriod(period: { start_date: string; end_date: string }, date: string) {
  if (date < period.start_date || date > period.end_date) {
    throw invalid('The date ' + date + ' is outside this period (' + period.start_date + ' to ' + period.end_date + ').')
  }
}

/** Obligations belong to the Money period that contains their due date (EGA House rule); undated ones use period_start. */
const OBLIGATION_IN_PERIOD = 'COALESCE(due_date, period_start) >= ?1 AND COALESCE(due_date, period_start) <= ?2'

type ObligationStateEvent = { state?: string; to?: string; effectiveDate?: string; date?: string; version?: number }

/**
 * State of an obligation as of `cutoff`, following EGA House money_outstanding_commitments_minor
 * with the cutoff included. Returns null when the obligation did not exist yet.
 * With `startOfDay`, changes made on the cutoff day itself are left out.
 */
function obligationStateAt(
  ob: { state: string; state_effective_date: string; state_history: string; created_at: number },
  cutoff: string,
  period: { start_date: string; timezone: string },
  startOfDay = false,
): string | null {
  const created = localDate(ob.created_at, period.timezone)
  const reached = (date: string) => (startOfDay ? date < cutoff : date <= cutoff)
  const history = parseJsonSafe<ObligationStateEvent[]>(ob.state_history, [])
  if (Array.isArray(history) && history.length > 0) {
    const events = history
      .map((e, i) => ({ state: e.state ?? e.to ?? 'pending', date: e.effectiveDate ?? e.date ?? '', version: e.version ?? i }))
      .filter((e) => e.date !== '' && reached(e.date))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.version - b.version))
    if (events.length > 0) return events[events.length - 1]!.state
    // Nothing had happened to it yet, so it counts only if it was there.
    return created > cutoff ? null : 'pending'
  }
  if (created > cutoff) return null
  if (created === cutoff && !(cutoff === period.start_date && ob.state === 'pending')) return null
  if (ob.state === 'pending' || reached(ob.state_effective_date)) return ob.state
  return 'pending'
}

const MONTHS_PER_CADENCE: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }

function isoOf(y: number, m: number, d: number): string {
  return String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0')
}
function partsOf(iso: string) {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number)
  return { year, month, day }
}
function weekdayOfIso(iso: string): number {
  const p = partsOf(iso)
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()
}
function daysInMonthOf(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** EGA House startOfObligationPeriod: Monday for weekly, first day of the cadence's calendar block otherwise. */
function startOfObligationPeriod(date: string, cadence: string): string {
  if (cadence === 'weekly') return addDays(date, -((weekdayOfIso(date) + 6) % 7))
  const p = partsOf(date)
  const span = MONTHS_PER_CADENCE[cadence] ?? 1
  const startMonth = Math.floor((p.month - 1) / span) * span + 1
  return isoOf(p.year, startMonth, 1)
}
function addObligationPeriods(periodStart: string, cadence: string, count: number): string {
  if (cadence === 'weekly') return addDays(periodStart, count * 7)
  const p = partsOf(periodStart)
  const span = MONTHS_PER_CADENCE[cadence] ?? 1
  const total = p.year * 12 + (p.month - 1) + count * span
  return isoOf(Math.floor(total / 12), (total % 12) + 1, 1)
}
const endOfObligationPeriod = (periodStart: string, cadence: string) => addDays(addObligationPeriods(periodStart, cadence, 1), -1)

/** Occurrences EGA House generates for a template that overlap [startDate, endDate]. */
function templateOccurrencesForRange(
  tpl: { cadence: string; start_date: string; end_date: string | null; due_day_of_month: number | null; due_weekday: number | null },
  startDate: string,
  endDate: string,
): { periodStart: string; periodEnd: string; dueDate: string }[] {
  const out: { periodStart: string; periodEnd: string; dueDate: string }[] = []
  const first = startOfObligationPeriod(tpl.start_date, tpl.cadence)
  const last = startOfObligationPeriod(endDate, tpl.cadence)
  let cursor = first
  let guard = 0
  while (cursor <= last && guard++ < 600) {
    const periodEnd = endOfObligationPeriod(cursor, tpl.cadence)
    const withinTemplate = periodEnd >= tpl.start_date && (tpl.end_date === null || cursor <= tpl.end_date)
    if (withinTemplate && periodEnd >= startDate && cursor <= endDate) {
      let dueDate: string
      if (tpl.cadence === 'weekly') {
        const weekday = tpl.due_weekday ?? 1
        dueDate = addDays(cursor, (weekday - weekdayOfIso(cursor) + 7) % 7)
      } else {
        const p = partsOf(cursor)
        dueDate = isoOf(p.year, p.month, Math.min(tpl.due_day_of_month ?? 1, daysInMonthOf(p.year, p.month)))
      }
      out.push({ periodStart: cursor, periodEnd, dueDate })
    }
    cursor = addObligationPeriods(cursor, tpl.cadence, 1)
  }
  return out
}

const parseJsonSafe = <T,>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function resolvePeriod(db: D1Database, periodId?: string | null): Promise<PeriodRow | null> {
  if (periodId) {
    return (await db.prepare('SELECT * FROM money_periods WHERE id = ?').bind(periodId).first<PeriodRow>()) ?? null
  }
  const active = await db
    .prepare("SELECT * FROM money_periods WHERE lifecycle = 'tracking' ORDER BY start_date DESC LIMIT 1")
    .first<PeriodRow>()
  if (active) return active
  return (await db.prepare('SELECT * FROM money_periods ORDER BY start_date DESC LIMIT 1').first<PeriodRow>()) ?? null
}

/** Compute period ledger totals through cutoffDate (inclusive) in pure SQL. */
export async function computePeriodSnapshot(db: D1Database, period: PeriodRow, cutoffDate: string) {
  const [openingRow, ledgerRow, pendingRow, dailyRow, planRow] = await Promise.all([
    period.opening_movement_id
      ? db
          .prepare('SELECT amount_minor FROM personal_expenses WHERE id = ? AND deleted_at IS NULL')
          .bind(period.opening_movement_id)
          .first<{ amount_minor: number }>()
      : db
          .prepare("SELECT amount_minor FROM personal_expenses WHERE period_id = ? AND kind = 'opening' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1")
          .bind(period.id)
          .first<{ amount_minor: number }>(),
    db
      .prepare(
        'SELECT' +
          " COALESCE(SUM(CASE WHEN kind <> 'opening' AND direction = 'in' THEN amount_minor ELSE 0 END), 0) AS inflows," +
          " COALESCE(SUM(CASE WHEN kind <> 'opening' AND direction = 'out' THEN amount_minor ELSE 0 END), 0) AS outflows," +
          " COALESCE(SUM(CASE WHEN kind = 'savings_transfer' THEN amount_minor ELSE 0 END), 0) AS savings_funded," +
          " COALESCE(SUM(CASE WHEN kind = 'expense' AND purpose = 'emergency' THEN amount_minor ELSE 0 END), 0) AS emergency_used," +
          " COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenses_total" +
          ' FROM personal_expenses' +
          ' WHERE period_id = ?1 AND deleted_at IS NULL AND booking_date >= ?2 AND booking_date <= ?3',
      )
      .bind(period.id, period.start_date, cutoffDate)
      .first<{
        inflows: number
        outflows: number
        savings_funded: number
        emergency_used: number
        expenses_total: number
      }>(),
    db
      .prepare(
        "SELECT COALESCE(SUM(amount_minor), 0) AS unpaid, COUNT(*) AS pending_count FROM money_obligations WHERE " + OBLIGATION_IN_PERIOD + " AND state = 'pending'",
      )
      .bind(period.start_date, period.end_date)
      .first<{ unpaid: number; pending_count: number }>(),
    db
      .prepare(
        "SELECT COALESCE(SUM(amount_minor), 0) AS daily_included FROM personal_expenses WHERE period_id = ?1 AND deleted_at IS NULL AND kind = 'expense' AND counts_in_daily = 1 AND booking_date = ?2",
      )
      .bind(period.id, cutoffDate)
      .first<{ daily_included: number }>(),
    db
      .prepare('SELECT * FROM money_budget_plans WHERE period_id = ? ORDER BY version DESC LIMIT 1')
      .bind(period.id)
      .first<BudgetPlanRow>(),
  ])

  const openingMinor = openingRow ? Number(openingRow.amount_minor) : null
  const inflowsMinor = Number(ledgerRow?.inflows ?? 0)
  const outflowsMinor = Number(ledgerRow?.outflows ?? 0)
  const savingsFundedMinor = Number(ledgerRow?.savings_funded ?? 0)
  const emergencyUsedMinor = Number(ledgerRow?.emergency_used ?? 0)
  const expensesTotalMinor = Number(ledgerRow?.expenses_total ?? 0)
  const unpaidCommitmentsMinor = Number(pendingRow?.unpaid ?? 0)
  const pendingCount = Number(pendingRow?.pending_count ?? 0)
  const dailyIncludedExpenseMinor = Number(dailyRow?.daily_included ?? 0)
  const savingsTargetMinor = Number(planRow?.savings_target_minor ?? 0)
  const emergencyTargetMinor = Number(planRow?.emergency_target_minor ?? 0)
  const recordedCashMinor = openingMinor === null ? null : openingMinor + inflowsMinor - outflowsMinor

  return {
    openingMinor,
    inflowsMinor,
    outflowsMinor,
    recordedCashMinor,
    savingsFundedMinor,
    emergencyUsedMinor,
    expensesTotalMinor,
    unpaidCommitmentsMinor,
    pendingCount,
    dailyIncludedExpenseMinor,
    savingsTargetMinor,
    emergencyTargetMinor,
    plan: planRow ?? null,
  }
}

async function commitmentsAt(db: D1Database, period: PeriodRow, cutoff: string, firstDay: boolean): Promise<number> {
  const rows = await all<{ state: string; state_effective_date: string; state_history: string; created_at: number; amount_minor: number }>(
    db
      .prepare('SELECT state, state_effective_date, state_history, created_at, amount_minor FROM money_obligations WHERE ' + OBLIGATION_IN_PERIOD)
      .bind(period.start_date, period.end_date),
  )
  let total = 0
  for (const ob of rows) {
    // On the first day of a period there is no previous day inside it; use the state at the start of that day.
    const state = obligationStateAt(ob, cutoff, period, firstDay)
    if (state === 'pending') total += Number(ob.amount_minor)
  }
  return total
}

export async function computeDailyAllowance(
  db: D1Database,
  period: PeriodRow,
  selectedDate: string,
  snap: Awaited<ReturnType<typeof computePeriodSnapshot>>,
) {
  const baseline = await db
    .prepare(
      'SELECT * FROM money_day_start_baselines WHERE period_id = ?1 AND date = ?2 ORDER BY version DESC LIMIT 1',
    )
    .bind(period.id, selectedDate)
    .first<BaselineRow>()

  if (baseline && baseline.availability === 'available') {
    const ref = calculateMoneyDailyReference({
      startCashMinor: baseline.cash_minor,
      startCommitmentsMinor: baseline.commitments_minor,
      startSavingsTargetMinor: baseline.savings_target_minor,
      savingsFundedBeforeMinor: baseline.savings_funded_minor,
      startEmergencyTargetMinor: baseline.emergency_target_minor,
      emergencyUsedBeforeMinor: baseline.emergency_used_minor,
      periodEnd: period.end_date,
      selectedDate,
      dailyIncludedExpenseMinor: snap.dailyIncludedExpenseMinor,
      periodLifecycle: period.lifecycle,
    })
    return { basis: 'day_start_baseline' as const, ...ref }
  }

  // Derive start-of-day from movements strictly before selectedDate (cutoff = selectedDate - 1).
  if (snap.openingMinor === null) {
    return { basis: null, available: false as const, reason: 'opening_unknown' }
  }
  const priorDate = addDays(selectedDate, -1)
  const prior =
    priorDate < period.start_date
      ? { inflows: 0, outflows: 0, savings_funded: 0, emergency_used: 0 }
      : await db
          .prepare(
            'SELECT' +
              " COALESCE(SUM(CASE WHEN kind <> 'opening' AND direction = 'in' THEN amount_minor ELSE 0 END), 0) AS inflows," +
              " COALESCE(SUM(CASE WHEN kind <> 'opening' AND direction = 'out' THEN amount_minor ELSE 0 END), 0) AS outflows," +
              " COALESCE(SUM(CASE WHEN kind = 'savings_transfer' THEN amount_minor ELSE 0 END), 0) AS savings_funded," +
              " COALESCE(SUM(CASE WHEN kind = 'expense' AND purpose = 'emergency' THEN amount_minor ELSE 0 END), 0) AS emergency_used" +
              ' FROM personal_expenses' +
              ' WHERE period_id = ?1 AND deleted_at IS NULL AND booking_date >= ?2 AND booking_date <= ?3',
          )
          .bind(period.id, period.start_date, priorDate)
          .first<{ inflows: number; outflows: number; savings_funded: number; emergency_used: number }>()

  const startCashMinor = snap.openingMinor + Number(prior?.inflows ?? 0) - Number(prior?.outflows ?? 0)
  // Commitments as of the end of the previous day (EGA House: cutoff selectedDate - 1, inclusive),
  // so paying a bill today does not release its commitment while start cash still includes it.
  const startCommitmentsMinor =
    priorDate < period.start_date
      ? await commitmentsAt(db, period, period.start_date, true)
      : await commitmentsAt(db, period, priorDate, false)
  const ref = calculateMoneyDailyReference({
    startCashMinor,
    startCommitmentsMinor,
    startSavingsTargetMinor: snap.savingsTargetMinor,
    savingsFundedBeforeMinor: Number(prior?.savings_funded ?? 0),
    startEmergencyTargetMinor: snap.emergencyTargetMinor,
    emergencyUsedBeforeMinor: Number(prior?.emergency_used ?? 0),
    periodEnd: period.end_date,
    selectedDate,
    dailyIncludedExpenseMinor: snap.dailyIncludedExpenseMinor,
    periodLifecycle: period.lifecycle,
  })
  return { basis: 'derived_start_of_day' as const, ...ref }
}

// -------------------------------------------------------------------- summary

moneyRoutes.get('/native/money/summary', async (c) => {
  const db = c.env.DB
  const settings = await readSettings(db)
  const today = localDate(Date.now(), settings.planning_zone)
  const requestedPeriodId = c.req.query('periodId')
  const requestedDate = c.req.query('date')
  if (requestedDate && !isPlanDate(requestedDate)) throw invalid('Invalid date.')

  const [periods, period, caps] = await Promise.all([
    all<PeriodRow>(db.prepare('SELECT * FROM money_periods ORDER BY start_date DESC LIMIT 24')),
    resolvePeriod(db, requestedPeriodId),
    all<{ category: string; cap_minor: number; updated_at: number }>(
      db.prepare('SELECT category, cap_minor, updated_at FROM money_category_caps ORDER BY category'),
    ),
  ])

  if (!period) {
    return c.json({
      hasPeriod: false,
      today,
      periods: [],
      caps: caps.map((r) => ({ category: r.category, capMinor: r.cap_minor, spentMinor: 0 })),
    })
  }

  const selectedDate =
    requestedDate ??
    (today >= period.start_date && today <= period.end_date ? today : period.active_date)

  const [snap, spendByCat, dayCloses] = await Promise.all([
    computePeriodSnapshot(db, period, selectedDate),
    all<{ category: string; total: number }>(
      db
        .prepare(
          "SELECT COALESCE(category, 'other') AS category, COALESCE(SUM(amount_minor), 0) AS total" +
            " FROM personal_expenses WHERE period_id = ?1 AND deleted_at IS NULL AND kind = 'expense'" +
            ' AND booking_date >= ?2 AND booking_date <= ?3 GROUP BY 1',
        )
        .bind(period.id, selectedDate.slice(0, 7) + '-01', selectedDate.slice(0, 7) + '-31'),
    ),
    all<DayCloseRow>(
      db
        .prepare('SELECT * FROM money_day_closes WHERE period_id = ? ORDER BY close_date DESC LIMIT 14')
        .bind(period.id),
    ),
  ])

  const reserves =
    snap.recordedCashMinor === null
      ? null
      : calculateMoneyReserves({
          recordedCashMinor: snap.recordedCashMinor,
          unpaidCommitmentsMinor: snap.unpaidCommitmentsMinor,
          savingsTargetMinor: snap.savingsTargetMinor,
          savingsFundedMinor: snap.savingsFundedMinor,
          emergencyTargetMinor: snap.emergencyTargetMinor,
          emergencyUsedMinor: snap.emergencyUsedMinor,
        })

  const dailyAllowance = await computeDailyAllowance(db, period, selectedDate, snap)
  const spentMap = new Map(spendByCat.map((r) => [r.category, Number(r.total)]))

  return c.json({
    hasPeriod: true,
    today,
    selectedDate,
    period: periodDto(period),
    periods: periods.map(periodDto),
    cash: {
      openingMinor: snap.openingMinor,
      inflowsMinor: snap.inflowsMinor,
      outflowsMinor: snap.outflowsMinor,
      expensesTotalMinor: snap.expensesTotalMinor,
      recordedCashMinor: snap.recordedCashMinor,
    },
    reserves,
    dailyAllowance,
    pendingObligations: {
      count: snap.pendingCount,
      totalMinor: snap.unpaidCommitmentsMinor,
    },
    budgetPlan: snap.plan
      ? {
          id: snap.plan.id,
          allocations: parseJsonSafe<Record<string, number>>(snap.plan.allocations, {}),
          savingsTargetMinor: snap.plan.savings_target_minor ?? 0,
          emergencyTargetMinor: snap.plan.emergency_target_minor ?? 0,
          version: snap.plan.version,
        }
      : {
          id: null,
          allocations: {},
          savingsTargetMinor: 0,
          emergencyTargetMinor: 0,
          version: 0,
        },
    caps: caps.map((r) => ({
      category: r.category,
      capMinor: r.cap_minor,
      spentMinor: spentMap.get(r.category) ?? 0,
    })),
    spendByCategory: Object.fromEntries(spentMap),
    dayCloses: dayCloses.map((d) => ({
      id: d.id,
      closeDate: d.close_date,
      note: d.note,
      activeDateAfter: d.active_date_after,
      lifecycleAfter: d.lifecycle_after,
      isFinalDay: d.is_final_day === 1,
      snapshot: parseJsonSafe<Record<string, unknown>>(d.snapshot, {}),
      createdAt: d.created_at,
    })),
    rolloverSuggestion: defaultMoneyRolloverRange({
      startDate: period.start_date,
      endDate: period.end_date,
    }),
  })
})

// -------------------------------------------------------------------- periods

const createPeriodBody = z.object({
  startDate: planDate,
  endDate: planDate,
  openingAmountMinor: nonNegMinor,
  note: optText(500),
})

moneyRoutes.post('/native/money/periods', async (c) => {
  const input = await readBody(c, createPeriodBody)
  if (input.endDate < input.startDate) throw invalid('End date must be on or after start date.')
  const db = c.env.DB
  const settings = await readSettings(db)
  const now = Date.now()
  const periodId = newId('mp')
  const openingId = newId('me')
  const today = localDate(now, settings.planning_zone)
  const activeDate =
    today >= input.startDate && today <= input.endDate ? today : input.startDate

  await db.batch([
    db
      .prepare(
        'INSERT INTO money_periods (id, start_date, end_date, currency, timezone, active_date, lifecycle, initialization, opening_movement_id, day_start_setup_completed, version, created_at, updated_at)' +
          " VALUES (?1, ?2, ?3, 'MAD', ?4, ?5, 'tracking', 'initialized', ?6, 1, 1, ?7, ?7)",
      )
      .bind(periodId, input.startDate, input.endDate, settings.planning_zone, activeDate, openingId, now),
    db
      .prepare(
        'INSERT INTO personal_expenses (id, kind, direction, occurred_at, booking_date, amount_minor, currency, item_label, note, counts_in_daily, period_id, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
          " VALUES (?1, 'opening', 'in', ?2, ?3, ?4, 'MAD', 'Opening balance', ?5, 0, ?6, ?7, ?7, 1, ?2, ?2)",
      )
      .bind(openingId, now, input.startDate, input.openingAmountMinor, input.note ?? null, periodId, 'opening:' + periodId),
    bumpRevision(db),
  ])

  const created = await db.prepare('SELECT * FROM money_periods WHERE id = ?').bind(periodId).first<PeriodRow>()
  return c.json(periodDto(created!), 201)
})

// ------------------------------------------------------------------ movements

moneyRoutes.get('/native/money/movements', async (c) => {
  const db = c.env.DB
  const period = await resolvePeriod(db, c.req.query('periodId'))
  const kind = c.req.query('kind')
  const category = c.req.query('category')
  const includeDeleted = c.req.query('includeDeleted') === '1'
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 100) || 100))
  const offset = Math.max(0, Math.floor(Number(c.req.query('offset') ?? 0) || 0))

  const where: string[] = []
  const values: (string | number)[] = []
  if (period) {
    where.push('period_id = ?')
    values.push(period.id)
  }
  if (!includeDeleted) where.push('deleted_at IS NULL')
  if (kind) {
    where.push('kind = ?')
    values.push(kind)
  }
  if (category) {
    where.push('category = ?')
    values.push(category)
  }
  const sql =
    'SELECT * FROM personal_expenses' +
    (where.length > 0 ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY booking_date DESC, created_at DESC, id DESC LIMIT ? OFFSET ?'
  const rows = await all<MovementRow>(db.prepare(sql).bind(...values, limit + 1, offset))
  const more = rows.length > limit
  return c.json({
    data: rows.slice(0, limit).map(movementDto),
    periodId: period?.id ?? null,
    nextOffset: more ? offset + limit : null,
  })
})

const createMovementBody = z.object({
  periodId: z.string().trim().min(1).max(64).optional(),
  kind: z.enum(MONEY_KINDS).default('expense'),
  direction: z.enum(['in', 'out']).optional(),
  amountMinor: minorInt,
  bookingDate: planDate.optional(),
  category: optText(64),
  itemLabel: optText(120),
  note: optText(500),
  merchant: optText(120),
  needVsWant: z.enum(['need', 'want']).nullable().optional(),
  paymentMethod: optText(64),
  purpose: z.enum(MONEY_PURPOSES).nullable().optional(),
  countsInDaily: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
})

moneyRoutes.post('/native/money/movements', async (c) => {
  const input = await readBody(c, createMovementBody)
  const db = c.env.DB
  const key = input.idempotencyKey ?? 'mv:' + crypto.randomUUID()

  const existing = await db
    .prepare('SELECT * FROM personal_expenses WHERE idempotency_key = ?')
    .bind(key)
    .first<MovementRow>()
  if (existing) return c.json(movementDto(existing), 200)

  const settings = await readSettings(db)
  const period = await resolvePeriod(db, input.periodId)
  if (!period) throw invalid('Initialize a Money period before recording movements.')

  const direction = canonicalDirection(input.kind) ?? input.direction
  if (!direction) throw invalid('Direction (in or out) is required for reconciliation adjustments.')
  if (input.kind === 'opening') {
    throw invalid('Opening balances are set when the period is created or by rollover; record income or an adjustment instead.')
  }
  const bookingDate = input.bookingDate ?? localDate(Date.now(), settings.planning_zone)
  assertInPeriod(period, bookingDate)
  const purpose = input.purpose ?? null
  const category = checkCategory(input.category, input.kind)
  const countsInDaily =
    input.countsInDaily !== undefined
      ? input.countsInDaily
      : defaultCountsInDaily(input.kind, purpose, category)
  const id = newId('me')
  const now = Date.now()
  const fp = [period.id, input.kind, direction, input.amountMinor, bookingDate, category ?? ''].join('|')

  try {
    await db.batch([
      db
        .prepare(
          'INSERT INTO personal_expenses (id, kind, direction, occurred_at, booking_date, amount_minor, currency, category, item_label, note, merchant, need_vs_want, payment_method, purpose, counts_in_daily, period_id, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
            " VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'MAD', ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 1, ?4, ?4)",
        )
        .bind(
          id,
          input.kind,
          direction,
          now,
          bookingDate,
          input.amountMinor,
          category,
          input.itemLabel ?? null,
          input.note ?? null,
          input.merchant ?? null,
          input.needVsWant ?? null,
          input.paymentMethod ?? null,
          purpose,
          countsInDaily ? 1 : 0,
          period.id,
          key,
          fp,
        ),
      touchPeriod(db, period.id, now),
      bumpRevision(db),
    ])
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) {
      const hit = await db
        .prepare('SELECT * FROM personal_expenses WHERE idempotency_key = ?')
        .bind(key)
        .first<MovementRow>()
      if (hit) return c.json(movementDto(hit), 200)
    }
    throw error
  }

  const created = await db.prepare('SELECT * FROM personal_expenses WHERE id = ?').bind(id).first<MovementRow>()
  return c.json(movementDto(created!), 201)
})

const updateMovementBody = z.object({
  amountMinor: nonNegMinor.optional(),
  bookingDate: planDate.optional(),
  category: optText(64),
  itemLabel: optText(120),
  note: optText(500),
  merchant: optText(120),
  purpose: z.enum(MONEY_PURPOSES).nullable().optional(),
  needVsWant: z.enum(['need', 'want']).nullable().optional(),
  countsInDaily: z.boolean().optional(),
  version: z.number().int().positive().optional(),
})

moneyRoutes.get('/native/money/movements/:id', async c => {
  const id=c.req.param('id')
  if(!/^[A-Za-z0-9_.-]{1,80}$/.test(id))throw invalid('Invalid movement ID.')
  const row=await c.env.DB.prepare('SELECT * FROM personal_expenses WHERE id=? AND deleted_at IS NULL').bind(id).first<MovementRow>()
  if(!row)throw notFound()
  return c.json(movementDto(row))
})

moneyRoutes.patch('/native/money/movements/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, updateMovementBody)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM personal_expenses WHERE id = ?').bind(id).first<MovementRow>()
  if (!current || current.deleted_at !== null) throw notFound()
  const amount = input.amountMinor ?? current.amount_minor
  if (current.kind !== 'opening' && amount < 1) throw invalid('Amount must be at least 0.01 MAD.')
  const linkedPayment = await db
    .prepare('SELECT id FROM money_obligations WHERE payment_expense_id = ?')
    .bind(id)
    .first<{ id: string }>()
  if (
    linkedPayment &&
    ((input.amountMinor !== undefined && input.amountMinor !== current.amount_minor) ||
      (input.bookingDate !== undefined && input.bookingDate !== current.booking_date))
  ) {
    throw new ApiError(409, 'obligation_payment_locked', 'This is a bill payment. Undo the bill payment, then pay it again with the right amount or date.')
  }
  if (input.bookingDate !== undefined && current.period_id) {
    const owner = await db.prepare('SELECT start_date, end_date FROM money_periods WHERE id = ?').bind(current.period_id).first<{ start_date: string; end_date: string }>()
    if (owner) assertInPeriod(owner, input.bookingDate)
  }
  // An imported category outside the EGA list may stay; changing it requires a supported one.
  const category = input.category === undefined ? null : checkCategory(input.category, current.kind, current.category)
  // Changing the category reapplies the creation default for daily classification
  // (for example groceries -> bills stops counting in the daily allowance), unless the request sets it explicitly.
  let countsInDaily = input.countsInDaily
  if (countsInDaily === undefined && input.category !== undefined && category !== current.category && current.kind === 'expense') {
    const purpose = input.purpose !== undefined ? input.purpose : current.purpose
    countsInDaily = defaultCountsInDaily('expense', (purpose ?? null) as MoneyPurpose | null, category)
  }

  const now = Date.now()
  const expectedVersion = input.version ?? current.version
  const [updated] = await db.batch<MovementRow>([
    db
      .prepare(
        'UPDATE personal_expenses SET amount_minor = ?1, booking_date = ?2,' +
          ' category = CASE WHEN ?3 = 1 THEN ?4 ELSE category END,' +
          ' item_label = CASE WHEN ?5 = 1 THEN ?6 ELSE item_label END,' +
          ' note = CASE WHEN ?7 = 1 THEN ?8 ELSE note END,' +
          ' merchant = CASE WHEN ?9 = 1 THEN ?10 ELSE merchant END,' +
          ' purpose = CASE WHEN ?11 = 1 THEN ?12 ELSE purpose END,' +
          ' counts_in_daily = COALESCE(?13, counts_in_daily),' +
          ' need_vs_want = CASE WHEN ?17 = 1 THEN ?18 ELSE need_vs_want END,' +
          ' version = version + 1, updated_at = ?14' +
          ' WHERE id = ?15 AND deleted_at IS NULL AND version = ?16 RETURNING *',
      )
      .bind(
        amount,
        input.bookingDate ?? current.booking_date,
        input.category !== undefined ? 1 : 0,
        category,
        input.itemLabel !== undefined ? 1 : 0,
        input.itemLabel ?? null,
        input.note !== undefined ? 1 : 0,
        input.note ?? null,
        input.merchant !== undefined ? 1 : 0,
        input.merchant ?? null,
        input.purpose !== undefined ? 1 : 0,
        input.purpose ?? null,
        countsInDaily === undefined ? null : Number(countsInDaily),
        now,
        id,
        expectedVersion,
        input.needVsWant !== undefined ? 1 : 0,
        input.needVsWant ?? null,
      ),
    guardStatement(db, 'EXISTS (SELECT 1 FROM personal_expenses WHERE id = ? AND version = ?)', [id, expectedVersion + 1]),
    ...(current.period_id ? [touchPeriod(db, current.period_id, now)] : []),
    bumpRevision(db),
  ]).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!updated?.results[0]) throw conflict()
  return c.json(movementDto(updated.results[0]))
})

moneyRoutes.delete('/native/money/movements/:id', async (c) => {
  const id = readId(c)
  const db = c.env.DB
  const current = await db.prepare('SELECT * FROM personal_expenses WHERE id = ?').bind(id).first<MovementRow>()
  if (!current || current.deleted_at !== null) throw notFound()
  if (current.kind === 'opening') throw invalid('Opening balance cannot be deleted; edit its amount instead.')
  const linkedPayment = await db
    .prepare('SELECT id FROM money_obligations WHERE payment_expense_id = ?')
    .bind(id)
    .first<{ id: string }>()
  if (linkedPayment) {
    throw new ApiError(409, 'obligation_payment_locked', 'This is a bill payment. Use Undo on the bill so the bill and the payment stay consistent.')
  }
  const now = Date.now()
  const [deleted] = await db.batch<{ id: string }>([
    db
      .prepare('UPDATE personal_expenses SET deleted_at = ?1, version = version + 1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL RETURNING id')
      .bind(now, id),
    ...(current.period_id ? [touchPeriod(db, current.period_id, now)] : []),
    bumpRevision(db),
  ])
  if (!deleted?.results[0]) throw notFound()
  return c.json({ deleted: id })
})

// --------------------------------------------------- obligations & templates

moneyRoutes.get('/native/money/obligations', async (c) => {
  const db = c.env.DB
  const period = await resolvePeriod(db, c.req.query('periodId'))
  const [obligations, templates] = await Promise.all([
    period
      ? all<ObligationRow>(
          db
            .prepare(
              'SELECT * FROM money_obligations WHERE ' + OBLIGATION_IN_PERIOD +
                " ORDER BY CASE state WHEN 'pending' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END, COALESCE(due_date, '9999-99-99'), description COLLATE NOCASE",
            )
            .bind(period.start_date, period.end_date),
        )
      : Promise.resolve([]),
    all<TemplateRow>(
      db.prepare("SELECT * FROM money_obligation_templates ORDER BY CASE lifecycle WHEN 'active' THEN 0 ELSE 1 END, description COLLATE NOCASE"),
    ),
  ])
  return c.json({
    periodId: period?.id ?? null,
    obligations: obligations.map(obligationDto),
    templates: templates.map(templateDto),
  })
})

const createTemplateBody = z.object({
  kind: z.enum(OBLIGATION_KINDS).default('bill'),
  description: z.string().trim().min(1).max(160),
  amountMinor: minorInt,
  cadence: z.enum(['monthly', 'weekly', 'quarterly', 'semiannual', 'annual']).default('monthly'),
  dueDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  category: optText(64),
  purpose: z.enum(MONEY_PURPOSES).default('fixed'),
  countsInDaily: z.boolean().optional(),
  createInCurrentPeriod: z.boolean().default(true),
  periodId: z.string().trim().min(1).max(64).optional(),
  dueWeekday: z.number().int().min(0).max(6).nullable().optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
})

function dueDateInPeriod(periodStart: string, periodEnd: string, dueDayOfMonth: number | null): string | null {
  if (!dueDayOfMonth) return null
  const [y = 2026, m = 1] = periodStart.split('-').map(Number)
  const lastOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const day = Math.min(dueDayOfMonth, lastOfMonth)
  const candidate = String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0')
  if (candidate < periodStart) return periodStart
  if (candidate > periodEnd) return periodEnd
  return candidate
}

moneyRoutes.post('/native/money/obligation-templates', async (c) => {
  const input = await readBody(c, createTemplateBody)
  const db = c.env.DB
  const key = input.idempotencyKey ?? 'ot:' + crypto.randomUUID()
  const existing = await db
    .prepare('SELECT * FROM money_obligation_templates WHERE idempotency_key = ?')
    .bind(key)
    .first<TemplateRow>()
  if (existing) return c.json(templateDto(existing), 200)

  const period = await resolvePeriod(db, input.periodId)
  if (input.periodId && !period) throw notFound()
  const settings = await readSettings(db)
  const today = localDate(Date.now(), settings.planning_zone)
  const now = Date.now()
  const id = newId('mot')
  const startDate = period?.start_date ?? today
  const countsInDaily = input.countsInDaily ?? (input.purpose !== 'fixed')
  const category = checkCategory(input.category, null) ?? 'bills'

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT INTO money_obligation_templates (id, kind, description, amount_minor, currency, cadence, due_day_of_month, due_weekday, start_date, purpose, counts_in_daily, category, lifecycle, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
          " VALUES (?1, ?2, ?3, ?4, 'MAD', ?5, ?6, ?13, ?7, ?8, ?9, ?10, 'active', ?11, ?11, 1, ?12, ?12)",
      )
      .bind(
        id,
        input.kind,
        input.description,
        input.amountMinor,
        input.cadence,
        input.cadence === 'weekly' ? null : (input.dueDayOfMonth ?? 1),
        startDate,
        input.purpose,
        countsInDaily ? 1 : 0,
        category,
        key,
        now,
        input.cadence === 'weekly' ? (input.dueWeekday ?? 1) : null,
      ),
  ]

  if (input.createInCurrentPeriod && period) {
    const obId = newId('mo')
    const due = dueDateInPeriod(period.start_date, period.end_date, input.dueDayOfMonth ?? null)
    statements.push(
      db
        .prepare(
          'INSERT INTO money_obligations (id, template_id, kind, description, amount_minor, currency, period_start, period_end, due_date, purpose, counts_in_daily, category, state, state_effective_date, state_history, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
            " VALUES (?1, ?2, ?3, ?4, ?5, 'MAD', ?6, ?7, ?8, ?9, ?10, ?11, 'pending', ?12, '[]', ?13, ?13, 1, ?14, ?14)",
        )
        .bind(
          obId,
          id,
          input.kind,
          input.description,
          input.amountMinor,
          period.start_date,
          period.end_date,
          due,
          input.purpose,
          countsInDaily ? 1 : 0,
          category,
          today,
          'ob:' + id + ':' + period.start_date,
          now,
        ),
    )
  }

  if (period) statements.push(touchPeriod(db, period.id, now))
  statements.push(bumpRevision(db))
  await db.batch(statements)
  const created = await db.prepare('SELECT * FROM money_obligation_templates WHERE id = ?').bind(id).first<TemplateRow>()
  return c.json(templateDto(created!), 201)
})

const createObligationBody = z.object({
  periodId: z.string().trim().min(1).max(64).optional(),
  kind: z.enum(OBLIGATION_KINDS).default('bill'),
  description: z.string().trim().min(1).max(160),
  amountMinor: minorInt,
  dueDate: planDate.nullable().optional(),
  category: optText(64),
  purpose: z.enum(MONEY_PURPOSES).default('fixed'),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
})

moneyRoutes.post('/native/money/obligations', async (c) => {
  const input = await readBody(c, createObligationBody)
  const db = c.env.DB
  const key = input.idempotencyKey ?? 'ob:' + crypto.randomUUID()
  const existing = await db
    .prepare('SELECT * FROM money_obligations WHERE idempotency_key = ?')
    .bind(key)
    .first<ObligationRow>()
  if (existing) return c.json(obligationDto(existing), 200)

  const period = await resolvePeriod(db, input.periodId)
  if (!period) throw invalid('Initialize a Money period first.')
  if (input.dueDate) assertInPeriod(period, input.dueDate)
  const settings = await readSettings(db)
  const today = localDate(Date.now(), settings.planning_zone)
  const now = Date.now()
  const id = newId('mo')
  const category = checkCategory(input.category, null) ?? 'bills'

  await db.batch([
    db
      .prepare(
        'INSERT INTO money_obligations (id, kind, description, amount_minor, currency, period_start, period_end, due_date, purpose, counts_in_daily, category, state, state_effective_date, state_history, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
          " VALUES (?1, ?2, ?3, ?4, 'MAD', ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, '[]', ?12, ?12, 1, ?13, ?13)",
      )
      .bind(
        id,
        input.kind,
        input.description,
        input.amountMinor,
        period.start_date,
        period.end_date,
        input.dueDate ?? null,
        input.purpose,
        input.purpose === 'fixed' ? 0 : 1,
        category,
        today,
        key,
        now,
      ),
    touchPeriod(db, period.id, now),
    bumpRevision(db),
  ])

  const created = await db.prepare('SELECT * FROM money_obligations WHERE id = ?').bind(id).first<ObligationRow>()
  return c.json(obligationDto(created!), 201)
})

const payObligationBody = z.object({
  paidDate: planDate.optional(),
  amountMinor: minorInt.optional(),
  note: optText(500),
  version: z.number().int().positive().optional(),
})

moneyRoutes.post('/native/money/obligations/:id/pay', async (c) => {
  const id = readId(c)
  const input = await readBody(c, payObligationBody)
  const db = c.env.DB
  const ob = await db.prepare('SELECT * FROM money_obligations WHERE id = ?').bind(id).first<ObligationRow>()
  if (!ob) throw notFound()
  if (ob.state !== 'pending') throw new ApiError(409, 'obligation_not_pending', 'Only pending obligations can be paid.')

  const period = await db
    .prepare('SELECT * FROM money_periods WHERE start_date = ?1 AND end_date = ?2 ORDER BY created_at DESC LIMIT 1')
    .bind(ob.period_start, ob.period_end)
    .first<PeriodRow>()
  const settings = await readSettings(db)
  const now = Date.now()
  const paidDate = input.paidDate ?? localDate(now, settings.planning_zone)
  if (period) assertInPeriod(period, paidDate)
  const amount = input.amountMinor ?? ob.amount_minor
  const expenseId = newId('me')
  const history = parseJsonSafe<unknown[]>(ob.state_history, [])
  history.push({ from: ob.state, to: 'paid', at: now, date: paidDate, expenseId })
  const expectedVersion = input.version ?? ob.version

  const [_, updatedOb] = await db.batch<ObligationRow>([
    db
      .prepare(
        'INSERT INTO personal_expenses (id, kind, direction, occurred_at, booking_date, amount_minor, currency, category, item_label, note, purpose, counts_in_daily, period_id, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
          " VALUES (?1, 'expense', 'out', ?2, ?3, ?4, 'MAD', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, 1, ?2, ?2)",
      )
      .bind(
        expenseId,
        now,
        paidDate,
        amount,
        ob.category ?? 'bills',
        ob.description,
        input.note ?? null,
        ob.purpose,
        ob.counts_in_daily,
        period?.id ?? null,
        'obpay:' + ob.id + ':' + ob.version,
      ),
    db
      .prepare(
        "UPDATE money_obligations SET state = 'paid', state_effective_date = ?1, state_reason = ?2, state_history = ?3, payment_expense_id = ?4, version = version + 1, updated_at = ?5" +
          " WHERE id = ?6 AND state = 'pending' AND version = ?7 RETURNING *",
      )
      .bind(paidDate, input.note ?? null, JSON.stringify(history), expenseId, now, ob.id, expectedVersion),
    // A stale payment must not leave its expense committed while the bill stays pending.
    guardStatement(db, "EXISTS (SELECT 1 FROM money_obligations WHERE id = ? AND state = 'paid' AND payment_expense_id = ?)", [ob.id, expenseId]),
    ...(period ? [touchPeriod(db, period.id, now)] : []),
    bumpRevision(db),
  ]).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!updatedOb?.results[0]) throw conflict()
  return c.json(obligationDto(updatedOb.results[0]))
})

const waiveBody = z.object({
  reason: optText(300),
  version: z.number().int().positive().optional(),
})

moneyRoutes.post('/native/money/obligations/:id/waive', async (c) => {
  const id = readId(c)
  const input = await readBody(c, waiveBody)
  const db = c.env.DB
  const ob = await db.prepare('SELECT * FROM money_obligations WHERE id = ?').bind(id).first<ObligationRow>()
  if (!ob) throw notFound()
  if (ob.state !== 'pending') throw new ApiError(409, 'obligation_not_pending', 'Only pending obligations can be waived.')
  const settings = await readSettings(db)
  const now = Date.now()
  const today = localDate(now, settings.planning_zone)
  const history = parseJsonSafe<unknown[]>(ob.state_history, [])
  history.push({ from: ob.state, to: 'waived', at: now, date: today, reason: input.reason ?? null })
  const expectedVersion = input.version ?? ob.version

  const [updated] = await db.batch<ObligationRow>([
    db
      .prepare(
        "UPDATE money_obligations SET state = 'waived', state_effective_date = ?1, state_reason = ?2, state_history = ?3, version = version + 1, updated_at = ?4" +
          " WHERE id = ?5 AND state = 'pending' AND version = ?6 RETURNING *",
      )
      .bind(today, input.reason ?? null, JSON.stringify(history), now, ob.id, expectedVersion),
    touchPeriodByRange(db, ob.period_start, ob.period_end, now),
    bumpRevision(db),
  ])
  if (!updated?.results[0]) throw conflict()
  return c.json(obligationDto(updated.results[0]))
})

moneyRoutes.post('/native/money/obligations/:id/undo', async (c) => {
  const id = readId(c)
  const db = c.env.DB
  const ob = await db.prepare('SELECT * FROM money_obligations WHERE id = ?').bind(id).first<ObligationRow>()
  if (!ob) throw notFound()
  if (ob.state === 'pending') return c.json(obligationDto(ob))
  const settings = await readSettings(db)
  const now = Date.now()
  const today = localDate(now, settings.planning_zone)
  const history = parseJsonSafe<unknown[]>(ob.state_history, [])
  history.push({ from: ob.state, to: 'pending', at: now, date: today, undoneExpenseId: ob.payment_expense_id })

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "UPDATE money_obligations SET state = 'pending', state_effective_date = ?1, state_reason = NULL, state_history = ?2, payment_expense_id = NULL, version = version + 1, updated_at = ?3" +
          ' WHERE id = ?4 AND version = ?5 RETURNING *',
      )
      .bind(today, JSON.stringify(history), now, ob.id, ob.version),
  ]
  if (ob.payment_expense_id) {
    statements.push(
      db
        .prepare('UPDATE personal_expenses SET deleted_at = ?1, version = version + 1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL')
        .bind(now, ob.payment_expense_id),
    )
  }
  statements.splice(1, 0, guardStatement(db, "EXISTS (SELECT 1 FROM money_obligations WHERE id = ? AND state = 'pending' AND version = ?)", [ob.id, ob.version + 1]))
  statements.push(touchPeriodByRange(db, ob.period_start, ob.period_end, now))
  statements.push(bumpRevision(db))
  const [updated] = await db.batch<ObligationRow>(statements).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!updated?.results[0]) throw conflict()
  return c.json(obligationDto(updated.results[0]))
})

// ------------------------------------------------------------- budget & caps

const budgetBody = z.object({
  periodId: z.string().trim().min(1).max(64).optional(),
  savingsTargetMinor: nonNegMinor.optional(),
  emergencyTargetMinor: nonNegMinor.optional(),
  allocations: z.record(z.string().min(1).max(64), nonNegMinor).optional(),
})

moneyRoutes.put('/native/money/budget', async (c) => {
  const input = await readBody(c, budgetBody)
  const db = c.env.DB
  const period = await resolvePeriod(db, input.periodId)
  if (!period) throw invalid('Initialize a Money period first.')
  const existing = await db
    .prepare('SELECT * FROM money_budget_plans WHERE period_id = ? ORDER BY version DESC LIMIT 1')
    .bind(period.id)
    .first<BudgetPlanRow>()
  const now = Date.now()

  if (existing) {
    await db.batch([
      db
        .prepare(
          'UPDATE money_budget_plans SET allocations = ?1, savings_target_minor = ?2, emergency_target_minor = ?3, version = version + 1, updated_at = ?4 WHERE id = ?5',
        )
        .bind(
          JSON.stringify(input.allocations ?? parseJsonSafe(existing.allocations, {})),
          input.savingsTargetMinor ?? existing.savings_target_minor ?? 0,
          input.emergencyTargetMinor ?? existing.emergency_target_minor ?? 0,
          now,
          existing.id,
        ),
      bumpRevision(db),
    ])
  } else {
    await db.batch([
      db
        .prepare(
          "INSERT INTO money_budget_plans (id, period_id, currency, allocations, savings_target_minor, emergency_target_minor, version, created_at, updated_at) VALUES (?1, ?2, 'MAD', ?3, ?4, ?5, 1, ?6, ?6)",
        )
        .bind(
          newId('mbp'),
          period.id,
          JSON.stringify(input.allocations ?? {}),
          input.savingsTargetMinor ?? 0,
          input.emergencyTargetMinor ?? 0,
          now,
        ),
      bumpRevision(db),
    ])
  }
  const saved = await db
    .prepare('SELECT * FROM money_budget_plans WHERE period_id = ? ORDER BY version DESC LIMIT 1')
    .bind(period.id)
    .first<BudgetPlanRow>()
  return c.json({
    id: saved!.id,
    allocations: parseJsonSafe<Record<string, number>>(saved!.allocations, {}),
    savingsTargetMinor: saved!.savings_target_minor ?? 0,
    emergencyTargetMinor: saved!.emergency_target_minor ?? 0,
    version: saved!.version,
  })
})

const capBody = z.object({
  category: z.string().trim().min(1).max(64),
  capMinor: nonNegMinor.nullable(),
})

moneyRoutes.put('/native/money/caps', async (c) => {
  const input = await readBody(c, capBody)
  const db = c.env.DB
  if (!isMoneyCategory(input.category)) {
    // Removing a cap imported under an older category stays possible.
    const existing = input.capMinor === null
      ? await db.prepare('SELECT category FROM money_category_caps WHERE category = ?').bind(input.category).first()
      : null
    if (!existing) throw invalid('Choose a supported category.')
  }
  const now = Date.now()
  if (input.capMinor === null) {
    await db.batch([
      db.prepare('DELETE FROM money_category_caps WHERE category = ?').bind(input.category),
      bumpRevision(db),
    ])
  } else {
    await db.batch([
      db
        .prepare(
          'INSERT INTO money_category_caps (category, cap_minor, updated_at) VALUES (?1, ?2, ?3)' +
            ' ON CONFLICT(category) DO UPDATE SET cap_minor = excluded.cap_minor, updated_at = excluded.updated_at',
        )
        .bind(input.category, input.capMinor, now),
      bumpRevision(db),
    ])
  }
  const rows = await all<{ category: string; cap_minor: number }>(
    db.prepare('SELECT category, cap_minor FROM money_category_caps ORDER BY category'),
  )
  return c.json({ caps: rows.map((r) => ({ category: r.category, capMinor: r.cap_minor })) })
})

// ------------------------------------------------------ day close & rollover

const dayCloseBody = z.object({
  periodId: z.string().trim().min(1).max(64).optional(),
  closeDate: planDate.optional(),
  note: optText(500),
  operationId: z.string().trim().min(1).max(128).optional(),
})

moneyRoutes.post('/native/money/day-close', async (c) => {
  const input = await readBody(c, dayCloseBody)
  const db = c.env.DB
  const opId = input.operationId ?? 'dc:' + crypto.randomUUID()
  const existing = await db
    .prepare('SELECT * FROM money_day_closes WHERE operation_id = ?')
    .bind(opId)
    .first<DayCloseRow>()
  if (existing) {
    return c.json({
      id: existing.id,
      closeDate: existing.close_date,
      activeDateAfter: existing.active_date_after,
      lifecycleAfter: existing.lifecycle_after,
      isFinalDay: existing.is_final_day === 1,
    })
  }

  const period = await resolvePeriod(db, input.periodId)
  if (!period) throw invalid('No Money period found.')
  if (period.lifecycle !== 'tracking') throw new ApiError(409, 'period_not_tracking', 'This period is no longer tracking.')

  const closeDate = input.closeDate ?? period.active_date
  if (closeDate < period.start_date || closeDate > period.end_date) {
    throw invalid('Close date must be inside the period.')
  }
  const already = await db
    .prepare('SELECT id FROM money_day_closes WHERE period_id = ?1 AND close_date = ?2')
    .bind(period.id, closeDate)
    .first()
  if (already) throw new ApiError(409, 'day_already_closed', 'That day is already closed.')
  if (closeDate > period.active_date) {
    throw invalid('Close ' + period.active_date + ' first; days are closed in order.')
  }
  // Closing an earlier day records it but never moves the active date backward.
  const advances = closeDate === period.active_date

  const snap = await computePeriodSnapshot(db, period, closeDate)
  const reserves =
    snap.recordedCashMinor === null
      ? null
      : calculateMoneyReserves({
          recordedCashMinor: snap.recordedCashMinor,
          unpaidCommitmentsMinor: snap.unpaidCommitmentsMinor,
          savingsTargetMinor: snap.savingsTargetMinor,
          savingsFundedMinor: snap.savingsFundedMinor,
          emergencyTargetMinor: snap.emergencyTargetMinor,
          emergencyUsedMinor: snap.emergencyUsedMinor,
        })
  const dailyRef = await computeDailyAllowance(db, period, closeDate, snap)
  const dayMoves = await all<{ id: string }>(
    db
      .prepare('SELECT id FROM personal_expenses WHERE period_id = ?1 AND deleted_at IS NULL AND booking_date = ?2')
      .bind(period.id, closeDate),
  )

  const isFinalDay = advances && closeDate >= period.end_date
  const nextDate = !advances ? period.active_date : isFinalDay ? closeDate : addDays(closeDate, 1)
  const nextLifecycle = isFinalDay ? 'ended' : 'tracking'
  const now = Date.now()
  const closeId = newId('mdc')

  const snapshot = {
    closeDate,
    recordedCashMinor: snap.recordedCashMinor,
    reserves,
    dailyReference: dailyRef,
    dailyIncludedExpenseMinor: snap.dailyIncludedExpenseMinor,
  }

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT INTO money_day_closes (id, period_id, close_date, status, note, operation_id, close_fingerprint, expected_period_version, period_version_after, active_date_after, lifecycle_after, is_final_day, algorithm_version, baseline_version, included_movement_ids, snapshot, created_at)' +
          " VALUES (?1, ?2, ?3, 'closed', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ?13, ?14, ?15)",
      )
      .bind(
        closeId,
        period.id,
        closeDate,
        input.note ?? null,
        opId,
        period.id + ':' + closeDate,
        period.version,
        period.version + 1,
        nextDate,
        nextLifecycle,
        isFinalDay ? 1 : 0,
        MONEY_DAILY_REFERENCE_ALGORITHM,
        JSON.stringify(dayMoves.map((m) => m.id)),
        JSON.stringify(snapshot),
        now,
      ),
    db
      .prepare(
        'UPDATE money_periods SET active_date = ?1, lifecycle = ?2, version = version + 1, updated_at = ?3 WHERE id = ?4 AND version = ?5 RETURNING id',
      )
      .bind(nextDate, nextLifecycle, now, period.id, period.version),
    // The version also moves on ledger writes, so a concurrent movement or bill change invalidates this snapshot.
    guardStatement(db, 'EXISTS (SELECT 1 FROM money_periods WHERE id = ? AND version = ?)', [period.id, period.version + 1]),
  ]

  // Record next day's start-of-day baseline evidence when not final day and cash is known.
  if (advances && !isFinalDay && snap.recordedCashMinor !== null) {
    statements.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO money_day_start_baselines (id, period_id, date, version, algorithm_version, availability, cash_minor, commitments_minor, savings_target_minor, savings_funded_minor, emergency_target_minor, emergency_used_minor, inputs, created_at)' +
            " VALUES (?1, ?2, ?3, 1, ?4, 'available', ?5, ?6, ?7, ?8, ?9, ?10, '{}', ?11)",
        )
        .bind(
          newId('mdsb'),
          period.id,
          nextDate,
          MONEY_DAILY_REFERENCE_ALGORITHM,
          snap.recordedCashMinor,
          snap.unpaidCommitmentsMinor,
          snap.savingsTargetMinor,
          snap.savingsFundedMinor,
          snap.emergencyTargetMinor,
          snap.emergencyUsedMinor,
          now,
        ),
    )
  }

  statements.push(bumpRevision(db))
  const results = await db.batch<{ id?: string }>(statements).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!results[1]?.results?.[0]) throw conflict()

  return c.json(
    {
      id: closeId,
      closeDate,
      activeDateAfter: nextDate,
      lifecycleAfter: nextLifecycle,
      isFinalDay,
    },
    201,
  )
})

const rolloverBody = z.object({
  sourcePeriodId: z.string().trim().min(1).max(64).optional(),
  startDate: planDate.optional(),
  endDate: planDate.optional(),
  // EGA House stores 'verified_source'; 'verified' is accepted as an older alias.
  openingMode: z
    .enum(['carry_forward', 'verified_source', 'verified'])
    .default('carry_forward')
    .transform((mode) => (mode === 'verified' ? 'verified_source' : mode)),
  verifiedOpeningMinor: nonNegMinor.optional(),
  differenceAccepted: z.boolean().default(false),
  unpaidTreatment: z.enum(['keep_pending', 'carry_forward', 'cancel']).default('carry_forward'),
  note: optText(500),
  operationId: z.string().trim().min(1).max(128).optional(),
})

moneyRoutes.post('/native/money/rollover', async (c) => {
  const input = await readBody(c, rolloverBody)
  const db = c.env.DB
  const opId = input.operationId ?? 'ro:' + crypto.randomUUID()
  const existing = await db
    .prepare('SELECT * FROM money_period_rollovers WHERE operation_id = ?')
    .bind(opId)
    .first<{ id: string; successor_period_id: string }>()
  if (existing) return c.json({ rolloverId: existing.id, successorPeriodId: existing.successor_period_id })

  const source = await resolvePeriod(db, input.sourcePeriodId)
  if (!source) throw invalid('No source period to roll over.')
  if (source.lifecycle === 'rolled_over' || source.successor_period_id) {
    throw new ApiError(409, 'period_already_rolled_over', 'This period has already been rolled over.')
  }

  const range = defaultMoneyRolloverRange({ startDate: source.start_date, endDate: source.end_date })
  const startDate = input.startDate ?? range.startDate
  const endDate = input.endDate ?? range.endDate
  if (endDate < startDate) throw invalid('Successor end date must be on or after start date.')
  if (startDate <= source.end_date) throw invalid('The next period must start after this period ends (' + source.end_date + ').')
  const overlap = await db
    .prepare('SELECT id FROM money_periods WHERE id <> ?1 AND start_date <= ?3 AND end_date >= ?2 LIMIT 1')
    .bind(source.id, startDate, endDate)
    .first()
  if (overlap) throw new ApiError(409, 'period_overlap', 'The next period would overlap an existing Money period.')
  if (input.openingMode === 'verified_source' && input.verifiedOpeningMinor === undefined) {
    throw invalid('Enter the verified opening amount.')
  }

  const [snap, pendingObs, activeTemplates] = await Promise.all([
    computePeriodSnapshot(db, source, source.end_date),
    all<ObligationRow>(
      db
        .prepare("SELECT * FROM money_obligations WHERE " + OBLIGATION_IN_PERIOD + " AND state = 'pending'")
        .bind(source.start_date, source.end_date),
    ),
    all<TemplateRow>(
      db.prepare("SELECT * FROM money_obligation_templates WHERE lifecycle = 'active'"),
    ),
  ])

  const assessment = assessMoneyRollover({
    modeledClosingCashMinor: snap.recordedCashMinor,
    verifiedClosingCashMinor: input.openingMode === 'verified_source' ? (input.verifiedOpeningMinor ?? null) : null,
    differenceAccepted: input.differenceAccepted,
    pendingOccurrences: pendingObs.map((o) => ({ id: o.id, amountMinor: o.amount_minor })),
    unpaidTreatment: input.unpaidTreatment,
    openingMode: input.openingMode === 'verified_source' ? 'verified' : 'carry_forward',
  })
  if (!assessment.canProceed) {
    throw invalid([...assessment.blockers, ...assessment.choices].join(' '))
  }

  const openingMinor =
    input.openingMode === 'verified_source'
      ? input.verifiedOpeningMinor!
      : (snap.recordedCashMinor as number)

  const now = Date.now()
  const successorId = newId('mp')
  const openingId = newId('me')
  const rolloverId = newId('mpr')
  // EGA House: the successor active date is its start date.
  const successorActive = startDate

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT INTO money_periods (id, start_date, end_date, currency, timezone, active_date, lifecycle, initialization, opening_movement_id, day_start_setup_completed, version, created_at, updated_at)' +
          " VALUES (?1, ?2, ?3, 'MAD', ?4, ?5, 'tracking', ?8, ?6, 1, 1, ?7, ?7)",
      )
      .bind(
        successorId,
        startDate,
        endDate,
        source.timezone,
        successorActive,
        openingId,
        now,
        // EGA House: a verified opening keeps reconciled evidence; a carried one is initialized.
        input.openingMode === 'verified_source' ? 'reconciled' : 'initialized',
      ),
    db
      .prepare(
        'INSERT INTO personal_expenses (id, kind, direction, occurred_at, booking_date, amount_minor, currency, item_label, note, counts_in_daily, period_id, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
          " VALUES (?1, 'opening', 'in', ?2, ?3, ?4, 'MAD', 'Opening balance (rollover)', ?5, 0, ?6, ?7, ?7, 1, ?2, ?2)",
      )
      .bind(openingId, now, startDate, openingMinor, input.note ?? null, successorId, 'opening:' + successorId),
    db
      .prepare(
        "UPDATE money_periods SET lifecycle = 'rolled_over', successor_period_id = ?1, rolled_over_at = ?2, version = version + 1, updated_at = ?2 WHERE id = ?3 AND version = ?4 RETURNING id",
      )
      .bind(successorId, now, source.id, source.version),
    guardStatement(db, "EXISTS (SELECT 1 FROM money_periods WHERE id = ? AND lifecycle = 'rolled_over' AND successor_period_id = ?)", [source.id, successorId]),
  ]

  // Copy budget plan targets if source had one.
  if (snap.plan) {
    statements.push(
      db
        .prepare(
          "INSERT INTO money_budget_plans (id, period_id, currency, allocations, savings_target_minor, emergency_target_minor, version, created_at, updated_at) VALUES (?1, ?2, 'MAD', ?3, ?4, ?5, 1, ?6, ?6)",
        )
        .bind(
          newId('mbp'),
          successorId,
          snap.plan.allocations,
          snap.plan.savings_target_minor,
          snap.plan.emergency_target_minor,
          now,
        ),
    )
  }

  let carriedCount = 0
  let cancelledCount = 0
  for (const ob of pendingObs) {
    if (input.unpaidTreatment === 'carry_forward') {
      // EGA House: template-backed occurrences are regenerated by their template, so they are not carried.
      if (ob.template_id !== null) continue
      carriedCount += 1
      const due =
        ob.due_date === null
          ? null
          : (() => {
              const shifted = addDays(startDate, Math.max(0, daysBetween(source.start_date, ob.due_date)))
              return shifted > endDate ? endDate : shifted
            })()
      statements.push(
        db
          .prepare(
            'INSERT OR IGNORE INTO money_obligations (id, template_id, kind, description, amount_minor, currency, period_start, period_end, due_date, purpose, counts_in_daily, category, state, state_effective_date, state_history, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
              " VALUES (?1, NULL, ?2, ?3, ?4, 'MAD', ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?5, '[]', ?11, ?11, 1, ?12, ?12)",
          )
          .bind(
            newId('mo'),
            ob.kind,
            ob.description,
            ob.amount_minor,
            startDate,
            endDate,
            due,
            ob.purpose,
            ob.counts_in_daily,
            ob.category ?? (ob.kind === 'subscription' ? 'subscriptions' : 'bills'),
            'carry:' + ob.id + ':' + successorId,
            now,
          ),
      )
      // EGA House cancels the carried source occurrence and keeps the reason.
      statements.push(
        db
          .prepare("UPDATE money_obligations SET state = 'cancelled', state_effective_date = ?1, state_reason = 'Carried forward', version = version + 1, updated_at = ?2 WHERE id = ?3")
          .bind(source.end_date, now, ob.id),
      )
    } else if (input.unpaidTreatment === 'cancel') {
      cancelledCount += 1
      statements.push(
        db
          .prepare("UPDATE money_obligations SET state = 'cancelled', state_effective_date = ?1, state_reason = 'Cancelled at rollover', version = version + 1, updated_at = ?2 WHERE id = ?3")
          .bind(source.end_date, now, ob.id),
      )
    }
  }

  let generatedCount = 0
  for (const tpl of activeTemplates) {
    for (const occ of templateOccurrencesForRange(tpl, startDate, endDate)) {
      generatedCount += 1
      statements.push(
        db
          .prepare(
            'INSERT OR IGNORE INTO money_obligations (id, template_id, kind, description, amount_minor, currency, period_start, period_end, due_date, purpose, counts_in_daily, category, state, state_effective_date, state_history, idempotency_key, create_fingerprint, version, created_at, updated_at)' +
              " VALUES (?1, ?2, ?3, ?4, ?5, 'MAD', ?6, ?7, ?8, ?9, ?10, ?11, 'pending', ?6, '[]', ?12, ?12, 1, ?13, ?13)",
          )
          .bind(
            newId('mo'),
            tpl.id,
            tpl.kind,
            tpl.description,
            tpl.amount_minor,
            occ.periodStart,
            occ.periodEnd,
            occ.dueDate,
            tpl.purpose ?? 'fixed',
            tpl.counts_in_daily ?? 0,
            tpl.category ?? (tpl.kind === 'subscription' ? 'subscriptions' : 'bills'),
            'obligation-template:' + tpl.id + ':' + occ.periodStart,
            now,
          ),
      )
    }
  }

  statements.push(
    db
      .prepare(
        'INSERT INTO money_period_rollovers (id, source_period_id, successor_period_id, operation_id, request_fingerprint, opening_mode, opening_amount_minor, closing_cash_minor, closing_cutoff_date, unpaid_treatment, reconciliation_accepted_note, reconciliation, generated_occurrence_count, carried_occurrence_count, cancelled_occurrence_count, created_at)' +
          ' VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)',
      )
      .bind(
        rolloverId,
        source.id,
        successorId,
        opId,
        source.id + ':' + startDate + ':' + endDate,
        input.openingMode,
        openingMinor,
        snap.recordedCashMinor,
        source.end_date,
        input.unpaidTreatment,
        input.note ?? null,
        JSON.stringify(assessment),
        generatedCount,
        carriedCount,
        cancelledCount,
        now,
      ),
    bumpRevision(db),
  )

  const results = await db.batch<{ id?: string }>(statements).catch((error: unknown) => {
    if (isGuardFailure(error)) throw conflict()
    throw error
  })
  if (!results[2]?.results?.[0]) throw conflict()

  return c.json(
    {
      rolloverId,
      successorPeriodId: successorId,
      openingMinor,
      generatedCount,
      carriedCount,
      cancelledCount,
    },
    201,
  )
})
