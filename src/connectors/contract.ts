import type { ZodType } from 'zod'
import type {
  Extent,
  IdentityObservation,
  Observation,
  PlanSnapshot,
  Provider,
} from '../domain/types'
import type { CreateAction, ItemAction } from './actions'
import type { ContentReader } from './content'
import { ConnectorError } from './errors'
import type { McpClient, McpEra } from './mcp'

export type ScopeRequest = {
  target: string
  cursor: string | null
  observedAt: number
  linkOrigin: string | null
}

export type ScopeResult = {
  observations: Observation[]
  extent: Extent
  rowsSeen: number
  identities?: IdentityObservation[]
  plan?: PlanSnapshot
  /** Native keys the source itself moved away or archived. */
  retiredKeys?: string[]
  /** Approved native targets that per-target scopes should exist for. */
  targets?: string[]
  /** Persisted only in the same batch as the observations. */
  cursor?: string
}

export type ScopeDefinition = {
  name: string
  label: (target: string) => string
  operation: string
  intervalMs: number
  staleMs: number
  perTarget?: boolean
  /**
   * A complete read lists every current member, so absence ends membership.
   * Otherwise absence proves nothing.
   */
  authoritative: boolean
  /** Scopes to re-check at once when a member leaves this one. */
  followUp?: string[]
  read: (client: McpClient, request: ScopeRequest) => Promise<ScopeResult>
}

export type OperationContract = {
  label: string
  /** Arguments Qamra sends. Each must still exist in the advertised schema. */
  arguments: readonly string[]
}

export type ConnectorDefinition = {
  provider: Provider
  label: string
  era: McpEra
  method: 'oauth' | 'private'
  contractVersion: string
  /** OAuth scopes Qamra may request. Only advertised ones are sent. */
  oauthScopes: readonly string[]
  /** The only operations the background sync may call. */
  operations: Readonly<Record<string, OperationContract>>
  /** Operations that need the owner to press something. The sync cannot call them. */
  actionOperations: Readonly<Record<string, OperationContract>>
  actions: readonly ItemAction[]
  create?: CreateAction
  content?: ContentReader
  scopes: readonly ScopeDefinition[]
  limits: readonly string[]
}

export const allOperations = (connector: ConnectorDefinition) => ({
  ...connector.operations,
  ...connector.actionOperations,
})

export function parsePayload<T>(schema: ZodType<T>, payload: unknown): T {
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new ConnectorError('contract_mismatch')
  return parsed.data
}

/** Malformed rows are dropped and make the read partial; they never erase stored facts. */
export function parseRows<T>(schema: ZodType<T>, rows: readonly unknown[]): { rows: T[]; dropped: number } {
  const valid: T[] = []
  for (const row of rows) {
    const parsed = schema.safeParse(row)
    if (parsed.success) valid.push(parsed.data)
  }
  return { rows: valid, dropped: rows.length - valid.length }
}

export function instant(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  // Epoch seconds and milliseconds are far apart for any plausible date.
  if (typeof value === 'number') return Math.round(value < 1e11 ? value * 1000 : value)
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/

/** Links are built from an approved origin and a safe ID, never from source text. */
export function buildLink(origin: string | null, path: string, query: Record<string, string>): string | null {
  if (!origin || !URL.canParse(origin)) return null
  const base = new URL(origin)
  if (base.protocol !== 'https:' || base.username || base.password) return null
  if (!Object.values(query).every((value) => SAFE_ID.test(value))) return null
  const url = new URL(path, base.origin)
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
  return url.href
}
