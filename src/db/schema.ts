import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
  DeliveryState,
  Extent,
  IdentityType,
  ItemKind,
  ItemState,
  PlanBlock,
  Provider,
} from '../domain/types'
import type { ConnectionState } from '../shared/api'

/**
 * Property names equal column names so raw D1 rows share these types.
 * Instants are UTC epoch milliseconds. Plan days are ISO dates.
 */

export const settings = sqliteTable('settings', {
  id: integer().primaryKey(),
  owner_zone: text().notNull().default('UTC'),
  planning_zone: text().notNull().default('UTC'),
  theme: text().$type<'system' | 'light' | 'dark'>().notNull().default('system'),
  title_policy: text().$type<'alias' | 'titles'>().notNull().default('alias'),
  quiet_hours_start: integer(),
  quiet_hours_end: integer(),
  /** 0 stops the EGA House sync once native data is verified. */
  ega_sync_enabled: integer().notNull().default(1),
  revision: integer().notNull().default(1),
  /** Bumped by every committed projection or local change. */
  projection_revision: integer().notNull().default(1),
})

export const connections = sqliteTable('connections', {
  id: text().$type<Provider>().primaryKey(),
  provider: text().$type<Provider>().notNull(),
  label: text().notNull(),
  auth_state: text().$type<ConnectionState>().notNull().default('disconnected'),
  /** Advances on connect, disconnect and purge. Older sync passes cannot commit. */
  epoch: integer().notNull().default(1),
  contract_version: text(),
  tool_digest: text(),
  /** JSON: Record<operation, 'ok' | 'missing' | 'incompatible'> */
  capabilities: text().notNull().default('{}'),
  contract_checked_at: integer(),
})

export const grants = sqliteTable('grants', {
  connection_id: text()
    .$type<Provider>()
    .primaryKey()
    .references(() => connections.id, { onDelete: 'cascade' }),
  ciphertext: text().notNull(),
  nonce: text().notNull(),
  key_version: integer().notNull(),
  expires_at: integer(),
  revision: integer().notNull().default(1),
  refresh_lease_until: integer().notNull().default(0),
})

export const oauth_sessions = sqliteTable('oauth_sessions', {
  state_hash: text().primaryKey(),
  connection_id: text()
    .$type<Provider>()
    .notNull()
    .references(() => connections.id, { onDelete: 'cascade' }),
  owner_hash: text().notNull(),
  ciphertext: text().notNull(),
  nonce: text().notNull(),
  key_version: integer().notNull(),
  expires_at: integer().notNull(),
})

export const sync_scopes = sqliteTable(
  'sync_scopes',
  {
    /** '<connection>:<scope>' */
    id: text().primaryKey(),
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    scope: text().notNull(),
    /** Native target such as a bot name, or ''. */
    target: text().notNull().default(''),
    cursor: text(),
    generation: integer().notNull().default(0),
    lease_token: text(),
    lease_expires_at: integer().notNull().default(0),
    last_attempt_at: integer(),
    last_success_at: integer(),
    last_complete_at: integer(),
    next_attempt_at: integer().notNull().default(0),
    extent: text().$type<Extent>().notNull().default('partial'),
    failures: integer().notNull().default(0),
    error_code: text(),
  },
  (t) => [
    uniqueIndex('sync_scopes_identity').on(t.connection_id, t.scope, t.target),
    index('sync_scopes_due').on(t.next_attempt_at),
  ],
)

export const projects = sqliteTable('projects', {
  id: text().primaryKey(),
  name: text().notNull(),
  sort_order: integer().notNull().default(0),
  archived: integer().notNull().default(0),
  revision: integer().notNull().default(1),
  /** Native project fields (migration 0006). */
  area_id: text(),
  description: text(),
  status: text().$type<'planned' | 'active' | 'done' | 'paused' | 'archived'>().notNull().default('active'),
  is_inbox: integer().notNull().default(0),
  /** Original EGA House project UUID when this project came from EGA House. */
  ega_project_id: text(),
  archived_at: integer(),
  created_at: integer(),
  updated_at: integer(),
})

export const project_links = sqliteTable(
  'project_links',
  {
    id: text().primaryKey(),
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    identity_type: text().$type<IdentityType>().notNull(),
    native_id: text().notNull(),
    /** Null while the owner keeps source titles private. */
    label: text(),
    slug: text(),
    project_id: text().references(() => projects.id, { onDelete: 'set null' }),
    /** Item overrides only: 1 pins the item to Unmapped. */
    explicit: integer().notNull().default(0),
    revision: integer().notNull().default(1),
  },
  (t) => [
    uniqueIndex('project_links_identity').on(t.connection_id, t.identity_type, t.native_id),
    index('project_links_project').on(t.project_id),
  ],
)

export const items = sqliteTable(
  'items',
  {
    id: text().primaryKey(),
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    kind: text().$type<ItemKind>().notNull(),
    native_key: text().notNull(),
    parent_key: text(),
    container_key: text(),
    project_id: text().references(() => projects.id, { onDelete: 'set null' }),
    title: text(),
    native_state: text().notNull(),
    state: text().$type<ItemState>().notNull(),
    delivery: text().$type<DeliveryState>(),
    /** JSON Reason[] without time-dependent 'overdue'. */
    reasons: text().notNull().default('[]'),
    attention_rank: integer(),
    attention_since: integer(),
    /** JSON Evidence */
    evidence: text().notNull().default('{}'),
    url: text(),
    due_date: text(),
    source_updated_at: integer(),
    completed_at: integer(),
    observed_at: integer().notNull(),
    retired_at: integer(),
    digest: text().notNull(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    uniqueIndex('items_identity').on(t.connection_id, t.kind, t.native_key),
    index('items_project_state').on(t.project_id, t.state),
    index('items_attention').on(t.attention_rank, t.attention_since),
    index('items_state').on(t.state, t.observed_at),
    index('items_due').on(t.due_date),
    index('items_parent').on(t.connection_id, t.parent_key),
    index('items_retired').on(t.retired_at),
  ],
)

export const memberships = sqliteTable(
  'memberships',
  {
    scope_id: text()
      .notNull()
      .references(() => sync_scopes.id, { onDelete: 'cascade' }),
    item_id: text()
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    generation: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scope_id, t.item_id] }),
    index('memberships_item').on(t.item_id),
  ],
)

export const plan_entries = sqliteTable(
  'plan_entries',
  {
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    date: text().notNull(),
    task_key: text().notNull(),
    selected: integer().notNull(),
    position: integer().notNull(),
    block: text().$type<PlanBlock>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.connection_id, t.date, t.task_key] })],
)

export const plan_days = sqliteTable(
  'plan_days',
  {
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    date: text().notNull(),
    timer_known: integer().notNull().default(0),
    timer_task_key: text(),
    timer_started_at: integer(),
    tracked_seconds: integer(),
    digest: text().notNull(),
    observed_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.connection_id, t.date] })],
)

export const outcomes = sqliteTable(
  'outcomes',
  {
    id: text().primaryKey(),
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    item_id: text()
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    execution_key: text().notNull(),
    project_id: text().references(() => projects.id, { onDelete: 'set null' }),
    state: text().$type<ItemState>().notNull(),
    delivery: text().$type<DeliveryState>(),
    completed_at: integer(),
    observed_at: integer().notNull(),
    /** completed_at when known, otherwise the first observation. */
    sort_at: integer().notNull(),
  },
  (t) => [
    uniqueIndex('outcomes_execution').on(t.item_id, t.execution_key),
    index('outcomes_sort').on(t.sort_at, t.id),
    index('outcomes_project').on(t.project_id, t.sort_at),
  ],
)

export const events = sqliteTable(
  'events',
  {
    seq: integer().primaryKey({ autoIncrement: true }),
    transition_key: text().notNull(),
    connection_id: text()
      .$type<Provider>()
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    item_id: text()
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    project_id: text().references(() => projects.id, { onDelete: 'set null' }),
    before: text(),
    after: text().notNull(),
    occurred_at: integer(),
    observed_at: integer().notNull(),
  },
  (t) => [
    uniqueIndex('events_transition').on(t.transition_key),
    index('events_project').on(t.project_id, t.seq),
    index('events_item').on(t.item_id, t.seq),
    index('events_observed').on(t.observed_at),
  ],
)

/** No item foreign key: a pin outlives its row as an unavailable placeholder. */
export const pins = sqliteTable('pins', {
  item_id: text().primaryKey(),
  connection_id: text()
    .$type<Provider>()
    .notNull()
    .references(() => connections.id, { onDelete: 'cascade' }),
  kind: text().$type<ItemKind>().notNull(),
  pinned_at: integer().notNull(),
})

export const read_positions = sqliteTable('read_positions', {
  feed: text().primaryKey(),
  seq: integer().notNull(),
})

export const sync_runs = sqliteTable(
  'sync_runs',
  {
    id: text().primaryKey(),
    scope_id: text().notNull(),
    started_at: integer().notNull(),
    duration_ms: integer().notNull(),
    outcome: text().notNull(),
    calls: integer().notNull(),
    bytes: integer().notNull(),
    rows_seen: integer().notNull(),
    rows_changed: integer().notNull(),
    retry_class: text(),
  },
  (t) => [index('sync_runs_started').on(t.started_at)],
)

/** A failed lease check writes NULL here, which aborts the whole batch. */
export const lease_guard = sqliteTable('lease_guard', {
  id: integer().primaryKey(),
  ok: integer().notNull(),
})

export const push_subscriptions = sqliteTable('push_subscriptions', {
  id: text().primaryKey(),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  label: text().notNull(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  last_sent_at: integer(),
  last_error: text(),
})

export const push_dispatches = sqliteTable('push_dispatches', {
  item_id: text().primaryKey(),
  fingerprint: text().notNull(),
  notified_at: integer().notNull(),
})

export * from './native'
