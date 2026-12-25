import { z } from 'zod'
import type { DeliveryState, Evidence, ItemKind, ItemState } from '../domain/types'
import { ConnectorError } from './errors'
import type { McpClient } from './mcp'

/** What an action may know about the item it acts on. All of it comes from storage. */
export type ActionTarget = {
  kind: ItemKind
  nativeKey: string
  containerKey: string | null
  state: ItemState
  delivery: DeliveryState | null
  evidence: Evidence
  /** Today in the owner's planning zone. */
  today: string
  timerRunning: boolean
}

export type ActionInput = {
  text: string
  /** UUID chosen by the browser. Sources use it to refuse a second identical write. */
  requestId: string
}

export type ItemAction = {
  id: string
  label: string
  operation: string
  /** Asked before the action runs. */
  confirm?: string
  /** Free text the owner writes. */
  input?: { label: string; maxLength: number }
  available: (target: ActionTarget) => boolean
  /** Returns text to show once. It is never stored. */
  run: (client: McpClient, target: ActionTarget, input: ActionInput) => Promise<string | null>
}

export type CreateInput = {
  /** Native ID of the project at the source. */
  projectKey: string
  text: string
  dueDate: string | null
  requestId: string
}

export type CreateAction = {
  kind: 'task' | 'thread'
  identity: 'ega_project' | 't3_project'
  operation: string
  run: (client: McpClient, input: CreateInput) => Promise<void>
}

/** The source answered and said no. The message is Qamra's own, never source text. */
export class ActionRefused extends Error {}

const REFUSALS: Record<string, string> = {
  job_paused: 'This job is paused. Resume it first.',
  no_saved_output: 'Hermes has no saved output to deliver again.',
  already_delivered: 'This output was already delivered.',
  delivery_in_flight: 'A delivery is already under way.',
  api_key_missing: 'This bot has no API key yet, so it cannot take messages.',
  budget_exceeded: 'This bot is at its run limit. Try again when a run ends.',
  idempotency_key_conflict: 'This request was already sent with different text.',
}

const outcome = z.object({
  ok: z.boolean().optional(),
  _tag: z.string().optional(),
  code: z.union([z.string(), z.number()]).nullish(),
  error: z.unknown().optional(),
})

/** Sources can report a refusal inside a successful answer. */
export function requireDone(payload: unknown): void {
  const parsed = outcome.safeParse(payload)
  if (!parsed.success) throw new ConnectorError('contract_mismatch')
  const { ok, _tag, code, error } = parsed.data
  if (code && REFUSALS[code]) throw new ActionRefused(REFUSALS[code])
  if (ok === false || code || error || _tag?.endsWith('Failure')) throw new ConnectorError('tool_error')
}
