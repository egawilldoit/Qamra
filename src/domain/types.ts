/** Shared vocabulary. Provider payloads never cross this boundary. */

export const PROVIDERS = ['ega', 't3', 'hermes'] as const
export type Provider = (typeof PROVIDERS)[number]

export const ITEM_KINDS = ['task', 'thread', 'job', 'bot', 'incident'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const ITEM_STATES = [
  'running',
  'queued',
  'waiting',
  'blocked',
  'review',
  'todo',
  'in_progress',
  'completed',
  'failed',
  'missed',
  'interrupted',
  'cancelled',
  'rolled_back',
  'scheduled',
  'paused',
  'online',
  'degraded',
  'open',
  'resolved',
  'unknown',
] as const
export type ItemState = (typeof ITEM_STATES)[number]

export const DELIVERY_STATES = ['delivered', 'failed', 'pending', 'unverified', 'unknown'] as const
export type DeliveryState = (typeof DELIVERY_STATES)[number]

export const REASONS = [
  'input_requested',
  'run_failed',
  'execution_failed',
  'execution_missed',
  'delivery_failed',
  'incident_open',
  'blocked',
  'overdue',
] as const
export type Reason = (typeof REASONS)[number]

/** Coding agents a T3 Code thread can run on. */
export const AGENTS = ['claude', 'codex', 'cursor', 'opencode'] as const
export type Agent = (typeof AGENTS)[number]

/** Only for state 'waiting'. */
export type WaitKind = 'input' | 'work' | 'unknown'

/** Allowlisted structured facts. Never free text from a source. */
export type Evidence = {
  waitKind?: WaitKind
  /** Background or child work still outstanding after a run ended. */
  pendingWork?: number
  schedule?: string | null
  nextRunAt?: number | null
  lastRunAt?: number | null
  lastSuccessAt?: number | null
  missedRuns?: number
  priority?: string
  plannedFor?: string | null
  hasBlockedReason?: boolean
  incidentKind?: string
  relationship?: 'fork' | 'subagent' | null
  agent?: Agent
  heartbeatFresh?: boolean
  served?: boolean | null
}

/** Verdict produced by the pure status rules in status.ts. */
export type Verdict = {
  state: ItemState
  delivery: DeliveryState | null
  /** Reasons this evidence asserts. */
  reasons: Reason[]
  /** Reasons this evidence affirmatively disproves. Anything else is kept. */
  cleared: Reason[]
  evidence: Evidence
}

export type IdentityType =
  | 'ega_project'
  | 't3_project'
  | 'hermes_bot'
  | 'hermes_job'
  | 'item'

export type Outcome = {
  executionKey: string
  state: ItemState
  delivery: DeliveryState | null
  completedAt: number | null
}

/**
 * One validated source record. `undefined` means this collection does not
 * supply the field, so the stored value is preserved. `null` means the source
 * says there is no value.
 */
export type Observation = Verdict & {
  kind: ItemKind
  nativeKey: string
  parentKey?: string | null
  /** Native ID of the owning project, repository or bot. */
  containerKey?: string | null
  /** Fallback when a collection only supplies a project slug. */
  containerSlug?: string | null
  /** Source title. Dropped before persistence unless the owner opted in. */
  title?: string
  nativeState: string
  dueDate?: string | null
  sourceUpdatedAt?: number | null
  completedAt?: number | null
  url: string | null
  outcome?: Outcome
}

export type IdentityObservation = {
  type: Exclude<IdentityType, 'item'>
  nativeId: string
  label: string
  slug: string | null
}

export const SECTION_BY_STATE = ['planned', 'in_progress', 'blocked', 'completed'] as const
export type PlanBlock = (typeof SECTION_BY_STATE)[number]

export type PlanEntry = { taskKey: string; position: number; block: PlanBlock }
export type PlanSnapshot = {
  date: string
  entries: PlanEntry[]
  suggestions: string[]
  /** null: the source says no timer runs. undefined: the source could not say. */
  timer: { taskKey: string; startedAt: number | null } | null | undefined
  trackedSeconds: number | null
}

export type Extent = 'complete' | 'partial'
export type Freshness = 'fresh' | 'stale' | 'never'
