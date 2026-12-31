import { Hono } from 'hono'
import { z } from 'zod'
import { all, bumpRevision, readSettings } from '../../db/rows'
import {
  distributeSession,
  emptyRhythm,
  mondayOf,
  percentChange,
  sessionSecondsWithin,
  WORK_RANGES,
  workWindow,
  type SessionSpan,
  type WorkRange,
} from '../../domain/analytics'
import { moneyCategoryLabel } from '../../domain/money'
import { addDays, daysBetween, localDate, startOfLocalDay } from '../../domain/time'
import { invalid, notFound } from '../errors'
import { readTaskCounts } from '../task-views'
import { type AppEnv, readBody } from './input'
import { computeDailyAllowance, computePeriodSnapshot, resolvePeriod } from './money'

export const analyticsRoutes = new Hono<AppEnv>()

// Owner and unknown sessions are the owner's own tracked time. Agent and system
// sessions (EGA House actor kinds) are reported separately, not mixed in.
const OWNER_ACTOR = "s.actor_kind IN ('owner', 'unknown')"
const STALE_PROJECT_DAYS = 14

type SessionRow = SessionSpan & {
  id: string
  task_id: string
  task_title: string
  project_id: string
  project_name: string
  actor_kind: string
  estimate_minutes: number | null
}


async function loadSessions(db: D1Database, fromMs: number | null, toMs: number): Promise<SessionRow[]> {
  const where = fromMs === null ? 's.started_at < ?1' : 's.started_at < ?2 AND COALESCE(s.ended_at, ?3) > ?1'
  const bindings = fromMs === null ? [toMs] : [fromMs, toMs, Date.now()]
  return all<SessionRow>(
    db
      .prepare(
        'SELECT s.id, s.task_id, s.started_at AS startedAt, s.ended_at AS endedAt, s.duration_seconds AS durationSeconds, s.actor_kind,' +
          ' t.title AS task_title, t.project_id, t.estimate_minutes, p.name AS project_name' +
          ' FROM task_sessions s JOIN tasks t ON t.id = s.task_id JOIN projects p ON p.id = t.project_id' +
          ' WHERE ' + where,
      )
      .bind(...bindings),
  )
}

analyticsRoutes.get('/native/analytics/work', async (c) => {
  const db = c.env.DB
  const rangeRaw = c.req.query('range') ?? '30d'
  if (!(WORK_RANGES as readonly string[]).includes(rangeRaw)) throw invalid('Unknown range.')
  const range = rangeRaw as WorkRange
  const projectId = c.req.query('projectId') || null
  const settings = await readSettings(db)
  const zone = settings.planning_zone
  const now = Date.now()
  const today = localDate(now, zone)

  const first = await db
    .prepare('SELECT MIN(started_at) AS first FROM task_sessions s WHERE ' + OWNER_ACTOR)
    .first<{ first: number | null }>()
  const firstDate = first?.first != null ? localDate(first.first, zone) : null
  const window = workWindow(range, today, firstDate)
  const startMs = startOfLocalDay(window.startDate, zone)
  const endMs = startOfLocalDay(addDays(today, 1), zone)
  const prevStartMs = window.previous ? startOfLocalDay(window.previous.startDate, zone) : null

  const sessions = await loadSessions(db, prevStartMs ?? (range === 'all' ? null : startMs), endMs)
  const owner = sessions.filter((s) => s.actor_kind === 'owner' || s.actor_kind === 'unknown')
  const other = sessions.filter((s) => !(s.actor_kind === 'owner' || s.actor_kind === 'unknown'))

  const inWindow = (s: SessionRow) => sessionSecondsWithin(s, startMs, endMs, now)
  const inPrevious = (s: SessionRow) => (prevStartMs === null ? 0 : sessionSecondsWithin(s, prevStartMs, startMs, now))

  let totalSeconds = 0
  let previousSeconds = 0
  let excludedOtherSeconds = 0
  const byDay = new Map<string, number>()
  const byProject = new Map<string, { projectId: string; name: string; seconds: number; previousSeconds: number }>()
  const byTask = new Map<string, { taskId: string; title: string; seconds: number; estimateMinutes: number | null }>()
  const activeDays = new Set<string>()
  const rhythm = emptyRhythm()

  // Analytics splits sessions at local midnight so chart buckets add up to the clipped total.
  // time_daily still stores each session under its starting day; Analytics does not change that history.
  for (const s of owner) {
    const cur = inWindow(s)
    const prev = inPrevious(s)
    totalSeconds += cur
    previousSeconds += prev
    if (cur > 0) {
      for (const [day, seconds] of distributeSession(rhythm, s, zone, startMs, endMs, now, cur)) {
        if (seconds <= 0) continue
        byDay.set(day, (byDay.get(day) ?? 0) + seconds)
        activeDays.add(day)
      }
    }
    const project = byProject.get(s.project_id) ?? { projectId: s.project_id, name: s.project_name, seconds: 0, previousSeconds: 0 }
    project.seconds += cur
    project.previousSeconds += prev
    byProject.set(s.project_id, project)
    if (projectId && s.project_id === projectId && cur > 0) {
      const task = byTask.get(s.task_id) ?? { taskId: s.task_id, title: s.task_title, seconds: 0, estimateMinutes: s.estimate_minutes }
      task.seconds += cur
      byTask.set(s.task_id, task)
    }
  }
  for (const s of other) excludedOtherSeconds += inWindow(s)

  const weekly = range === '90d' || range === 'ytd' || range === 'all'
  const series: { key: string; label: string; seconds: number; targetSeconds: number | null; days: number }[] = []
  const targetMinutes = (settings as { daily_target_minutes?: number | null }).daily_target_minutes ?? null
  if (!weekly) {
    for (let d = window.startDate; d <= today; d = addDays(d, 1)) {
      series.push({ key: d, label: d, seconds: byDay.get(d) ?? 0, targetSeconds: targetMinutes === null ? null : targetMinutes * 60, days: 1 })
    }
  } else {
    const weeks = new Map<string, { seconds: number; days: number }>()
    for (let d = window.startDate; d <= today; d = addDays(d, 1)) {
      const wk = mondayOf(d)
      const w = weeks.get(wk) ?? { seconds: 0, days: 0 }
      w.seconds += byDay.get(d) ?? 0
      w.days += 1
      weeks.set(wk, w)
    }
    for (const [wk, w] of [...weeks].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      series.push({ key: wk, label: wk, seconds: w.seconds, targetSeconds: targetMinutes === null ? null : targetMinutes * 60 * w.days, days: w.days })
    }
  }

  // Tasks completed in the window and in the previous window.
  const completed = await db
    .prepare(
      "SELECT SUM(CASE WHEN completed_at >= ?1 AND completed_at < ?2 THEN 1 ELSE 0 END) AS cur," +
        ' SUM(CASE WHEN ?3 IS NOT NULL AND completed_at >= ?3 AND completed_at < ?1 THEN 1 ELSE 0 END) AS prev' +
        " FROM tasks WHERE status = 'done' AND completed_at IS NOT NULL",
    )
    .bind(startMs, endMs, prevStartMs)
    .first<{ cur: number | null; prev: number | null }>()
  const currentCounts = await readTaskCounts(db,today,zone)

  // Estimated vs actual: tasks with an estimate that were completed in the window, all-time tracked time.
  const estimated = await all<{ id: string; estimate_minutes: number; actual: number }>(
    db
      .prepare(
        'SELECT t.id, t.estimate_minutes, COALESCE((SELECT SUM(COALESCE(s.duration_seconds, 0)) FROM task_sessions s WHERE s.task_id = t.id AND s.ended_at IS NOT NULL AND ' +
          OWNER_ACTOR +
          '), 0) AS actual' +
          " FROM tasks t WHERE t.status = 'done' AND t.completed_at >= ?1 AND t.completed_at < ?2 AND t.estimate_minutes IS NOT NULL AND t.estimate_minutes > 0",
      )
      .bind(startMs, endMs),
  )
  const estimateMinutes = estimated.reduce((a, r) => a + Number(r.estimate_minutes), 0)
  const actualMinutes = Math.round(estimated.reduce((a, r) => a + Number(r.actual), 0) / 60)

  // Active projects not touched recently.
  const projects = await all<{ id: string; name: string; last_started: number | null }>(
    db.prepare(
      "SELECT p.id, p.name, (SELECT MAX(s.started_at) FROM task_sessions s JOIN tasks t ON t.id = s.task_id WHERE t.project_id = p.id AND " +
        OWNER_ACTOR +
        ") AS last_started FROM projects p WHERE p.status = 'active' AND p.is_inbox = 0 ORDER BY p.name",
    ),
  )
  const staleProjects = projects
    .map((p) => ({
      projectId: p.id,
      name: p.name,
      lastSessionDate: p.last_started === null ? null : localDate(p.last_started, zone),
      daysSince: p.last_started === null ? null : daysBetween(localDate(p.last_started, zone), today),
    }))
    .filter((p) => p.daysSince === null || p.daysSince >= STALE_PROJECT_DAYS)
    .sort((a, b) => (b.daysSince ?? 1e9) - (a.daysSince ?? 1e9))
    .slice(0, 20)

  const projectsOut = [...byProject.values()]
    .filter((p) => p.seconds > 0 || p.previousSeconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 30)
    .map((p) => ({ ...p, sharePercent: totalSeconds > 0 ? Math.round((p.seconds / totalSeconds) * 1000) / 10 : 0 }))

  return c.json({
    range,
    zone,
    today,
    window: { startDate: window.startDate, endDate: window.endDate, dayCount: window.dayCount },
    previousWindow: window.previous,
    totals: {
      totalSeconds,
      previousSeconds: window.previous ? previousSeconds : null,
      deltaSeconds: window.previous ? totalSeconds - previousSeconds : null,
      deltaPercent: window.previous ? percentChange(totalSeconds, previousSeconds) : null,
      dailyAverageSeconds: Math.round(totalSeconds / window.dayCount),
      previousDailyAverageSeconds: window.previous ? Math.round(previousSeconds / window.dayCount) : null,
      activeDays: activeDays.size,
      excludedOtherActorSeconds: excludedOtherSeconds,
    },
    dailyTargetMinutes: targetMinutes,
    bucket: weekly ? 'week' : 'day',
    series,
    projects: projectsOut,
    drilldown: projectId
      ? {
          projectId,
          projectName: byProject.get(projectId)?.name ?? null,
          tasks: [...byTask.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 50),
        }
      : null,
    rhythm: rhythm.map((row) => row.map((v) => Math.round(v))),
    tasks: {
      completed: Number(completed?.cur ?? 0),
      previousCompleted: window.previous ? Number(completed?.prev ?? 0) : null,
      blockedNow: currentCounts.blocked,
      currentCounts,
    },
    estimates: {
      taskCount: estimated.length,
      estimateMinutes,
      actualMinutes,
      enoughData: estimated.length >= 3,
    },
    staleProjects,
    staleAfterDays: STALE_PROJECT_DAYS,
  })
})

const targetBody = z.object({ dailyTargetMinutes: z.number().int().min(1).max(1440).nullable() })

analyticsRoutes.put('/native/analytics/target', async (c) => {
  const input = await readBody(c, targetBody)
  const db = c.env.DB
  await db.batch([
    db.prepare('UPDATE settings SET daily_target_minutes = ?1 WHERE id = 1').bind(input.dailyTargetMinutes),
    bumpRevision(db),
  ])
  return c.json({ dailyTargetMinutes: input.dailyTargetMinutes })
})

analyticsRoutes.get('/native/analytics/money', async (c) => {
  const db = c.env.DB
  const settings = await readSettings(db)
  const today = localDate(Date.now(), settings.planning_zone)
  const requested = c.req.query('periodId')
  const periods = await all<{ id: string; start_date: string; end_date: string; lifecycle: string }>(
    db.prepare('SELECT id, start_date, end_date, lifecycle FROM money_periods ORDER BY start_date DESC LIMIT 36'),
  )
  const period = await resolvePeriod(db, requested)
  if (requested && !period) throw notFound()
  if (!period) return c.json({ hasPeriod: false, today, periods: [] })

  const live = (kind?: string) =>
    "period_id = ?1 AND deleted_at IS NULL" + (kind ? " AND kind = '" + kind + "'" : '')

  const [totals, byDay, byCategory, needWant, plan, caps, obligations] = await Promise.all([
    db
      .prepare(
        'SELECT' +
          " COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS spend," +
          " COALESCE(SUM(CASE WHEN kind = 'expense' AND counts_in_daily = 1 THEN amount_minor ELSE 0 END), 0) AS daily_spend," +
          " COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income," +
          " COALESCE(SUM(CASE WHEN kind = 'savings_transfer' THEN amount_minor ELSE 0 END), 0) AS savings," +
          " COALESCE(SUM(CASE WHEN kind = 'opening' THEN amount_minor ELSE 0 END), 0) AS opening," +
          ' COUNT(*) AS movements' +
          ' FROM personal_expenses WHERE ' + live(),
      )
      .bind(period.id)
      .first<{ spend: number; daily_spend: number; income: number; savings: number; opening: number; movements: number }>(),
    all<{ booking_date: string; spend: number; daily_spend: number }>(
      db
        .prepare(
          "SELECT booking_date, SUM(amount_minor) AS spend, SUM(CASE WHEN counts_in_daily = 1 THEN amount_minor ELSE 0 END) AS daily_spend" +
            ' FROM personal_expenses WHERE ' + live('expense') +
            ' GROUP BY booking_date ORDER BY booking_date',
        )
        .bind(period.id),
    ),
    all<{ category: string; spend: number }>(
      db
        .prepare(
          "SELECT COALESCE(category, 'other') AS category, SUM(amount_minor) AS spend FROM personal_expenses WHERE " +
            live('expense') +
            ' GROUP BY 1 ORDER BY spend DESC',
        )
        .bind(period.id),
    ),
    all<{ need_vs_want: string | null; spend: number; n: number }>(
      db
        .prepare(
          'SELECT need_vs_want, SUM(amount_minor) AS spend, COUNT(*) AS n FROM personal_expenses WHERE ' +
            live('expense') +
            ' GROUP BY need_vs_want',
        )
        .bind(period.id),
    ),
    db
      .prepare('SELECT allocations, savings_target_minor FROM money_budget_plans WHERE period_id = ? ORDER BY version DESC LIMIT 1')
      .bind(period.id)
      .first<{ allocations: string; savings_target_minor: number | null }>(),
    all<{ category: string; cap_minor: number }>(db.prepare('SELECT category, cap_minor FROM money_category_caps')),
    all<{ id: string; description: string; amount_minor: number; state: string; purpose: string; due_date: string | null }>(
      db
        .prepare(
          'SELECT id, description, amount_minor, state, purpose, due_date FROM money_obligations' +
            ' WHERE COALESCE(due_date, period_start) >= ?1 AND COALESCE(due_date, period_start) <= ?2',
        )
        .bind(period.start_date, period.end_date),
    ),
  ])

  const selectedDate = today >= period.start_date && today <= period.end_date ? today : period.active_date
  const snap = await computePeriodSnapshot(db, period, selectedDate)
  const allowance = await computeDailyAllowance(db, period, selectedDate, snap)
  const referenceMinor =
    allowance.available && allowance.allowanceAvailable ? allowance.referenceMinor : null

  const spendByDate = new Map(byDay.map((d) => [d.booking_date, d]))
  const lastDay = today < period.end_date ? today : period.end_date
  const days: { date: string; spendMinor: number; dailySpendMinor: number }[] = []
  for (let d = period.start_date; d <= lastDay && days.length < 400; d = addDays(d, 1)) {
    const row = spendByDate.get(d)
    days.push({ date: d, spendMinor: Number(row?.spend ?? 0), dailySpendMinor: Number(row?.daily_spend ?? 0) })
  }
  const elapsedDays = days.length || 1

  let allocations: Record<string, number> = {}
  try {
    allocations = plan ? (JSON.parse(plan.allocations) as Record<string, number>) : {}
  } catch {
    allocations = {}
  }
  const capMap = new Map(caps.map((c2) => [c2.category, Number(c2.cap_minor)]))
  const categories = new Set<string>([...byCategory.map((r) => r.category), ...Object.keys(allocations), ...capMap.keys()])
  const spendMap = new Map(byCategory.map((r) => [r.category, Number(r.spend)]))
  const categoryRows = [...categories]
    .map((category) => ({
      category,
      label: moneyCategoryLabel(category),
      spendMinor: spendMap.get(category) ?? 0,
      allocationMinor: allocations[category] ?? null,
      capMinor: capMap.get(category) ?? null,
    }))
    .filter((r) => r.spendMinor > 0 || r.allocationMinor !== null || r.capMinor !== null)
    .sort((a, b) => b.spendMinor - a.spendMinor)

  const split = { needMinor: 0, wantMinor: 0, unsetMinor: 0, needCount: 0, wantCount: 0, unsetCount: 0 }
  for (const r of needWant) {
    if (r.need_vs_want === 'need') {
      split.needMinor = Number(r.spend)
      split.needCount = Number(r.n)
    } else if (r.need_vs_want === 'want') {
      split.wantMinor = Number(r.spend)
      split.wantCount = Number(r.n)
    } else {
      split.unsetMinor += Number(r.spend)
      split.unsetCount += Number(r.n)
    }
  }

  const fixed = obligations.filter((o) => o.purpose === 'fixed' && o.state !== 'cancelled')
  const sumState = (states: string[]) => {
    const rows = fixed.filter((o) => states.includes(o.state))
    return { count: rows.length, amountMinor: rows.reduce((a, o) => a + Number(o.amount_minor), 0) }
  }
  const fixedTotal = fixed.reduce((a, o) => a + Number(o.amount_minor), 0)
  const income = Number(totals?.income ?? 0)

  // Month comparison: only when another period exists.
  const index = periods.findIndex((p) => p.id === period.id)
  const previousPeriod = index >= 0 ? periods[index + 1] : undefined
  let comparison: null | { periodId: string; startDate: string; endDate: string; spendMinor: number; incomeMinor: number; savingsMinor: number; netCashflowMinor: number } = null
  if (periods.length > 1 && previousPeriod) {
    const prev = await db
      .prepare(
        'SELECT' +
          " COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS spend," +
          " COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income," +
          " COALESCE(SUM(CASE WHEN kind = 'savings_transfer' THEN amount_minor ELSE 0 END), 0) AS savings" +
          ' FROM personal_expenses WHERE ' + live(),
      )
      .bind(previousPeriod.id)
      .first<{ spend: number; income: number; savings: number }>()
    comparison = {
      periodId: previousPeriod.id,
      startDate: previousPeriod.start_date,
      endDate: previousPeriod.end_date,
      spendMinor: Number(prev?.spend ?? 0),
      incomeMinor: Number(prev?.income ?? 0),
      savingsMinor: Number(prev?.savings ?? 0),
      netCashflowMinor: Number(prev?.income ?? 0) - Number(prev?.spend ?? 0) - Number(prev?.savings ?? 0),
    }
  }

  const spend = Number(totals?.spend ?? 0)
  const savings = Number(totals?.savings ?? 0)
  return c.json({
    hasPeriod: true,
    today,
    period: { id: period.id, startDate: period.start_date, endDate: period.end_date, lifecycle: period.lifecycle },
    periods: periods.map((p) => ({ id: p.id, startDate: p.start_date, endDate: p.end_date, lifecycle: p.lifecycle })),
    totals: {
      spendMinor: spend,
      incomeMinor: income,
      savingsMinor: savings,
      netCashflowMinor: income - spend - savings,
      savingsRatePercent: income > 0 ? Math.round((savings / income) * 1000) / 10 : null,
      savingsTargetMinor: plan?.savings_target_minor ?? null,
      movementCount: Number(totals?.movements ?? 0),
      averageDailySpendMinor: Math.round(spend / elapsedDays),
    },
    daily: {
      days,
      allowanceMinor: referenceMinor,
      allowanceDate: selectedDate,
      allowanceAvailable: referenceMinor !== null,
    },
    categories: categoryRows,
    needVsWant: split,
    fixedBills: {
      totalMinor: fixedTotal,
      paid: sumState(['paid']),
      pending: sumState(['pending']),
      waived: sumState(['waived']),
      shareOfIncomePercent: income > 0 ? Math.round((fixedTotal / income) * 1000) / 10 : null,
      shareOfSpendPercent: spend > 0 ? Math.round((fixedTotal / spend) * 1000) / 10 : null,
    },
    comparison,
    comparisonAvailable: periods.length > 1,
  })
})
