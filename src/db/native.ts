import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { projects } from './schema'

/**
 * Permanent native tables moved from EGA House (migration 0006).
 * Instants are UTC epoch milliseconds; dates are ISO YYYY-MM-DD; money is whole MAD centimes.
 * The 30-day retention pass never deletes from these tables.
 * CHECK constraints live in the SQL migration.
 */

export const areas = sqliteTable('areas', {
  id: text().primaryKey(),
  name: text().notNull(),
  icon: text(),
  color: text(),
  description: text(),
  sort_order: integer().notNull().default(0),
  archived_at: integer(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
})

export const tasks = sqliteTable(
  'tasks',
  {
    id: text().primaryKey(),
    project_id: text().notNull().references(() => projects.id, { onDelete: 'restrict' }),
    goal_id: text(),
    title: text().notNull(),
    description: text(),
    blocked_reason: text(),
    status: text().$type<'todo' | 'in_progress' | 'review' | 'done' | 'blocked' | 'canceled'>().notNull().default('todo'),
    priority: text().$type<'low' | 'medium' | 'high' | 'urgent'>().notNull().default('medium'),
    estimate_minutes: integer(),
    focus_pin: integer().notNull().default(0),
    someday: integer().notNull().default(0),
    evening: integer().notNull().default(0),
    today_pick_date: text(),
    today_pick_rank: integer(),
    focus_rank: integer(),
    board_rank: text(),
    start_date: text(),
    due_date: text(),
    planned_for_date: text(),
    /** Local HH:MM on the planned day, both or neither. */
    start_time: text(),
    end_time: text(),
    /** JSON from EGA House task_recurrences. */
    recurrence: text(),
    completed_at: integer(),
    archived_at: integer(),
    revision: integer().notNull().default(1),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    index('tasks_project_status').on(t.project_id, t.status),
    index('tasks_planned_for_date').on(t.planned_for_date),
    index('tasks_status').on(t.status),
    index('tasks_pick_date').on(t.today_pick_date,t.today_pick_rank),
    index('tasks_start_date').on(t.start_date),
  ],
)

export const task_subtasks = sqliteTable(
  'task_subtasks',
  {
    id: text().primaryKey(),
    task_id: text().notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    completed: integer().notNull().default(0),
    sort_order: integer().notNull().default(0),
    completed_at: integer(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('task_subtasks_task').on(t.task_id, t.sort_order)],
)

export const task_dependencies = sqliteTable(
  'task_dependencies',
  {
    task_id: text().notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    depends_on_task_id: text().notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    source_id: text(),
    created_at: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.task_id, t.depends_on_task_id] }),
    index('task_dependencies_depends_on').on(t.depends_on_task_id),
  ],
)

export const routine_blocks = sqliteTable('routine_blocks', {
  id: text().primaryKey(),
  title: text().notNull(),
  kind: text().$type<'core' | 'optional' | 'break'>().notNull(),
  /** JSON array of ISO weekdays. */
  weekdays: text().notNull().default('[]'),
  start_local_time: text().notNull(),
  end_local_time: text().notNull(),
  budget_minutes: integer().notNull().default(0),
  project_id: text().references(() => projects.id, { onDelete: 'set null' }),
  area_id: text().references(() => areas.id, { onDelete: 'set null' }),
  sort_order: integer().notNull().default(0),
  enabled: integer().notNull().default(1),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
})

export const daily_work_blocks = sqliteTable(
  'daily_work_blocks',
  {
    id: text().primaryKey(),
    local_date: text().notNull(),
    routine_block_id: text().references(() => routine_blocks.id, { onDelete: 'set null' }),
    title: text().notNull(),
    kind: text().$type<'core' | 'optional' | 'break' | 'meeting'>().notNull(),
    starts_at: integer().notNull(),
    ends_at: integer().notNull(),
    budget_minutes: integer().notNull().default(0),
    project_id: text().references(() => projects.id, { onDelete: 'set null' }),
    area_id: text().references(() => areas.id, { onDelete: 'set null' }),
    status: text().$type<'planned' | 'active' | 'completed' | 'skipped'>().notNull().default('planned'),
    sort_order: integer().notNull().default(0),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('daily_work_blocks_date').on(t.local_date)],
)

export const daily_work_block_tasks = sqliteTable(
  'daily_work_block_tasks',
  {
    id: text().primaryKey(),
    daily_work_block_id: text().notNull().references(() => daily_work_blocks.id, { onDelete: 'cascade' }),
    local_date: text().notNull(),
    task_id: text().notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    sort_order: integer().notNull().default(0),
    created_at: integer().notNull(),
  },
  (t) => [index('daily_work_block_tasks_block').on(t.daily_work_block_id), index('daily_work_block_tasks_task').on(t.task_id)],
)

export const task_sessions = sqliteTable(
  'task_sessions',
  {
    id: text().primaryKey(),
    task_id: text().notNull().references(() => tasks.id, { onDelete: 'restrict' }),
    work_block_id: text().references(() => daily_work_blocks.id, { onDelete: 'set null' }),
    started_at: integer().notNull(),
    ended_at: integer(),
    duration_seconds: integer(),
    outcome: text(),
    handoff_note: text(),
    actor_kind: text().notNull().default('unknown'),
    actor_label: text(),
    /** Local day in the planning zone. */
    local_date: text(),
    idempotency_key: text(),
    revision: integer().notNull().default(1),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('task_sessions_started_at').on(t.started_at), index('task_sessions_task').on(t.task_id)],
)

export const time_daily = sqliteTable(
  'time_daily',
  {
    local_date: text().notNull(),
    project_id: text().notNull().references(() => projects.id, { onDelete: 'cascade' }),
    total_seconds: integer().notNull().default(0),
    session_count: integer().notNull().default(0),
    updated_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.local_date, t.project_id] }), index('time_daily_project').on(t.project_id, t.local_date)],
)

export const money_periods = sqliteTable(
  'money_periods',
  {
    id: text().primaryKey(),
    start_date: text().notNull(),
    end_date: text().notNull(),
    currency: text().notNull().default('MAD'),
    timezone: text().notNull(),
    active_date: text().notNull(),
    lifecycle: text().notNull().default('tracking'),
    initialization: text().notNull().default('uninitialized'),
    opening_movement_id: text(),
    day_start_setup_completed: integer().notNull().default(0),
    successor_period_id: text(),
    rolled_over_at: integer(),
    finalization_reference: text(),
    provenance: text().notNull().default('{}'),
    settings: text().notNull().default('{}'),
    version: integer().notNull().default(1),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('money_periods_start').on(t.start_date)],
)

export const personal_expenses = sqliteTable(
  'personal_expenses',
  {
    id: text().primaryKey(),
    kind: text().notNull().default('expense'),
    direction: text().$type<'in' | 'out'>().notNull().default('out'),
    occurred_at: integer(),
    booking_date: text().notNull(),
    amount_minor: integer().notNull(),
    currency: text().notNull().default('MAD'),
    category: text(),
    item_label: text(),
    note: text(),
    merchant: text(),
    need_vs_want: text(),
    payment_method: text(),
    purpose: text(),
    counts_in_daily: integer().notNull(),
    period_id: text().references(() => money_periods.id, { onDelete: 'restrict' }),
    idempotency_key: text().notNull().unique(),
    create_fingerprint: text().notNull(),
    version: integer().notNull().default(1),
    deleted_at: integer(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    index('personal_expenses_booking_date').on(t.booking_date),
    index('personal_expenses_period').on(t.period_id, t.booking_date),
  ],
)

export const money_policy_versions = sqliteTable('money_policy_versions', {
  id: text().primaryKey(),
  period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  version: integer().notNull(),
  effective_date: text().notNull(),
  policy: text().notNull(),
  created_at: integer().notNull(),
})

export const money_day_start_baselines = sqliteTable('money_day_start_baselines', {
  id: text().primaryKey(),
  period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  date: text().notNull(),
  version: integer().notNull(),
  policy_version_id: text().references(() => money_policy_versions.id, { onDelete: 'restrict' }),
  algorithm_version: text().notNull(),
  availability: text().notNull(),
  unavailable_reason: text(),
  cash_minor: integer(),
  commitments_minor: integer(),
  savings_target_minor: integer(),
  savings_funded_minor: integer(),
  emergency_target_minor: integer(),
  emergency_used_minor: integer(),
  inputs: text().notNull().default('{}'),
  created_at: integer().notNull(),
})

export const money_day_closes = sqliteTable('money_day_closes', {
  id: text().primaryKey(),
  period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  close_date: text().notNull(),
  status: text().notNull().default('closed'),
  note: text(),
  operation_id: text().notNull().unique(),
  close_fingerprint: text().notNull(),
  expected_period_version: integer().notNull(),
  period_version_after: integer().notNull(),
  active_date_after: text().notNull(),
  lifecycle_after: text().notNull(),
  is_final_day: integer().notNull(),
  algorithm_version: text().notNull(),
  policy_version_id: text(),
  policy_version: integer(),
  baseline_version: integer().notNull(),
  included_movement_ids: text().notNull().default('[]'),
  snapshot: text().notNull(),
  created_at: integer().notNull(),
})

export const money_obligation_templates = sqliteTable('money_obligation_templates', {
  id: text().primaryKey(),
  kind: text().notNull(),
  description: text().notNull(),
  amount_minor: integer().notNull(),
  currency: text().notNull().default('MAD'),
  cadence: text().notNull(),
  due_day_of_month: integer(),
  due_weekday: integer(),
  start_date: text().notNull(),
  end_date: text(),
  need_vs_want: text(),
  purpose: text(),
  counts_in_daily: integer(),
  category: text(),
  lifecycle: text().notNull().default('active'),
  idempotency_key: text().notNull().unique(),
  create_fingerprint: text().notNull(),
  version: integer().notNull().default(1),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
})

export const money_obligations = sqliteTable(
  'money_obligations',
  {
    id: text().primaryKey(),
    template_id: text().references(() => money_obligation_templates.id, { onDelete: 'restrict' }),
    kind: text().notNull(),
    description: text().notNull(),
    amount_minor: integer().notNull(),
    currency: text().notNull().default('MAD'),
    period_start: text().notNull(),
    period_end: text().notNull(),
    due_date: text(),
    need_vs_want: text(),
    purpose: text().notNull(),
    counts_in_daily: integer().notNull(),
    category: text(),
    state: text().notNull().default('pending'),
    state_effective_date: text().notNull(),
    state_reason: text(),
    state_history: text().notNull().default('[]'),
    payment_expense_id: text().references(() => personal_expenses.id, { onDelete: 'restrict' }),
    payment_evidence: text(),
    idempotency_key: text().notNull().unique(),
    create_fingerprint: text().notNull(),
    version: integer().notNull().default(1),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('money_obligations_due').on(t.due_date), index('money_obligations_state').on(t.state)],
)

export const money_budget_plans = sqliteTable(
  'money_budget_plans',
  {
    id: text().primaryKey(),
    period_id: text().notNull().references(() => money_periods.id, { onDelete: 'cascade' }),
    currency: text().notNull().default('MAD'),
    allocations: text().notNull().default('{}'),
    savings_target_minor: integer(),
    emergency_target_minor: integer(),
    coffee_weekly_spend_limit_minor: integer(),
    coffee_weekly_visit_limit: integer(),
    version: integer().notNull().default(1),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index('money_budget_plans_period').on(t.period_id)],
)

export const money_coffee_visits = sqliteTable('money_coffee_visits', {
  id: text().primaryKey(),
  visit_key: text().notNull().unique(),
  visit_fingerprint: text().notNull(),
  local_date: text().notNull(),
  timezone: text().notNull(),
  note: text(),
  version: integer().notNull().default(1),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
})

export const money_coffee_visit_lines = sqliteTable(
  'money_coffee_visit_lines',
  {
    id: text().primaryKey(),
    visit_id: text().notNull().references(() => money_coffee_visits.id, { onDelete: 'cascade' }),
    expense_id: text().notNull().references(() => personal_expenses.id, { onDelete: 'restrict' }),
    created_at: integer().notNull(),
  },
  (t) => [index('money_coffee_visit_lines_visit').on(t.visit_id)],
)

export const money_period_rollovers = sqliteTable('money_period_rollovers', {
  id: text().primaryKey(),
  source_period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  successor_period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  operation_id: text().notNull(),
  request_fingerprint: text().notNull(),
  opening_mode: text().notNull(),
  opening_amount_minor: integer().notNull(),
  closing_cash_minor: integer(),
  closing_cutoff_date: text().notNull(),
  unpaid_treatment: text(),
  reconciliation_accepted_note: text(),
  unverified_days_note: text(),
  unverified_days_count: integer(),
  reconciliation: text().notNull().default('{}'),
  generated_occurrence_count: integer(),
  carried_occurrence_count: integer(),
  cancelled_occurrence_count: integer(),
  created_at: integer().notNull(),
})

export const money_period_rollover_bridges = sqliteTable('money_period_rollover_bridges', {
  id: text().primaryKey(),
  source_period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  destination_period_id: text().notNull().references(() => money_periods.id, { onDelete: 'restrict' }),
  movement_id: text().notNull(),
  correction_version: integer().notNull(),
  identity: text().notNull(),
  amount_minor: integer().notNull(),
  direction: text().$type<'in' | 'out'>().notNull(),
  booking_date: text().notNull(),
  adjustment_expense_id: text().references(() => personal_expenses.id, { onDelete: 'restrict' }),
  applied: integer().notNull().default(0),
  variance_reason: text(),
  created_at: integer().notNull(),
})

export const money_import_adoptions = sqliteTable('money_import_adoptions', {
  id: text().primaryKey(),
  snapshot_id: text().notNull(),
  snapshot_digest: text().notNull(),
  manifest_digest: text().notNull(),
  source_identity: text().notNull(),
  target_environment: text().notNull(),
  opening_strategy: text().notNull(),
  cutover_date: text().notNull(),
  status: text().notNull().default('applying'),
  snapshot: text().notNull(),
  manifest: text().notNull(),
  approval: text().notNull(),
  applied_counts: text(),
  post_reconciliation: text(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  applied_at: integer(),
})

export const money_category_caps = sqliteTable('money_category_caps', {
  category: text().primaryKey(),
  cap_minor: integer().notNull(),
  updated_at: integer().notNull(),
})

export const ega_project_map = sqliteTable(
  'ega_project_map',
  {
    ega_project_id: text().primaryKey(),
    project_id: text().notNull().references(() => projects.id, { onDelete: 'cascade' }),
    metadata_applied: integer().notNull().default(0),
    imported_at: integer().notNull(),
  },
  (t) => [index('ega_project_map_project').on(t.project_id)],
)

export const project_operation_receipts = sqliteTable('project_operation_receipts', {
  operation_id: text().primaryKey().notNull(),
  fingerprint: text().notNull(),
  result_json: text().notNull(),
  created_at: integer().notNull(),
})

export const day_plans = sqliteTable('day_plans', {
  local_date:text().primaryKey().notNull(),
  planned_at:integer(),
  shutdown_at:integer(),
  note:text(),
  picks_json:text().notNull().default('[]'),
  revision:integer().notNull().default(1),
})

export const task_plan_operations = sqliteTable('task_plan_operations',{
  operation_id:text().primaryKey().notNull(),
  fingerprint:text().notNull(),
  created_at:integer().notNull(),
})
