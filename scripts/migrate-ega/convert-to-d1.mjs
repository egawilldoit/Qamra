#!/usr/bin/env node
// Offline converter: ega-export.json -> import.sql + checksums.json.
//
//   node scripts/migrate-ega/convert-to-d1.mjs ega-export.json [--out import.sql] [--checksums checksums.json] [--zone Africa/Casablanca]
//
// Validates the match file, converts Postgres types to SQLite, checks foreign keys,
// and writes deterministic SQL. Every insert is INSERT OR IGNORE, so loading the
// same file twice changes nothing. EGA projects are matched to existing Qamra
// projects through project_links (connection 'ega', identity 'ega_project') when
// D1 loads the file, so links to T3 threads and Hermes bots stay intact.

import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  FORMAT, TABLES, VERSION, computeChecksums, diffChecksums, localDateOf, normalizeRow, sessionSeconds, sqlLiteral,
} from './lib.mjs'

export class ConvertError extends Error {}

const TASK_STATUSES = new Set(['todo', 'in_progress', 'review', 'done', 'blocked', 'canceled'])
const PRIORITIES = new Set(['low', 'medium', 'high', 'urgent'])
const PROJECT_STATUSES = new Set(['planned', 'active', 'done', 'paused', 'archived'])

export function convert(file, options = {}) {
  const problems = []
  const fail = (message) => problems.push(message)
  if (file?.format !== FORMAT) throw new ConvertError('Not an ega-export match file.')
  if (file.version !== VERSION) throw new ConvertError('Unsupported match file version: ' + file.version)
  const zone = options.zone ?? file.planningZone ?? 'Africa/Casablanca'

  const rows = {}
  for (const table of TABLES) {
    const source = file.tables?.[table.name]
    if (!Array.isArray(source)) throw new ConvertError('Match file has no table ' + table.name)
    rows[table.name] = source.map((row, i) => {
      try {
        return normalizeRow(table, row)
      } catch (error) {
        throw new ConvertError(table.name + '[' + i + ']: ' + error.message)
      }
    })
    const key = table.name === 'money_category_caps' ? 'category' : 'id'
    rows[table.name].sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0))
  }

  const ids = (name) => new Set(rows[name].map((r) => r.id))
  const ref = (name, column, target, { required = false } = {}) => {
    const known = ids(target)
    for (const row of rows[name]) {
      const value = row[column]
      if (value === null) {
        if (required) fail(name + ' ' + row.id + ': ' + column + ' is empty')
      } else if (!known.has(value)) {
        fail(name + ' ' + row.id + ': ' + column + ' ' + value + ' is not in ' + target)
      }
    }
  }
  ref('projects', 'area_id', 'areas')
  ref('tasks', 'project_id', 'projects', { required: true })
  ref('task_recurrences', 'task_id', 'tasks', { required: true })
  ref('task_subtasks', 'task_id', 'tasks', { required: true })
  ref('task_dependencies', 'task_id', 'tasks', { required: true })
  ref('task_dependencies', 'blocked_by_task_id', 'tasks', { required: true })
  ref('routine_blocks', 'project_id', 'projects')
  ref('routine_blocks', 'area_id', 'areas')
  ref('daily_work_blocks', 'routine_block_id', 'routine_blocks')
  ref('daily_work_blocks', 'project_id', 'projects')
  ref('daily_work_blocks', 'area_id', 'areas')
  ref('daily_work_block_tasks', 'daily_work_block_id', 'daily_work_blocks', { required: true })
  ref('daily_work_block_tasks', 'task_id', 'tasks', { required: true })
  ref('task_sessions', 'task_id', 'tasks', { required: true })
  ref('task_sessions', 'work_block_id', 'daily_work_blocks')
  ref('personal_expenses', 'period_id', 'money_periods')
  ref('money_periods', 'successor_period_id', 'money_periods')
  ref('money_policy_versions', 'period_id', 'money_periods', { required: true })
  ref('money_day_start_baselines', 'period_id', 'money_periods', { required: true })
  ref('money_day_start_baselines', 'policy_version_id', 'money_policy_versions')
  ref('money_day_closes', 'period_id', 'money_periods', { required: true })
  ref('money_obligations', 'template_id', 'money_obligation_templates')
  ref('money_obligations', 'payment_expense_id', 'personal_expenses')
  ref('money_budget_plans', 'period_id', 'money_periods', { required: true })
  ref('money_coffee_visit_lines', 'visit_id', 'money_coffee_visits', { required: true })
  ref('money_coffee_visit_lines', 'expense_id', 'personal_expenses', { required: true })
  ref('money_period_rollovers', 'source_period_id', 'money_periods', { required: true })
  ref('money_period_rollovers', 'successor_period_id', 'money_periods', { required: true })
  ref('money_period_rollover_bridges', 'source_period_id', 'money_periods', { required: true })
  ref('money_period_rollover_bridges', 'destination_period_id', 'money_periods', { required: true })
  ref('money_period_rollover_bridges', 'adjustment_expense_id', 'personal_expenses')

  for (const t of rows.tasks) {
    if (!TASK_STATUSES.has(t.status)) fail('tasks ' + t.id + ': unknown status ' + t.status)
    if (!PRIORITIES.has(t.priority)) fail('tasks ' + t.id + ': unknown priority ' + t.priority)
  }
  for (const p of rows.projects) {
    if (!PROJECT_STATUSES.has(p.status)) fail('projects ' + p.id + ': unknown status ' + p.status)
  }
  for (const s of rows.task_sessions) {
    if (s.started_at === null) fail('task_sessions ' + s.id + ': started_at is empty')
    if (s.ended_at !== null && s.ended_at < s.started_at) fail('task_sessions ' + s.id + ': ends before it starts')
    if (s.duration_seconds !== null && s.duration_seconds < 0) fail('task_sessions ' + s.id + ': negative duration')
  }
  const open = rows.task_sessions.filter((s) => s.ended_at === null)
  if (open.length > 1) fail('task_sessions: ' + open.length + ' timers are running; D1 allows one')
  if (open.length === 1 && !options.allowOpenTimer) {
    fail('task_sessions: a timer is still running in EGA House (session ' + open[0].id + '). Stop it before the final export, or pass --allow-open-timer for a dry run.')
  }

  // Money must be whole centimes.
  for (const table of TABLES) {
    for (const [column, type] of table.columns) {
      if (type !== 'int' || !column.endsWith('_minor')) continue
      for (const row of rows[table.name]) {
        const v = row[column]
        if (v !== null && !Number.isSafeInteger(v)) fail(table.name + ': ' + column + ' is not whole centimes')
      }
    }
  }
  for (const e of rows.personal_expenses) {
    if (e.amount_minor === null) fail('personal_expenses ' + e.id + ': amount_minor is empty')
    else if (e.kind === 'opening' ? e.amount_minor < 0 : e.amount_minor < 1) {
      fail('personal_expenses ' + e.id + ': amount_minor ' + e.amount_minor + ' is out of range')
    }
    if (e.currency !== 'MAD') fail('personal_expenses ' + e.id + ': currency ' + e.currency + ' is not MAD')
  }
  for (const c of rows.money_category_caps) {
    if (c.cap_minor === null || c.cap_minor < 0) fail('money_category_caps ' + c.category + ': invalid cap')
  }

  const checksums = computeChecksums(rows, zone)
  if (file.checksums) {
    const drift = diffChecksums(file.checksums, checksums)
    if (drift.length > 0) fail('match file checksums do not match its rows:\n  ' + drift.join('\n  '))
  }
  if (problems.length > 0) throw new ConvertError('The match file cannot be imported:\n- ' + problems.join('\n- '))

  const sql = buildSql(rows, zone, file)
  return { sql, checksums: { format: FORMAT, version: VERSION, planningZone: zone, exportedAt: file.exportedAt ?? null, ...checksums } }
}

/** Qamra project id for an EGA project id, resolved when D1 runs the statement. */
const qamraProject = (egaId) =>
  egaId === null
    ? 'NULL'
    : '(SELECT m.project_id FROM ega_project_map m WHERE m.ega_project_id = ' + sqlLiteral(egaId) + ')'

function insert(table, columns, values, prefix = 'INSERT OR IGNORE') {
  return prefix + ' INTO ' + table + ' (' + columns.join(', ') + ') VALUES (' + values.join(', ') + ');'
}

function buildSql(rows, zone, file) {
  const L = sqlLiteral
  const now = typeof file.exportedAt === 'string' && !Number.isNaN(Date.parse(file.exportedAt))
    ? Date.parse(file.exportedAt)
    : 0
  const out = []
  out.push('-- Generated by scripts/migrate-ega/convert-to-d1.mjs. Do not edit.')
  out.push('-- Match file exported at ' + (file.exportedAt ?? 'unknown') + ', planning zone ' + zone + '.')
  out.push('-- Safe to run again: every insert is INSERT OR IGNORE.')
  out.push("INSERT OR IGNORE INTO projects (id, name, sort_order, status, is_inbox, created_at, updated_at) VALUES ('p_inbox', 'Inbox', 0, 'active', 1, " + now + ', ' + now + ');')
  // Safety guard: refuse to run if D1 already contains native sessions or money entries
  // that did not come from this match file (so reloading after cutover never corrupts live data).
  out.push('CREATE TABLE IF NOT EXISTS _ega_import_ids (kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (kind, id));')
  out.push('DELETE FROM _ega_import_ids;')
  const sessionIds = rows.task_sessions.map((s) => "('s'," + L(s.id) + ')')
  for (let i = 0; i < sessionIds.length; i += 200) {
    out.push('INSERT OR IGNORE INTO _ega_import_ids (kind, id) VALUES ' + sessionIds.slice(i, i + 200).join(', ') + ';')
  }
  const expenseIds = rows.personal_expenses.map((e) => "('e'," + L(e.id) + ')')
  for (let i = 0; i < expenseIds.length; i += 200) {
    out.push('INSERT OR IGNORE INTO _ega_import_ids (kind, id) VALUES ' + expenseIds.slice(i, i + 200).join(', ') + ';')
  }
  out.push('DROP TABLE IF EXISTS _ega_import_guard;')
  out.push('CREATE TABLE _ega_import_guard (ok INTEGER NOT NULL CHECK (ok = 1));')
  out.push(
    'INSERT INTO _ega_import_guard (ok) SELECT CASE WHEN' +
      " EXISTS (SELECT 1 FROM task_sessions s WHERE NOT EXISTS (SELECT 1 FROM _ega_import_ids i WHERE i.kind = 's' AND i.id = s.id))" +
      " OR EXISTS (SELECT 1 FROM personal_expenses e WHERE NOT EXISTS (SELECT 1 FROM _ega_import_ids i WHERE i.kind = 'e' AND i.id = e.id))" +
      ' THEN 0 ELSE 1 END;',
  )
  out.push('DROP TABLE _ega_import_guard;')
  out.push('DROP TABLE _ega_import_ids;')

  for (const a of rows.areas) {
    out.push(insert('areas', ['id', 'name', 'icon', 'color', 'description', 'sort_order', 'created_at', 'updated_at'],
      [L(a.id), L(a.name), L(a.icon), L(a.color), L(a.description), '0', L(a.created_at), L(a.updated_at)]))
  }

  // Project mapping, resolved inside D1 where project_links live:
  //  1. an EGA project already mapped by an earlier load keeps that mapping;
  //  2. otherwise the Qamra project it is linked to in project_links;
  //  3. otherwise a Qamra project that already carries its EGA id;
  //  4. otherwise a new Qamra project that keeps the EGA UUID.
  // Several EGA projects linked to one Qamra project all map to it. Only the lowest
  // EGA id writes the snapshot metadata, and metadata is written once per EGA project,
  // so a replay never overwrites edits made in Qamra.
  const imported = rows.projects.map((p) => '(' + L(p.id) + ')').join(', ')
  out.push('CREATE TABLE IF NOT EXISTS _ega_import_projects (ega_project_id TEXT PRIMARY KEY);')
  out.push('DELETE FROM _ega_import_projects;')
  if (imported) out.push('INSERT INTO _ega_import_projects (ega_project_id) VALUES ' + imported + ';')
  const linkTarget = (id) =>
    "(SELECT l.project_id FROM project_links l WHERE l.connection_id = 'ega' AND l.identity_type = 'ega_project'" +
    ' AND l.native_id = ' + L(id) + ' AND l.project_id IS NOT NULL)'

  for (const p of rows.projects) {
    const archived = p.status === 'archived' || p.archived_at !== null ? 1 : 0
    const id = L(p.id)
    const mapped = '(SELECT m.project_id FROM ega_project_map m WHERE m.ega_project_id = ' + id + ')'
    out.push(
      'INSERT OR IGNORE INTO projects (id, name, sort_order, archived, area_id, description, status, ega_project_id, archived_at, created_at, updated_at)' +
      ' SELECT ' + [id, L(p.name.slice(0, 80)), '(SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects)', String(archived),
        L(p.area_id), L(p.description), L(p.status), id, L(p.archived_at), L(p.created_at), L(p.updated_at)].join(', ') +
      ' WHERE ' + mapped + ' IS NULL AND ' + linkTarget(p.id) + ' IS NULL' +
      ' AND NOT EXISTS (SELECT 1 FROM projects WHERE ega_project_id = ' + id + ' OR id = ' + id + ');',
    )
    out.push(
      'INSERT OR IGNORE INTO ega_project_map (ega_project_id, project_id, metadata_applied, imported_at) SELECT ' + id + ', COALESCE(' +
      linkTarget(p.id) + ', (SELECT id FROM projects WHERE ega_project_id = ' + id + '), (SELECT id FROM projects WHERE id = ' + id + ')), 0, ' + now +
      ' WHERE COALESCE(' + linkTarget(p.id) + ', (SELECT id FROM projects WHERE ega_project_id = ' + id + '), (SELECT id FROM projects WHERE id = ' + id + ')) IS NOT NULL;',
    )
  }

  for (const p of rows.projects) {
    const archived = p.status === 'archived' || p.archived_at !== null ? 1 : 0
    const id = L(p.id)
    const target = qamraProject(p.id)
    // The owner of a target is the lowest EGA id mapped to it.
    const owner = '(SELECT MIN(m.ega_project_id) FROM ega_project_map m WHERE m.project_id = ' + target + ')'
    out.push(
      'UPDATE projects SET ega_project_id = CASE WHEN ega_project_id IS NULL AND NOT EXISTS (SELECT 1 FROM projects o WHERE o.ega_project_id = ' + id + ') THEN ' + id + ' ELSE ega_project_id END,' +
      ' area_id = ' + L(p.area_id) + ', description = ' + L(p.description) +
      ', status = ' + L(p.status) + ', archived = ' + archived + ', archived_at = ' + L(p.archived_at) +
      ', created_at = COALESCE(created_at, ' + L(p.created_at) + '), updated_at = ' + L(p.updated_at) +
      ', revision = revision + 1' +
      ' WHERE id = ' + target + ' AND ' + owner + ' = ' + id +
      ' AND (SELECT metadata_applied FROM ega_project_map WHERE ega_project_id = ' + id + ') = 0' +
      ' AND NOT EXISTS (SELECT 1 FROM ega_project_map m WHERE m.project_id = ' + target + ' AND m.metadata_applied = 1);',
    )
  }
  // Mark applied only after every metadata write, so a later (lower) EGA id can still write.
  out.push(
    'UPDATE ega_project_map SET metadata_applied = 1 WHERE metadata_applied = 0' +
    ' AND ega_project_id IN (SELECT ega_project_id FROM _ega_import_projects);',
  )
  out.push('DROP TABLE _ega_import_projects;')

  for (const b of rows.routine_blocks) {
    out.push(insert('routine_blocks',
      ['id', 'title', 'kind', 'weekdays', 'start_local_time', 'end_local_time', 'budget_minutes', 'project_id', 'area_id', 'sort_order', 'enabled', 'created_at', 'updated_at'],
      [L(b.id), L(b.title), L(b.kind), L(b.weekdays), L(b.start_local_time), L(b.end_local_time), L(b.budget_minutes),
        qamraProject(b.project_id), L(b.area_id), L(b.sort_order), L(b.enabled), L(b.created_at), L(b.updated_at)]))
  }

  const recurrence = new Map(rows.task_recurrences.map((r) => [r.task_id, JSON.stringify({
    rule: r.rule, anchorDate: r.anchor_date, timezone: r.timezone, nextOccurrenceDate: r.next_occurrence_date,
  })]))
  for (const t of rows.tasks) {
    out.push(insert('tasks',
      ['id', 'project_id', 'goal_id', 'title', 'description', 'blocked_reason', 'status', 'priority', 'estimate_minutes',
        'focus_pin', 'focus_rank', 'board_rank', 'start_date', 'due_date', 'planned_for_date', 'recurrence',
        'completed_at', 'archived_at', 'created_at', 'updated_at'],
      [L(t.id), qamraProject(t.project_id), L(t.goal_id), L(t.title), L(t.description), L(t.blocked_reason), L(t.status),
        L(t.priority), L(t.estimate_minutes), t.focus_rank === null ? '0' : '1', L(t.focus_rank), L(t.board_rank),
        L(t.start_date), L(t.due_date), L(t.planned_for_date), L(recurrence.get(t.id) ?? null), L(t.completed_at),
        L(t.archived_at), L(t.created_at), L(t.updated_at)]))
  }

  for (const s of rows.task_subtasks) {
    out.push(insert('task_subtasks', ['id', 'task_id', 'title', 'completed', 'sort_order', 'completed_at', 'created_at', 'updated_at'],
      [L(s.id), L(s.task_id), L(s.title), L(s.done), L(s.position), L(s.completed_at), L(s.created_at), L(s.updated_at)]))
  }
  for (const d of rows.task_dependencies) {
    out.push(insert('task_dependencies', ['task_id', 'depends_on_task_id', 'source_id', 'created_at'],
      [L(d.task_id), L(d.blocked_by_task_id), L(d.id), L(d.created_at)]))
  }
  for (const b of rows.daily_work_blocks) {
    out.push(insert('daily_work_blocks',
      ['id', 'local_date', 'routine_block_id', 'title', 'kind', 'starts_at', 'ends_at', 'budget_minutes', 'project_id', 'area_id', 'status', 'sort_order', 'created_at', 'updated_at'],
      [L(b.id), L(b.local_date), L(b.routine_block_id), L(b.title), L(b.kind), L(b.starts_at), L(b.ends_at), L(b.budget_minutes),
        qamraProject(b.project_id), L(b.area_id), L(b.status), L(b.sort_order), L(b.created_at), L(b.updated_at)]))
  }
  for (const b of rows.daily_work_block_tasks) {
    out.push(insert('daily_work_block_tasks', ['id', 'daily_work_block_id', 'local_date', 'task_id', 'sort_order', 'created_at'],
      [L(b.id), L(b.daily_work_block_id), L(b.local_date), L(b.task_id), L(b.sort_order), L(b.created_at)]))
  }

  for (const s of rows.task_sessions) {
    const seconds = s.duration_seconds ?? (s.ended_at === null ? null : sessionSeconds(s))
    out.push(insert('task_sessions',
      ['id', 'task_id', 'work_block_id', 'started_at', 'ended_at', 'duration_seconds', 'outcome', 'handoff_note', 'actor_kind', 'actor_label', 'local_date', 'created_at', 'updated_at'],
      [L(s.id), L(s.task_id), L(s.work_block_id), L(s.started_at), L(s.ended_at), L(seconds), 'NULL', L(s.handoff_note),
        L(s.actor_kind ?? 'unknown'), L(s.actor_label), L(localDateOf(s.started_at, zone)), L(s.created_at), L(s.updated_at)]))
    out.push('UPDATE task_sessions SET local_date = ' + L(localDateOf(s.started_at, zone)) + ' WHERE id = ' + L(s.id) + ' AND local_date IS NULL;')
  }

  // Daily rollup, rebuilt from the sessions in D1 and the local day stored on each session.
  out.push('DELETE FROM time_daily;')
  out.push(
    'INSERT INTO time_daily (local_date, project_id, total_seconds, session_count, updated_at)' +
    ' SELECT s.local_date, t.project_id, SUM(COALESCE(s.duration_seconds, 0)), COUNT(*), ' + now +
    ' FROM task_sessions s JOIN tasks t ON t.id = s.task_id WHERE s.local_date IS NOT NULL' +
    ' GROUP BY s.local_date, t.project_id;',
  )

  // Money. Successors are linked after every period exists.
  for (const p of rows.money_periods) {
    out.push(insert('money_periods',
      ['id', 'start_date', 'end_date', 'currency', 'timezone', 'active_date', 'lifecycle', 'initialization', 'opening_movement_id',
        'day_start_setup_completed', 'rolled_over_at', 'finalization_reference', 'provenance', 'settings', 'version', 'created_at', 'updated_at'],
      [L(p.id), L(p.start_date), L(p.end_date), L(p.currency), L(p.timezone), L(p.active_date), L(p.lifecycle), L(p.initialization),
        L(p.opening_movement_id), L(p.day_start_setup_completed), L(p.rolled_over_at), L(p.finalization_reference),
        L(p.provenance ?? '{}'), L(p.settings ?? '{}'), L(p.version), L(p.created_at), L(p.updated_at)]))
  }
  for (const p of rows.money_periods) {
    if (p.successor_period_id !== null) {
      out.push('UPDATE money_periods SET successor_period_id = ' + L(p.successor_period_id) + ' WHERE id = ' + L(p.id) + ' AND successor_period_id IS NULL;')
    }
  }

  const plain = {
    personal_expenses: ['id', 'kind', 'direction', 'occurred_at', 'booking_date', 'amount_minor', 'currency', 'category', 'item_label', 'note', 'merchant', 'need_vs_want', 'payment_method', 'purpose', 'counts_in_daily', 'period_id', 'idempotency_key', 'create_fingerprint', 'version', 'deleted_at', 'created_at', 'updated_at'],
    money_policy_versions: ['id', 'period_id', 'version', 'effective_date', 'policy', 'created_at'],
    money_day_start_baselines: ['id', 'period_id', 'date', 'version', 'policy_version_id', 'algorithm_version', 'availability', 'unavailable_reason', 'cash_minor', 'commitments_minor', 'savings_target_minor', 'savings_funded_minor', 'emergency_target_minor', 'emergency_used_minor', 'inputs', 'created_at'],
    money_day_closes: ['id', 'period_id', 'close_date', 'status', 'note', 'operation_id', 'close_fingerprint', 'expected_period_version', 'period_version_after', 'active_date_after', 'lifecycle_after', 'is_final_day', 'algorithm_version', 'policy_version_id', 'policy_version', 'baseline_version', 'included_movement_ids', 'snapshot', 'created_at'],
    money_obligation_templates: ['id', 'kind', 'description', 'amount_minor', 'currency', 'cadence', 'due_day_of_month', 'due_weekday', 'start_date', 'end_date', 'need_vs_want', 'purpose', 'counts_in_daily', 'category', 'lifecycle', 'idempotency_key', 'create_fingerprint', 'version', 'created_at', 'updated_at'],
    money_obligations: ['id', 'template_id', 'kind', 'description', 'amount_minor', 'currency', 'period_start', 'period_end', 'due_date', 'need_vs_want', 'purpose', 'counts_in_daily', 'category', 'state', 'state_effective_date', 'state_reason', 'state_history', 'payment_expense_id', 'payment_evidence', 'idempotency_key', 'create_fingerprint', 'version', 'created_at', 'updated_at'],
    money_budget_plans: ['id', 'period_id', 'currency', 'allocations', 'savings_target_minor', 'emergency_target_minor', 'coffee_weekly_spend_limit_minor', 'coffee_weekly_visit_limit', 'version', 'created_at', 'updated_at'],
    money_coffee_visits: ['id', 'visit_key', 'visit_fingerprint', 'local_date', 'timezone', 'note', 'version', 'created_at', 'updated_at'],
    money_coffee_visit_lines: ['id', 'visit_id', 'expense_id', 'created_at'],
    money_period_rollovers: ['id', 'source_period_id', 'successor_period_id', 'operation_id', 'request_fingerprint', 'opening_mode', 'opening_amount_minor', 'closing_cash_minor', 'closing_cutoff_date', 'unpaid_treatment', 'reconciliation_accepted_note', 'unverified_days_note', 'unverified_days_count', 'reconciliation', 'generated_occurrence_count', 'carried_occurrence_count', 'cancelled_occurrence_count', 'created_at'],
    money_period_rollover_bridges: ['id', 'source_period_id', 'destination_period_id', 'movement_id', 'correction_version', 'identity', 'amount_minor', 'direction', 'booking_date', 'adjustment_expense_id', 'applied', 'variance_reason', 'created_at'],
    money_import_adoptions: ['id', 'snapshot_id', 'snapshot_digest', 'manifest_digest', 'source_identity', 'target_environment', 'opening_strategy', 'cutover_date', 'status', 'snapshot', 'manifest', 'approval', 'applied_counts', 'post_reconciliation', 'created_at', 'updated_at', 'applied_at'],
  }
  for (const [table, columns] of Object.entries(plain)) {
    for (const row of rows[table]) {
      out.push(insert(table, columns, columns.map((c) => L(row[c] ?? (c === 'inputs' || c === 'state_history' ? (c === 'inputs' ? '{}' : '[]') : null)))))
    }
  }
  for (const c of rows.money_category_caps) {
    out.push(insert('money_category_caps', ['category', 'cap_minor', 'updated_at'], [L(c.category), L(c.cap_minor), String(now)]))
  }
  out.push('')
  return out.join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const option = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback
  }
  const input = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
  if (!input) {
    console.error('Usage: node scripts/migrate-ega/convert-to-d1.mjs ega-export.json [--out import.sql] [--checksums checksums.json] [--zone Zone]')
    process.exit(2)
  }
  const outPath = option('--out', 'import.sql')
  const checksumsPath = option('--checksums', 'checksums.json')
  try {
    const file = JSON.parse(readFileSync(input, 'utf8'))
    const allowOpenTimer = args.includes('--allow-open-timer')
    const { sql, checksums } = convert(file, { zone: option('--zone', undefined), allowOpenTimer })
    if (allowOpenTimer && (file.tables?.task_sessions ?? []).some((s) => s.ended_at === null || s.ended_at === undefined)) {
      console.warn('WARNING: export contains an open timer (--allow-open-timer). Stop the EGA timer before final cutover.')
    }
    writeFileSync(outPath, sql)
    writeFileSync(checksumsPath, JSON.stringify(checksums, null, 2) + '\n')
    console.log('Wrote ' + outPath + ' (' + sql.split('\n').length + ' lines) and ' + checksumsPath)
    for (const [name, count] of Object.entries(checksums.rowCounts)) console.log('  ' + name + ': ' + count)
    console.log('  tracked seconds: ' + checksums.timer.totalSeconds)
  } catch (error) {
    console.error(error instanceof ConvertError ? error.message : String(error?.message ?? error))
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
