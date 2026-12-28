// Realistic EGA House match-file fixture (Postgres JSON shapes) for converter tests.
const u = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const ID = {
  area: u(1),
  projectA: u(10), // linked to an existing Qamra project
  projectB: u(11), // becomes a new Qamra project
  taskA: u(20),
  taskB: u(21),
  taskC: u(22),
  block: u(30),
  routine: u(31),
  period1: u(40),
  period2: u(41),
  qamraLinked: 'p_linked_qamra',
}

const ts = (s) => s // Postgres text timestamps

export function fixture() {
  return {
    format: 'ega-export',
    version: 1,
    exportedAt: '2026-12-28T18:00:00.000Z',
    planningZone: 'Africa/Casablanca',
    source: 'ega-house-supabase',
    tables: {
      areas: [
        { id: ID.area, name: 'Work', icon: 'briefcase', color: 'slate', description: null,
          created_at: ts('2026-10-01 08:00:00+00'), updated_at: ts('2026-10-01 08:00:00+00') },
      ],
      projects: [
        { id: ID.projectA, area_id: ID.area, name: "Qamra's app", description: 'Owner\'s dashboard', status: 'active',
          archived_at: null, created_at: ts('2026-10-01 08:00:00+00'), updated_at: ts('2026-12-01 08:00:00+00') },
        { id: ID.projectB, area_id: null, name: 'Old site', description: null, status: 'archived',
          archived_at: ts('2026-11-20 10:00:00+00'), created_at: ts('2026-09-01 08:00:00+00'), updated_at: ts('2026-11-20 10:00:00+00') },
      ],
      routine_blocks: [
        { id: ID.routine, title: 'Deep work', kind: 'core', weekdays: [1, 2, 3, 4, 5], start_local_time: '09:00:00',
          end_local_time: '12:00:00', budget_minutes: 180, project_id: ID.projectA, area_id: ID.area, sort_order: 0,
          enabled: true, created_at: ts('2026-10-01 08:00:00+00'), updated_at: ts('2026-10-01 08:00:00+00') },
      ],
      tasks: [
        { id: ID.taskA, project_id: ID.projectA, goal_id: null, title: 'Ship migration', description: 'Line 1\nLine 2',
          blocked_reason: null, status: 'in_progress', priority: 'high', estimate_minutes: 90, focus_rank: 1,
          board_rank: 'A0', start_date: '2026-12-01', due_date: '2026-12-30', planned_for_date: '2026-12-28',
          completed_at: null, archived_at: null, created_at: ts('2026-12-01 08:00:00+00'), updated_at: ts('2026-12-20 08:00:00+00') },
        { id: ID.taskB, project_id: ID.projectA, goal_id: null, title: 'Review', description: null, blocked_reason: null,
          status: 'todo', priority: 'medium', estimate_minutes: null, focus_rank: null, board_rank: null,
          start_date: null, due_date: null, planned_for_date: null, completed_at: null, archived_at: null,
          created_at: ts('2026-12-02 08:00:00+00'), updated_at: ts('2026-12-02 08:00:00+00') },
        { id: ID.taskC, project_id: ID.projectB, goal_id: null, title: 'Archive notes', description: null, blocked_reason: null,
          status: 'done', priority: 'low', estimate_minutes: null, focus_rank: null, board_rank: null,
          start_date: null, due_date: null, planned_for_date: null, completed_at: ts('2026-11-19 10:00:00+00'),
          archived_at: ts('2026-11-20 10:00:00+00'), created_at: ts('2026-09-02 08:00:00+00'), updated_at: ts('2026-11-20 10:00:00+00') },
      ],
      task_recurrences: [
        { id: u(50), task_id: ID.taskB, rule: 'weekly:monday', anchor_date: '2026-12-07', timezone: 'Africa/Casablanca', next_occurrence_date: '2026-12-28' },
      ],
      task_subtasks: [
        { id: u(60), task_id: ID.taskA, title: 'Schema', done: true, position: 0, completed_at: ts('2026-12-10 10:00:00+00'),
          created_at: ts('2026-12-01 08:00:00+00'), updated_at: ts('2026-12-10 10:00:00+00') },
        { id: u(61), task_id: ID.taskA, title: 'Import', done: false, position: 1, completed_at: null,
          created_at: ts('2026-12-01 08:00:00+00'), updated_at: ts('2026-12-01 08:00:00+00') },
      ],
      task_dependencies: [
        { id: u(70), task_id: ID.taskB, blocked_by_task_id: ID.taskA, created_at: ts('2026-12-02 08:00:00+00') },
      ],
      daily_work_blocks: [
        { id: ID.block, local_date: '2026-12-15', routine_block_id: ID.routine, title: 'Deep work', kind: 'core',
          starts_at: ts('2026-12-15 09:00:00+00'), ends_at: ts('2026-12-15 12:00:00+00'), budget_minutes: 180,
          project_id: ID.projectA, area_id: null, status: 'completed', sort_order: 0,
          created_at: ts('2026-12-15 08:00:00+00'), updated_at: ts('2026-12-15 12:00:00+00') },
      ],
      daily_work_block_tasks: [
        { id: u(80), daily_work_block_id: ID.block, local_date: '2026-12-15', task_id: ID.taskA, sort_order: 0,
          created_at: ts('2026-12-15 08:00:00+00') },
      ],
      task_sessions: [
        // Midnight split in Africa/Casablanca (UTC+1 in December): 23:30 -> 00:00 local, then 00:00 -> 00:45.
        { id: u(90), task_id: ID.taskA, work_block_id: null, started_at: ts('2026-12-15 22:30:00+00'),
          ended_at: ts('2026-12-15 23:00:00+00'), duration_seconds: 1800, handoff_note: 'Stopped at midnight',
          actor_kind: 'owner', actor_label: null, created_at: ts('2026-12-15 22:30:00+00'), updated_at: ts('2026-12-15 23:00:00+00') },
        { id: u(91), task_id: ID.taskA, work_block_id: null, started_at: ts('2026-12-15 23:00:00+00'),
          ended_at: ts('2026-12-15 23:45:00+00'), duration_seconds: 2700, handoff_note: null,
          actor_kind: 'owner', actor_label: null, created_at: ts('2026-12-15 23:00:00+00'), updated_at: ts('2026-12-15 23:45:00+00') },
        // Session inside a work block, duration missing: derived from the timestamps.
        { id: u(92), task_id: ID.taskA, work_block_id: ID.block, started_at: ts('2026-12-15 09:00:00+00'),
          ended_at: ts('2026-12-15 10:00:00.000+00'), duration_seconds: null, handoff_note: null,
          actor_kind: 'owner', actor_label: null, created_at: ts('2026-12-15 09:00:00+00'), updated_at: ts('2026-12-15 10:00:00+00') },
        { id: u(93), task_id: ID.taskC, work_block_id: null, started_at: ts('2026-11-10 10:00:00+00'),
          ended_at: ts('2026-11-10 10:10:00+00'), duration_seconds: 600, handoff_note: null,
          actor_kind: 'owner', actor_label: null, created_at: ts('2026-11-10 10:00:00+00'), updated_at: ts('2026-11-10 10:10:00+00') },
      ],
      money_periods: [
        { id: ID.period1, start_date: '2026-11-01', end_date: '2026-11-30', currency: 'MAD', timezone: 'Africa/Casablanca',
          active_date: '2026-11-30', lifecycle: 'rolled_over', initialization: 'initialized', opening_movement_id: u(100),
          day_start_setup_completed: true, successor_period_id: ID.period2, rolled_over_at: ts('2026-12-01 07:00:00+00'),
          finalization_reference: null, provenance: {}, settings: { daily: true }, version: 4,
          created_at: ts('2026-11-01 07:00:00+00'), updated_at: ts('2026-12-01 07:00:00+00') },
        { id: ID.period2, start_date: '2026-12-01', end_date: '2026-12-31', currency: 'MAD', timezone: 'Africa/Casablanca',
          active_date: '2026-12-28', lifecycle: 'tracking', initialization: 'initialized', opening_movement_id: u(110),
          day_start_setup_completed: true, successor_period_id: null, rolled_over_at: null, finalization_reference: null,
          provenance: {}, settings: {}, version: 2, created_at: ts('2026-12-01 07:00:00+00'), updated_at: ts('2026-12-20 07:00:00+00') },
      ],
      personal_expenses: [
        mv(100, 'opening', 'in', 500000, '2026-11-01', ID.period1),
        mv(101, 'expense', 'out', 4550, '2026-11-03', ID.period1, { category: 'groceries', need_vs_want: 'need' }),
        mv(102, 'income', 'in', 120000, '2026-11-10', ID.period1),
        mv(103, 'expense', 'out', 9999, '2026-11-11', ID.period1, { category: 'fun', need_vs_want: 'want', deleted_at: ts('2026-11-12 10:00:00+00') }),
        mv(104, 'savings_transfer', 'out', 50000, '2026-11-25', ID.period1),
        mv(110, 'opening', 'in', 565450, '2026-12-01', ID.period2),
        mv(111, 'expense', 'out', 1800, '2026-12-02', ID.period2, { category: 'coffee', need_vs_want: 'want' }),
        mv(112, 'reconciliation_adjustment', 'in', 250, '2026-12-05', ID.period2),
        mv(113, 'expense', 'out', 3000, '2026-12-06', null, { category: 'transport', need_vs_want: 'need' }),
      ],
      money_policy_versions: [
        { id: u(120), period_id: ID.period2, version: 1, effective_date: '2026-12-01', policy: { mode: 'standard' }, created_at: ts('2026-12-01 07:00:00+00') },
      ],
      money_day_start_baselines: [
        { id: u(130), period_id: ID.period2, date: '2026-12-02', version: 1, policy_version_id: u(120), algorithm_version: 'v1',
          availability: 'available', unavailable_reason: null, cash_minor: 565450, commitments_minor: 0, savings_target_minor: null,
          savings_funded_minor: null, emergency_target_minor: null, emergency_used_minor: null, inputs: {}, created_at: ts('2026-12-02 07:00:00+00') },
      ],
      money_day_closes: [
        { id: u(140), period_id: ID.period2, close_date: '2026-12-02', status: 'closed', note: null, operation_id: u(141),
          close_fingerprint: 'a'.repeat(64), expected_period_version: 1, period_version_after: 2, active_date_after: '2026-12-03',
          lifecycle_after: 'tracking', is_final_day: false, algorithm_version: 'v1', policy_version_id: u(120), policy_version: 1,
          baseline_version: 1, included_movement_ids: [u(111)], snapshot: { cash: 1 }, created_at: ts('2026-12-02 22:00:00+00') },
      ],
      money_obligation_templates: [
        { id: u(150), kind: 'bill', description: 'Internet', amount_minor: 25000, currency: 'MAD', cadence: 'monthly',
          due_day_of_month: 5, due_weekday: null, start_date: '2026-11-01', end_date: null, need_vs_want: 'need', purpose: 'fixed',
          counts_in_daily: false, category: 'bills', lifecycle: 'active', idempotency_key: 'tpl-1', create_fingerprint: 'b'.repeat(64),
          version: 1, created_at: ts('2026-11-01 07:00:00+00'), updated_at: ts('2026-11-01 07:00:00+00') },
      ],
      money_obligations: [
        { id: u(160), template_id: u(150), kind: 'bill', description: 'Internet', amount_minor: 25000, currency: 'MAD',
          period_start: '2026-12-01', period_end: '2026-12-31', due_date: '2026-12-05', need_vs_want: 'need', purpose: 'fixed',
          counts_in_daily: false, category: 'bills', state: 'pending', state_effective_date: '2026-12-01', state_reason: null,
          state_history: [], payment_expense_id: null, payment_evidence: null, idempotency_key: 'ob-1',
          create_fingerprint: 'c'.repeat(64), version: 1, created_at: ts('2026-12-01 07:00:00+00'), updated_at: ts('2026-12-01 07:00:00+00') },
      ],
      money_budget_plans: [
        { id: u(170), period_id: ID.period2, currency: 'MAD', allocations: { groceries: 100000 }, savings_target_minor: 50000,
          emergency_target_minor: null, coffee_weekly_spend_limit_minor: 7000, coffee_weekly_visit_limit: 4, version: 1,
          created_at: ts('2026-12-01 07:00:00+00'), updated_at: ts('2026-12-01 07:00:00+00') },
      ],
      money_coffee_visits: [
        { id: u(180), visit_key: 'visit-1', visit_fingerprint: 'd'.repeat(64), local_date: '2026-12-02', timezone: 'Africa/Casablanca',
          note: null, version: 1, created_at: ts('2026-12-02 09:00:00+00'), updated_at: ts('2026-12-02 09:00:00+00') },
      ],
      money_coffee_visit_lines: [
        { id: u(181), visit_id: u(180), expense_id: u(111), created_at: ts('2026-12-02 09:00:00+00') },
      ],
      money_period_rollovers: [
        { id: u(190), source_period_id: ID.period1, successor_period_id: ID.period2, operation_id: 'roll-1',
          request_fingerprint: 'e'.repeat(64), opening_mode: 'carry', opening_amount_minor: 565450, closing_cash_minor: 565450,
          closing_cutoff_date: '2026-11-30', unpaid_treatment: null, reconciliation_accepted_note: null, unverified_days_note: null,
          unverified_days_count: 0, reconciliation: {}, generated_occurrence_count: 1, carried_occurrence_count: 0,
          cancelled_occurrence_count: 0, created_at: ts('2026-12-01 07:00:00+00') },
      ],
      money_period_rollover_bridges: [],
      money_import_adoptions: [],
      money_category_caps: [
        { category: 'coffee', cap_minor: 30000 },
        { category: 'groceries', cap_minor: 0 },
      ],
    },
  }
}

function mv(n, kind, direction, amount, date, period, extra = {}) {
  return {
    id: u(n), kind, direction, occurred_at: null, booking_date: date, amount_minor: amount, currency: 'MAD',
    category: null, item_label: null, note: null, merchant: null, need_vs_want: null, payment_method: null, purpose: null,
    counts_in_daily: true, period_id: period, idempotency_key: 'mv-' + n, create_fingerprint: 'f'.repeat(64), version: 1,
    deleted_at: null, created_at: '2026-11-01 07:00:00+00', updated_at: '2026-11-01 07:00:00+00', ...extra,
  }
}
