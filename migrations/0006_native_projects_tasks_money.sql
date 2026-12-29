-- Phase 1 of the EGA House move: permanent native tables for areas, projects,
-- tasks, timer history and Money. These tables are the record, not a cache.
-- The 30-day retention pass (src/worker/sync/cleanup.ts) never touches them.

-- Settings: turn the EGA House sync off once native data is verified.
ALTER TABLE settings ADD COLUMN ega_sync_enabled INTEGER NOT NULL DEFAULT 1;

-- Areas --------------------------------------------------------------------
CREATE TABLE areas (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  icon TEXT,
  color TEXT,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Unified projects: Qamra's existing projects gain native project fields.
-- Existing IDs stay, so project_links to T3 threads and Hermes bots keep working.
ALTER TABLE projects ADD COLUMN area_id TEXT REFERENCES areas(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN description TEXT;
ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('planned', 'active', 'done', 'paused', 'archived'));
ALTER TABLE projects ADD COLUMN is_inbox INTEGER NOT NULL DEFAULT 0 CHECK (is_inbox IN (0, 1));
ALTER TABLE projects ADD COLUMN ega_project_id TEXT;
ALTER TABLE projects ADD COLUMN archived_at INTEGER;
ALTER TABLE projects ADD COLUMN created_at INTEGER;
ALTER TABLE projects ADD COLUMN updated_at INTEGER;
CREATE UNIQUE INDEX projects_ega_project ON projects (ega_project_id) WHERE ega_project_id IS NOT NULL;
-- Projects archived before this migration keep that state in the new status column.
UPDATE projects SET status = 'archived' WHERE archived = 1;
CREATE UNIQUE INDEX projects_inbox ON projects (is_inbox) WHERE is_inbox = 1;
CREATE INDEX projects_area ON projects (area_id);

INSERT INTO projects (id, name, sort_order, status, is_inbox, created_at, updated_at)
VALUES ('p_inbox', 'Inbox', 0, 'active', 1, unixepoch() * 1000, unixepoch() * 1000);

-- Tasks --------------------------------------------------------------------
CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  goal_id TEXT,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT,
  blocked_reason TEXT,
  status TEXT NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo', 'in_progress', 'review', 'done', 'blocked', 'canceled')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  estimate_minutes INTEGER CHECK (estimate_minutes IS NULL OR estimate_minutes >= 0),
  focus_pin INTEGER NOT NULL DEFAULT 0 CHECK (focus_pin IN (0, 1)),
  focus_rank INTEGER,
  board_rank TEXT,
  start_date TEXT,
  due_date TEXT,
  planned_for_date TEXT,
  -- JSON copied from EGA House task_recurrences: { rule, anchorDate, timezone, nextOccurrenceDate }.
  recurrence TEXT,
  completed_at INTEGER,
  archived_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (start_date IS NULL OR due_date IS NULL OR due_date >= start_date)
);
CREATE INDEX tasks_project_status ON tasks (project_id, status);
CREATE INDEX tasks_planned_for_date ON tasks (planned_for_date);
CREATE INDEX tasks_focus_pin ON tasks (focus_pin) WHERE focus_pin = 1;
CREATE INDEX tasks_status ON tasks (status);

CREATE TABLE task_subtasks (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX task_subtasks_task ON task_subtasks (task_id, sort_order);

CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  source_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX task_dependencies_depends_on ON task_dependencies (depends_on_task_id);

-- Work blocks (history, so imported sessions keep their links) ---------------
CREATE TABLE routine_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('core', 'optional', 'break')),
  weekdays TEXT NOT NULL DEFAULT '[]',
  start_local_time TEXT NOT NULL,
  end_local_time TEXT NOT NULL,
  budget_minutes INTEGER NOT NULL DEFAULT 0,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE daily_work_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  local_date TEXT NOT NULL,
  routine_block_id TEXT REFERENCES routine_blocks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('core', 'optional', 'break', 'meeting')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  budget_minutes INTEGER NOT NULL DEFAULT 0,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'skipped')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX daily_work_blocks_date ON daily_work_blocks (local_date);

CREATE TABLE daily_work_block_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  daily_work_block_id TEXT NOT NULL REFERENCES daily_work_blocks(id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX daily_work_block_tasks_block ON daily_work_block_tasks (daily_work_block_id);
CREATE INDEX daily_work_block_tasks_task ON daily_work_block_tasks (task_id);

-- Timer sessions -----------------------------------------------------------
CREATE TABLE task_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  work_block_id TEXT REFERENCES daily_work_blocks(id) ON DELETE SET NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  outcome TEXT,
  handoff_note TEXT,
  actor_kind TEXT NOT NULL DEFAULT 'unknown',
  actor_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX task_sessions_started_at ON task_sessions (started_at);
CREATE INDEX task_sessions_task ON task_sessions (task_id);
CREATE UNIQUE INDEX task_sessions_one_open ON task_sessions ((ended_at IS NULL)) WHERE ended_at IS NULL;

-- Daily rollup per project, for cheap morning and weekly reads.
-- local_date is the day the session started, in the planning zone at import time.
CREATE TABLE time_daily (
  local_date TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  total_seconds INTEGER NOT NULL DEFAULT 0,
  session_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (local_date, project_id)
);
CREATE INDEX time_daily_project ON time_daily (project_id, local_date);

-- Money: every amount is whole MAD centimes in INTEGER ------------------------
CREATE TABLE money_periods (
  id TEXT PRIMARY KEY NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'MAD' CHECK (currency = 'MAD'),
  timezone TEXT NOT NULL,
  active_date TEXT NOT NULL,
  lifecycle TEXT NOT NULL DEFAULT 'tracking'
    CHECK (lifecycle IN ('tracking', 'superseded', 'ended', 'rolled_over')),
  initialization TEXT NOT NULL DEFAULT 'uninitialized'
    CHECK (initialization IN ('uninitialized', 'initialized', 'reconciled')),
  opening_movement_id TEXT,
  day_start_setup_completed INTEGER NOT NULL DEFAULT 0 CHECK (day_start_setup_completed IN (0, 1)),
  successor_period_id TEXT REFERENCES money_periods(id) ON DELETE RESTRICT,
  rolled_over_at INTEGER,
  finalization_reference TEXT,
  provenance TEXT NOT NULL DEFAULT '{}',
  settings TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (start_date <= end_date)
);
CREATE INDEX money_periods_start ON money_periods (start_date);

CREATE TABLE personal_expenses (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense'
    CHECK (kind IN ('expense', 'income', 'opening', 'savings_transfer', 'reconciliation_adjustment')),
  direction TEXT NOT NULL DEFAULT 'out' CHECK (direction IN ('in', 'out')),
  occurred_at INTEGER,
  booking_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (
    typeof(amount_minor) = 'integer' AND amount_minor <= 2147483647
    AND ((kind = 'opening' AND amount_minor >= 0) OR (kind <> 'opening' AND amount_minor >= 1))),
  currency TEXT NOT NULL DEFAULT 'MAD' CHECK (currency = 'MAD'),
  category TEXT,
  item_label TEXT,
  note TEXT,
  merchant TEXT,
  need_vs_want TEXT CHECK (need_vs_want IS NULL OR need_vs_want IN ('need', 'want')),
  payment_method TEXT,
  purpose TEXT CHECK (purpose IS NULL OR purpose IN ('fixed', 'flexible', 'emergency')),
  counts_in_daily INTEGER NOT NULL CHECK (counts_in_daily IN (0, 1)),
  period_id TEXT REFERENCES money_periods(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  create_fingerprint TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX personal_expenses_booking_date ON personal_expenses (booking_date);
CREATE INDEX personal_expenses_period ON personal_expenses (period_id, booking_date);

CREATE TABLE money_policy_versions (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  effective_date TEXT NOT NULL,
  policy TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (period_id, version)
);

CREATE TABLE money_day_start_baselines (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  policy_version_id TEXT REFERENCES money_policy_versions(id) ON DELETE RESTRICT,
  algorithm_version TEXT NOT NULL,
  availability TEXT NOT NULL CHECK (availability IN ('available', 'unavailable')),
  unavailable_reason TEXT,
  cash_minor INTEGER,
  commitments_minor INTEGER,
  savings_target_minor INTEGER,
  savings_funded_minor INTEGER,
  emergency_target_minor INTEGER,
  emergency_used_minor INTEGER,
  inputs TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  UNIQUE (period_id, date, version)
);

CREATE TABLE money_day_closes (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  close_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'closed' CHECK (status = 'closed'),
  note TEXT,
  operation_id TEXT NOT NULL UNIQUE,
  close_fingerprint TEXT NOT NULL,
  expected_period_version INTEGER NOT NULL,
  period_version_after INTEGER NOT NULL,
  active_date_after TEXT NOT NULL,
  lifecycle_after TEXT NOT NULL CHECK (lifecycle_after IN ('tracking', 'ended')),
  is_final_day INTEGER NOT NULL CHECK (is_final_day IN (0, 1)),
  algorithm_version TEXT NOT NULL,
  policy_version_id TEXT,
  policy_version INTEGER,
  baseline_version INTEGER NOT NULL,
  included_movement_ids TEXT NOT NULL DEFAULT '[]',
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (period_id, close_date)
);

CREATE TABLE money_obligation_templates (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer'),
  currency TEXT NOT NULL DEFAULT 'MAD' CHECK (currency = 'MAD'),
  cadence TEXT NOT NULL,
  due_day_of_month INTEGER,
  due_weekday INTEGER,
  start_date TEXT NOT NULL,
  end_date TEXT,
  need_vs_want TEXT,
  purpose TEXT,
  counts_in_daily INTEGER CHECK (counts_in_daily IS NULL OR counts_in_daily IN (0, 1)),
  category TEXT,
  lifecycle TEXT NOT NULL DEFAULT 'active',
  idempotency_key TEXT NOT NULL UNIQUE,
  create_fingerprint TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE money_obligations (
  id TEXT PRIMARY KEY NOT NULL,
  template_id TEXT REFERENCES money_obligation_templates(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer'),
  currency TEXT NOT NULL DEFAULT 'MAD' CHECK (currency = 'MAD'),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  due_date TEXT,
  need_vs_want TEXT,
  purpose TEXT NOT NULL,
  counts_in_daily INTEGER NOT NULL CHECK (counts_in_daily IN (0, 1)),
  category TEXT,
  state TEXT NOT NULL DEFAULT 'pending',
  state_effective_date TEXT NOT NULL,
  state_reason TEXT,
  state_history TEXT NOT NULL DEFAULT '[]',
  payment_expense_id TEXT REFERENCES personal_expenses(id) ON DELETE RESTRICT,
  payment_evidence TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  create_fingerprint TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX money_obligations_due ON money_obligations (due_date);
CREATE INDEX money_obligations_state ON money_obligations (state);

CREATE TABLE money_budget_plans (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'MAD' CHECK (currency = 'MAD'),
  allocations TEXT NOT NULL DEFAULT '{}',
  savings_target_minor INTEGER,
  emergency_target_minor INTEGER,
  coffee_weekly_spend_limit_minor INTEGER,
  coffee_weekly_visit_limit INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX money_budget_plans_period ON money_budget_plans (period_id);

CREATE TABLE money_coffee_visits (
  id TEXT PRIMARY KEY NOT NULL,
  visit_key TEXT NOT NULL UNIQUE,
  visit_fingerprint TEXT NOT NULL,
  local_date TEXT NOT NULL,
  timezone TEXT NOT NULL,
  note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE money_coffee_visit_lines (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES money_coffee_visits(id) ON DELETE CASCADE,
  expense_id TEXT NOT NULL REFERENCES personal_expenses(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL
);
CREATE INDEX money_coffee_visit_lines_visit ON money_coffee_visit_lines (visit_id);

CREATE TABLE money_period_rollovers (
  id TEXT PRIMARY KEY NOT NULL,
  source_period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  successor_period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  operation_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  opening_mode TEXT NOT NULL,
  opening_amount_minor INTEGER NOT NULL CHECK (typeof(opening_amount_minor) = 'integer'),
  closing_cash_minor INTEGER,
  closing_cutoff_date TEXT NOT NULL,
  unpaid_treatment TEXT,
  reconciliation_accepted_note TEXT,
  unverified_days_note TEXT,
  unverified_days_count INTEGER,
  reconciliation TEXT NOT NULL DEFAULT '{}',
  generated_occurrence_count INTEGER,
  carried_occurrence_count INTEGER,
  cancelled_occurrence_count INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE money_period_rollover_bridges (
  id TEXT PRIMARY KEY NOT NULL,
  source_period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  destination_period_id TEXT NOT NULL REFERENCES money_periods(id) ON DELETE RESTRICT,
  movement_id TEXT NOT NULL,
  correction_version INTEGER NOT NULL,
  identity TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer'),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  booking_date TEXT NOT NULL,
  adjustment_expense_id TEXT REFERENCES personal_expenses(id) ON DELETE RESTRICT,
  applied INTEGER NOT NULL DEFAULT 0 CHECK (applied IN (0, 1)),
  variance_reason TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE money_import_adoptions (
  id TEXT PRIMARY KEY NOT NULL,
  snapshot_id TEXT NOT NULL,
  snapshot_digest TEXT NOT NULL,
  manifest_digest TEXT NOT NULL,
  source_identity TEXT NOT NULL,
  target_environment TEXT NOT NULL,
  opening_strategy TEXT NOT NULL CHECK (opening_strategy IN ('verified_cutover_opening', 'full_history')),
  cutover_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'applying' CHECK (status IN ('applying', 'adopted', 'review_needed')),
  snapshot TEXT NOT NULL,
  manifest TEXT NOT NULL,
  approval TEXT NOT NULL,
  applied_counts TEXT,
  post_reconciliation TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  applied_at INTEGER
);

-- Category caps copied from EGA House user_preferences.category_caps.
-- One row per category; cap_minor is monthly MAD centimes. 0 is a zero cap.
CREATE TABLE money_category_caps (
  category TEXT PRIMARY KEY NOT NULL,
  cap_minor INTEGER NOT NULL CHECK (typeof(cap_minor) = 'integer' AND cap_minor >= 0),
  updated_at INTEGER NOT NULL
);
