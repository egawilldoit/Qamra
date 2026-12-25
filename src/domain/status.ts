import { REASONS } from './types'
import type { DeliveryState, Evidence, ItemState, Reason, Verdict } from './types'

function normalize(value: string): string {
  return value.trim().toLowerCase()
}

function sortReasons(reasons: Reason[]): Reason[] {
  return [...new Set(reasons)].sort(
    (a, b) => reasonRank(a) - reasonRank(b) || REASONS.indexOf(a) - REASONS.indexOf(b),
  )
}

function sortCleared(cleared: Reason[]): Reason[] {
  return [...new Set(cleared)].sort(
    (a, b) => REASONS.indexOf(a) - REASONS.indexOf(b),
  )
}

export function egaTaskVerdict(input: {
  status: string
  priority?: string
  hasBlockedReason?: boolean
  plannedFor?: string | null
}): Verdict {
  const status = normalize(input.status)
  let state: ItemState
  let known = true
  let blocked = false

  switch (status) {
    case 'todo':
      state = 'todo'
      break
    case 'in_progress':
      state = 'in_progress'
      break
    case 'review':
      state = 'review'
      break
    case 'blocked':
      state = 'blocked'
      blocked = true
      break
    case 'done':
      state = 'completed'
      break
    case 'canceled':
    case 'cancelled':
      state = 'cancelled'
      break
    default:
      state = 'unknown'
      known = false
  }

  const reasons: Reason[] = blocked ? ['blocked'] : []
  const cleared: Reason[] = known && !blocked ? ['blocked'] : []
  const evidence: Evidence = {}
  if (input.priority !== undefined) evidence.priority = input.priority
  if (input.hasBlockedReason !== undefined) evidence.hasBlockedReason = input.hasBlockedReason
  if (input.plannedFor !== undefined) evidence.plannedFor = input.plannedFor

  return {
    state,
    delivery: null,
    reasons: sortReasons(reasons),
    cleared: sortCleared(cleared),
    evidence,
  }
}

export function t3ThreadVerdict(input: {
  status: string
  waitingForInput?: boolean
  blockedOnThreadWait?: boolean
  pendingTasks: number
  relationship?: 'fork' | 'subagent' | null
}): Verdict {
  const status = normalize(input.status)
  let state: ItemState
  let known = true
  let failed = false

  switch (status) {
    case 'preparing':
    case 'queued':
    case 'starting':
      state = 'queued'
      break
    case 'running':
      state = 'running'
      break
    case 'waiting':
      state = 'waiting'
      break
    case 'completed':
      state = 'completed'
      break
    case 'failed':
      state = 'failed'
      failed = true
      break
    case 'interrupted':
      state = 'interrupted'
      break
    case 'cancelled':
      state = 'cancelled'
      break
    case 'rolled_back':
      state = 'rolled_back'
      break
    case 'idle':
      state = 'paused'
      break
    default:
      state = 'unknown'
      known = false
  }

  const reasons: Reason[] = []
  const cleared: Reason[] = []

  if (failed && input.relationship !== 'subagent') {
    reasons.push('run_failed')
  } else if (failed) {
    // The parent thread started this run and deals with its failure.
    cleared.push('run_failed')
  } else if (known && status !== 'idle') {
    cleared.push('run_failed')
  }

  if (input.waitingForInput === true) {
    reasons.push('input_requested')
    if (!failed) state = 'waiting'
  } else if (input.waitingForInput === false || (known && state !== 'waiting' && status !== 'idle')) {
    // A run that moved on is not waiting, even if the source leaves the flag out.
    cleared.push('input_requested')
  }

  const evidence: Evidence = {}
  if (input.relationship !== undefined) evidence.relationship = input.relationship
  if (state === 'completed' && input.pendingTasks > 0) {
    evidence.pendingWork = input.pendingTasks
  }
  if (state === 'waiting') {
    if (input.waitingForInput === true) {
      evidence.waitKind = 'input'
    } else {
      evidence.waitKind =
        input.blockedOnThreadWait === true || input.pendingTasks > 0 ? 'work' : 'unknown'
    }
  }

  return {
    state,
    delivery: null,
    reasons: sortReasons(reasons),
    cleared: sortCleared(cleared),
    evidence,
  }
}

function mapDelivery(status: string): DeliveryState {
  switch (normalize(status)) {
    case 'delivered':
      return 'delivered'
    case 'failed':
      return 'failed'
    case 'pending':
      return 'pending'
    case 'unverified':
      return 'unverified'
    default:
      return 'unknown'
  }
}

export function hermesJobVerdict(input: {
  enabled: boolean
  state: string | null
  executionStatus: string
  deliveryStatus: string
  missed: boolean
  missedRuns: number
  schedule: string | null
  nextRunAt: number | null
  lastRunAt: number | null
  lastSuccessAt: number | null
}): Verdict {
  const execution = normalize(input.executionStatus)
  const delivery = mapDelivery(input.deliveryStatus)
  const reasons: Reason[] = []
  const cleared: Reason[] = []
  let state: ItemState

  switch (execution) {
    case 'running':
    case 'started':
    case 'in_progress':
      state = 'running'
      break
    case 'claimed':
    case 'queued':
    case 'pending':
      state = 'queued'
      break
    case 'completed':
    case 'succeeded':
    case 'success':
      state = 'completed'
      cleared.push('execution_failed')
      break
    case 'failed':
    case 'error':
      state = 'failed'
      reasons.push('execution_failed')
      break
    case 'cancelled':
    case 'canceled':
      state = 'cancelled'
      break
    case '':
    case 'unknown':
      state = input.enabled ? 'scheduled' : 'paused'
      break
    default:
      state = 'unknown'
  }

  if (input.missed) {
    reasons.push('execution_missed')
    if (state !== 'running' && state !== 'queued' && state !== 'failed') {
      state = 'missed'
    }
  } else {
    cleared.push('execution_missed')
  }

  if (delivery === 'failed') {
    reasons.push('delivery_failed')
  } else if (delivery === 'delivered') {
    cleared.push('delivery_failed')
  }

  return {
    state,
    delivery,
    reasons: sortReasons(reasons),
    cleared: sortCleared(cleared),
    evidence: {
      schedule: input.schedule,
      nextRunAt: input.nextRunAt,
      lastRunAt: input.lastRunAt,
      lastSuccessAt: input.lastSuccessAt,
      missedRuns: input.missedRuns,
    },
  }
}

export function hermesBotVerdict(input: {
  status: string
  served: boolean | null
  parked: boolean
  heartbeatFresh?: boolean
}): Verdict {
  let state: ItemState
  if (input.parked) {
    state = 'paused'
  } else {
    switch (normalize(input.status)) {
      case 'healthy':
        state = 'online'
        break
      case 'degraded':
        state = 'degraded'
        break
      default:
        state = 'unknown'
    }
  }

  const evidence: Evidence = { served: input.served }
  if (input.heartbeatFresh !== undefined) evidence.heartbeatFresh = input.heartbeatFresh

  return {
    state,
    delivery: null,
    reasons: [],
    cleared: [],
    evidence,
  }
}

export function hermesIncidentVerdict(input: { state: string; kind: string }): Verdict {
  let state: ItemState
  const reasons: Reason[] = []
  const cleared: Reason[] = []

  switch (normalize(input.state)) {
    case 'open':
      state = 'open'
      reasons.push('incident_open')
      break
    case 'resolved':
      state = 'resolved'
      cleared.push('incident_open')
      break
    default:
      state = 'unknown'
  }

  return {
    state,
    delivery: null,
    reasons: sortReasons(reasons),
    cleared: sortCleared(cleared),
    evidence: { incidentKind: input.kind },
  }
}

export function reconcileReasons(
  previous: readonly Reason[],
  verdict: Pick<Verdict, 'reasons' | 'cleared'>,
): Reason[] {
  const cleared = new Set(verdict.cleared)
  const combined = [...verdict.reasons]
  for (const reason of previous) {
    if (!cleared.has(reason)) combined.push(reason)
  }
  return sortReasons(combined)
}

const REASON_RANK: Record<Reason, 1 | 2 | 3 | 4> = {
  input_requested: 1,
  run_failed: 2,
  execution_failed: 2,
  execution_missed: 2,
  delivery_failed: 2,
  incident_open: 2,
  blocked: 3,
  overdue: 4,
}

export function reasonRank(reason: Reason): 1 | 2 | 3 | 4 {
  return REASON_RANK[reason]
}

export function attentionRank(reasons: readonly Reason[]): number | null {
  if (reasons.length === 0) return null
  let minimum = reasonRank(reasons[0]!)
  for (const reason of reasons) {
    const rank = reasonRank(reason)
    if (rank < minimum) minimum = rank
  }
  return minimum
}

export function isActiveState(state: ItemState): boolean {
  return state === 'running'
}

export function isInFlightState(state: ItemState): boolean {
  return state === 'running' || state === 'queued' || state === 'waiting'
}

export function isOpenTaskState(state: ItemState): boolean {
  return (
    state === 'todo' || state === 'in_progress' || state === 'review' || state === 'blocked'
  )
}
