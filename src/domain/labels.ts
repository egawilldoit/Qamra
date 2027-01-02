import type {
  Agent,
  DeliveryState,
  Evidence,
  ItemKind,
  ItemState,
  Provider,
  Reason,
} from './types'

export const STATE_LABEL: Record<ItemState, string> = {
  running: 'Running',
  queued: 'Queued',
  waiting: 'Waiting',
  blocked: 'Blocked',
  review: 'In review',
  todo: 'To do',
  in_progress: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  missed: 'Missed',
  interrupted: 'Interrupted',
  cancelled: 'Cancelled',
  rolled_back: 'Rolled back',
  scheduled: 'Scheduled',
  paused: 'Paused',
  online: 'Online',
  degraded: 'Degraded',
  open: 'Open',
  resolved: 'Resolved',
  unknown: 'Unknown',
}

export const REASON_LABEL: Record<Reason, string> = {
  input_requested: 'Input requested',
  run_failed: 'Run failed',
  execution_failed: 'Execution failed',
  execution_missed: 'Run missed',
  delivery_failed: 'Delivery failed',
  incident_open: 'Incident open',
  blocked: 'Blocked',
  overdue: 'Overdue',
}

export const KIND_LABEL: Record<ItemKind, { one: string; many: string }> = {
  task: { one: 'Task', many: 'Tasks' },
  thread: { one: 'Thread', many: 'Threads' },
  job: { one: 'Job', many: 'Jobs' },
  bot: { one: 'Bot', many: 'Bots' },
  incident: { one: 'Incident', many: 'Incidents' },
}

export const SOURCE_LABEL: Record<Provider, string> = {
  ega: 'EGA House',
  t3: 'T3 Code',
  hermes: 'Hermes',
}

export const AGENT_LABEL: Record<Agent, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  opencode: 'OpenCode',
}

export const DELIVERY_LABEL: Record<DeliveryState, string> = {
  delivered: 'Delivered',
  failed: 'Failed',
  pending: 'Pending',
  unverified: 'Unverified',
  unknown: 'Unknown',
}

export function explainReason(
  reason: Reason,
  item: {
    state: ItemState
    delivery: DeliveryState | null
    dueDate: string | null
    evidence: Evidence
  },
): string {
  switch (reason) {
    case 'input_requested':
      return 'The run needs your input.'
    case 'run_failed':
      return 'The run failed.'
    case 'execution_failed':
      return 'The last execution failed.'
    case 'execution_missed': {
      const missed = item.evidence.missedRuns
      if (typeof missed === 'number' && missed > 0) {
        return `${missed} scheduled ${missed === 1 ? 'run was' : 'runs were'} missed.`
      }
      return 'A scheduled run was missed.'
    }
    case 'delivery_failed':
      if (item.state === 'completed') {
        return 'The run finished but its delivery failed.'
      }
      return 'The delivery failed.'
    case 'incident_open': {
      const kind = item.evidence.incidentKind
      if (typeof kind === 'string' && kind.length > 0) {
        return `An incident is open: ${kind}.`
      }
      return 'An incident is open.'
    }
    case 'blocked':
      return 'The task is blocked.'
    case 'overdue':
      if (item.dueDate) {
        return `The task was due on ${item.dueDate}.`
      }
      return 'The task is overdue.'
  }
}

export function describeState(item: {
  state: ItemState
  nativeState: string
  evidence: Evidence
  delivery: DeliveryState | null
}): string {
  if (item.state === 'waiting') {
    if (item.evidence.waitKind === 'input') return 'Input requested'
    if (item.evidence.waitKind === 'work') return 'Waiting on work'
    return 'Waiting, reason unknown'
  }
  if (item.state === 'completed') {
    if ((item.evidence.pendingWork ?? 0) > 0) return 'Run finished, work pending'
    if (item.delivery === 'failed') return 'Completed, delivery failed'
    return STATE_LABEL.completed
  }
  if (item.state === 'queued') return 'Starting or queued'
  if (item.state === 'scheduled') return 'Scheduled'
  if (item.state === 'online') return 'Online'
  return STATE_LABEL[item.state]
}
