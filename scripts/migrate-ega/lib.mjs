// Shared description of the EGA House -> Qamra match file.
// Plain Node (>= 22.19), no dependencies.

export const FORMAT = 'ega-export'
export const VERSION = 1

/**
 * Tables copied from Supabase, in foreign-key-safe load order.
 * columns lists [column, type] pairs kept in D1.
 * Types: text, int, bool, ts (timestamptz -> epoch ms), date, json, intarray.
 */
export const TABLES = [
  { name: 'areas', columns: [
    ['id', 'text'], ['name', 'text'], ['icon', 'text'], ['color', 'text'], ['description', 'text'],
    ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'projects', columns: [
    ['id', 'text'], ['area_id', 'text'], ['name', 'text'], ['description', 'text'], ['status', 'text'],
    ['archived_at', 'ts'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'routine_blocks', columns: [
    ['id', 'text'], ['title', 'text'], ['kind', 'text'], ['weekdays', 'intarray'],
    ['start_local_time', 'text'], ['end_local_time', 'text'], ['budget_minutes', 'int'],
    ['project_id', 'text'], ['area_id', 'text'], ['sort_order', 'int'], ['enabled', 'bool'],
    ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'tasks', columns: [
    ['id', 'text'], ['project_id', 'text'], ['goal_id', 'text'], ['title', 'text'], ['description', 'text'],
    ['blocked_reason', 'text'], ['status', 'text'], ['priority', 'text'], ['estimate_minutes', 'int'],
    ['focus_rank', 'int'], ['board_rank', 'text'], ['start_date', 'date'], ['due_date', 'date'],
    ['planned_for_date', 'date'], ['completed_at', 'ts'], ['archived_at', 'ts'],
    ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'task_recurrences', columns: [
    ['id', 'text'], ['task_id', 'text'], ['rule', 'text'], ['anchor_date', 'date'], ['timezone', 'text'],
    ['next_occurrence_date', 'date']] },
  { name: 'task_subtasks', columns: [
    ['id', 'text'], ['task_id', 'text'], ['title', 'text'], ['done', 'bool'], ['position', 'int'],
    ['completed_at', 'ts'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'task_dependencies', columns: [
    ['id', 'text'], ['task_id', 'text'], ['blocked_by_task_id', 'text'], ['created_at', 'ts']] },
  { name: 'daily_work_blocks', columns: [
    ['id', 'text'], ['local_date', 'date'], ['routine_block_id', 'text'], ['title', 'text'], ['kind', 'text'],
    ['starts_at', 'ts'], ['ends_at', 'ts'], ['budget_minutes', 'int'], ['project_id', 'text'],
    ['area_id', 'text'], ['status', 'text'], ['sort_order', 'int'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'daily_work_block_tasks', columns: [
    ['id', 'text'], ['daily_work_block_id', 'text'], ['local_date', 'date'], ['task_id', 'text'],
    ['sort_order', 'int'], ['created_at', 'ts']] },
  { name: 'task_sessions', columns: [
    ['id', 'text'], ['task_id', 'text'], ['work_block_id', 'text'], ['started_at', 'ts'], ['ended_at', 'ts'],
    ['duration_seconds', 'int'], ['handoff_note', 'text'], ['actor_kind', 'text'], ['actor_label', 'text'],
    ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_periods', columns: [
    ['id', 'text'], ['start_date', 'date'], ['end_date', 'date'], ['currency', 'text'], ['timezone', 'text'],
    ['active_date', 'date'], ['lifecycle', 'text'], ['initialization', 'text'], ['opening_movement_id', 'text'],
    ['day_start_setup_completed', 'bool'], ['successor_period_id', 'text'], ['rolled_over_at', 'ts'],
    ['finalization_reference', 'text'], ['provenance', 'json'], ['settings', 'json'], ['version', 'int'],
    ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'personal_expenses', columns: [
    ['id', 'text'], ['kind', 'text'], ['direction', 'text'], ['occurred_at', 'ts'], ['booking_date', 'date'],
    ['amount_minor', 'int'], ['currency', 'text'], ['category', 'text'], ['item_label', 'text'], ['note', 'text'],
    ['merchant', 'text'], ['need_vs_want', 'text'], ['payment_method', 'text'], ['purpose', 'text'],
    ['counts_in_daily', 'bool'], ['period_id', 'text'], ['idempotency_key', 'text'], ['create_fingerprint', 'text'],
    ['version', 'int'], ['deleted_at', 'ts'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_policy_versions', columns: [
    ['id', 'text'], ['period_id', 'text'], ['version', 'int'], ['effective_date', 'date'], ['policy', 'json'],
    ['created_at', 'ts']] },
  { name: 'money_day_start_baselines', columns: [
    ['id', 'text'], ['period_id', 'text'], ['date', 'date'], ['version', 'int'], ['policy_version_id', 'text'],
    ['algorithm_version', 'text'], ['availability', 'text'], ['unavailable_reason', 'text'], ['cash_minor', 'int'],
    ['commitments_minor', 'int'], ['savings_target_minor', 'int'], ['savings_funded_minor', 'int'],
    ['emergency_target_minor', 'int'], ['emergency_used_minor', 'int'], ['inputs', 'json'], ['created_at', 'ts']] },
  { name: 'money_day_closes', columns: [
    ['id', 'text'], ['period_id', 'text'], ['close_date', 'date'], ['status', 'text'], ['note', 'text'],
    ['operation_id', 'text'], ['close_fingerprint', 'text'], ['expected_period_version', 'int'],
    ['period_version_after', 'int'], ['active_date_after', 'date'], ['lifecycle_after', 'text'],
    ['is_final_day', 'bool'], ['algorithm_version', 'text'], ['policy_version_id', 'text'],
    ['policy_version', 'int'], ['baseline_version', 'int'], ['included_movement_ids', 'json'],
    ['snapshot', 'json'], ['created_at', 'ts']] },
  { name: 'money_obligation_templates', columns: [
    ['id', 'text'], ['kind', 'text'], ['description', 'text'], ['amount_minor', 'int'], ['currency', 'text'],
    ['cadence', 'text'], ['due_day_of_month', 'int'], ['due_weekday', 'int'], ['start_date', 'date'],
    ['end_date', 'date'], ['need_vs_want', 'text'], ['purpose', 'text'], ['counts_in_daily', 'bool'],
    ['category', 'text'], ['lifecycle', 'text'], ['idempotency_key', 'text'], ['create_fingerprint', 'text'],
    ['version', 'int'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_obligations', columns: [
    ['id', 'text'], ['template_id', 'text'], ['kind', 'text'], ['description', 'text'], ['amount_minor', 'int'],
    ['currency', 'text'], ['period_start', 'date'], ['period_end', 'date'], ['due_date', 'date'],
    ['need_vs_want', 'text'], ['purpose', 'text'], ['counts_in_daily', 'bool'], ['category', 'text'],
    ['state', 'text'], ['state_effective_date', 'date'], ['state_reason', 'text'], ['state_history', 'json'],
    ['payment_expense_id', 'text'], ['payment_evidence', 'json'], ['idempotency_key', 'text'],
    ['create_fingerprint', 'text'], ['version', 'int'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_budget_plans', columns: [
    ['id', 'text'], ['period_id', 'text'], ['currency', 'text'], ['allocations', 'json'],
    ['savings_target_minor', 'int'], ['emergency_target_minor', 'int'], ['coffee_weekly_spend_limit_minor', 'int'],
    ['coffee_weekly_visit_limit', 'int'], ['version', 'int'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_coffee_visits', columns: [
    ['id', 'text'], ['visit_key', 'text'], ['visit_fingerprint', 'text'], ['local_date', 'date'],
    ['timezone', 'text'], ['note', 'text'], ['version', 'int'], ['created_at', 'ts'], ['updated_at', 'ts']] },
  { name: 'money_coffee_visit_lines', columns: [
    ['id', 'text'], ['visit_id', 'text'], ['expense_id', 'text'], ['created_at', 'ts']] },
  { name: 'money_period_rollovers', columns: [
    ['id', 'text'], ['source_period_id', 'text'], ['successor_period_id', 'text'], ['operation_id', 'text'],
    ['request_fingerprint', 'text'], ['opening_mode', 'text'], ['opening_amount_minor', 'int'],
    ['closing_cash_minor', 'int'], ['closing_cutoff_date', 'date'], ['unpaid_treatment', 'text'],
    ['reconciliation_accepted_note', 'text'], ['unverified_days_note', 'text'], ['unverified_days_count', 'int'],
    ['reconciliation', 'json'], ['generated_occurrence_count', 'int'], ['carried_occurrence_count', 'int'],
    ['cancelled_occurrence_count', 'int'], ['created_at', 'ts']] },
  { name: 'money_period_rollover_bridges', columns: [
    ['id', 'text'], ['source_period_id', 'text'], ['destination_period_id', 'text'], ['movement_id', 'text'],
    ['correction_version', 'int'], ['identity', 'text'], ['amount_minor', 'int'], ['direction', 'text'],
    ['booking_date', 'date'], ['adjustment_expense_id', 'text'], ['applied', 'bool'], ['variance_reason', 'text'],
    ['created_at', 'ts']] },
  { name: 'money_import_adoptions', columns: [
    ['id', 'text'], ['snapshot_id', 'text'], ['snapshot_digest', 'text'], ['manifest_digest', 'text'],
    ['source_identity', 'text'], ['target_environment', 'text'], ['opening_strategy', 'text'],
    ['cutover_date', 'date'], ['status', 'text'], ['snapshot', 'json'], ['manifest', 'json'], ['approval', 'json'],
    ['applied_counts', 'json'], ['post_reconciliation', 'json'], ['created_at', 'ts'], ['updated_at', 'ts'],
    ['applied_at', 'ts']] },
  // Not a table in EGA House: user_preferences.category_caps, as { category, cap_minor } rows.
  { name: 'money_category_caps', columns: [['category', 'text'], ['cap_minor', 'int']] },
]

const DATE = /^\d{4}-\d{2}-\d{2}$/

export function toEpochMs(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('timestamp is not whole milliseconds: ' + value)
    return value
  }
  // Postgres text form: "2026-12-01 23:30:00.123456+00" -> ISO.
  let text = String(value).trim().replace(' ', 'T')
  text = text.replace(/([+-]\d{2})$/, '$1:00')
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(text)) text += 'Z'
  const ms = Date.parse(text)
  if (Number.isNaN(ms)) throw new Error('unreadable timestamp: ' + value)
  return ms
}

export function toDate(value) {
  if (value === null || value === undefined) return null
  const text = String(value).slice(0, 10)
  if (!DATE.test(text)) throw new Error('unreadable date: ' + value)
  return text
}

export function toInt(value) {
  if (value === null || value === undefined) return null
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(n)) throw new Error('not a whole number: ' + value)
  return n
}

export function toBool(value) {
  if (value === null || value === undefined) return null
  if (value === true || value === 't' || value === 'true' || value === 1) return 1
  if (value === false || value === 'f' || value === 'false' || value === 0) return 0
  throw new Error('unreadable boolean: ' + value)
}

function stableJson(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    JSON.parse(value)
    return value
  }
  return JSON.stringify(value)
}

/** Normalises one source row to D1-ready values (keyed by source column names). */
export function normalizeRow(table, row) {
  const out = {}
  for (const [column, type] of table.columns) {
    const value = row[column]
    switch (type) {
      case 'ts': out[column] = toEpochMs(value); break
      case 'date': out[column] = toDate(value); break
      case 'int': out[column] = toInt(value); break
      case 'bool': out[column] = toBool(value); break
      case 'json': out[column] = stableJson(value); break
      case 'intarray': {
        if (value === null || value === undefined) { out[column] = '[]'; break }
        const list = Array.isArray(value)
          ? value
          : String(value).replace(/^\{|\}$/g, '').split(',').filter(Boolean)
        out[column] = JSON.stringify(list.map((v) => toInt(v)))
        break
      }
      default: out[column] = value === null || value === undefined ? null : String(value)
    }
  }
  return out
}

/** Local calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDateOf(ms, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms))
  const get = (type) => parts.find((p) => p.type === type).value
  return get('year') + '-' + get('month') + '-' + get('day')
}

export function sessionSeconds(session) {
  if (session.duration_seconds !== null && session.duration_seconds !== undefined) return session.duration_seconds
  if (session.ended_at !== null && session.ended_at !== undefined) {
    return Math.max(0, Math.round((session.ended_at - session.started_at) / 1000))
  }
  return 0 // still running: counted once it stops
}

export function sortObject(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

const emptyBucket = () => ({ openingMinor: 0, inMinor: 0, outMinor: 0, cashMinor: 0, movements: 0 })

/**
 * Checksums that must agree between Supabase, the match file and D1.
 * rows: normalised rows keyed by source table name.
 * Money: per period, cash = opening + in - out over movements that are not soft-deleted.
 */
export function computeChecksums(rows, zone) {
  const rowCounts = {}
  for (const table of TABLES) rowCounts[table.name] = (rows[table.name] ?? []).length

  const taskProject = new Map((rows.tasks ?? []).map((t) => [t.id, t.project_id]))
  let totalSeconds = 0
  const byProject = {}
  const daily = new Set()
  for (const s of rows.task_sessions ?? []) {
    const seconds = sessionSeconds(s)
    totalSeconds += seconds
    const project = taskProject.get(s.task_id) ?? 'null'
    byProject[project] = (byProject[project] ?? 0) + seconds
    daily.add(localDateOf(s.started_at, zone) + '|' + project)
  }

  const periods = {}
  for (const p of rows.money_periods ?? []) {
    periods[p.id] = { startDate: p.start_date, endDate: p.end_date, ...emptyBucket() }
  }
  const unassigned = emptyBucket()
  let deletedMovements = 0
  for (const e of rows.personal_expenses ?? []) {
    if (e.deleted_at !== null && e.deleted_at !== undefined) { deletedMovements += 1; continue }
    const bucket = e.period_id
      ? (periods[e.period_id] ??= { startDate: null, endDate: null, ...emptyBucket() })
      : unassigned
    bucket.movements += 1
    if (e.kind === 'opening') bucket.openingMinor += e.amount_minor
    else if (e.direction === 'in') bucket.inMinor += e.amount_minor
    else bucket.outMinor += e.amount_minor
  }
  for (const bucket of [...Object.values(periods), unassigned]) {
    bucket.cashMinor = bucket.openingMinor + bucket.inMinor - bucket.outMinor
  }

  return {
    rowCounts,
    timer: { totalSeconds, secondsByEgaProject: sortObject(byProject), dailyRows: daily.size },
    money: { periods: sortObject(periods), unassigned, deletedMovements },
  }
}

export function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('unsafe number ' + value)
    return String(value)
  }
  return "'" + String(value).replaceAll("'", "''") + "'"
}

/** Compares two checksum objects and returns human-readable differences. */
export function diffChecksums(expected, actual, path = '') {
  const diffs = []
  const keys = new Set([...Object.keys(expected ?? {}), ...Object.keys(actual ?? {})])
  for (const key of [...keys].sort()) {
    const a = expected?.[key]
    const b = actual?.[key]
    if (a !== null && typeof a === 'object') {
      diffs.push(...diffChecksums(a, b ?? {}, path + key + '.'))
    } else if (a !== b) {
      diffs.push(path + key + ': expected ' + JSON.stringify(a) + ', found ' + JSON.stringify(b))
    }
  }
  return diffs
}
