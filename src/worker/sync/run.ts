import { CONNECTORS, findScope } from '../../connectors'
import { ConnectorError, type FailureCode, toFailure } from '../../connectors/errors'
import { Budget } from '../../connectors/http'
import { McpClient } from '../../connectors/mcp'
import { type ScopeRow, all, bumpRevision, readSettings } from '../../db/rows'
import type { Provider } from '../../domain/types'
import { type Env, endpointFor, linkOriginFor } from '../env'
import { accessToken } from '../grants'
import { dispatchPushNotifications } from '../push'
import { commitScope, dropScopeAccess, guardedBatch, leaseGuard } from './commit'
import { type ContractReport, checkContract } from './contract-check'
import { CONTRACT_INTERVAL_MS, CONTRACT_SCOPE, scopeId } from './scopes'

/** Per-pass ceilings. The free plan allows 50 outbound requests and 10 ms CPU. */
const LIMITS = {
  scopes: 5,
  calls: 24,
  bytes: 4_000_000,
  wallMs: 40_000,
  callMs: 8_000,
  leaseMs: 60_000,
} as const

const BACKOFF_MS = [60_000, 120_000, 240_000, 480_000, 900_000]
const CONTRACT_RETRY_MS = 3_600_000

type DueScope = ScopeRow & { epoch: number }

async function claimScopes(db: D1Database, only?: Provider): Promise<DueScope[]> {
  const now = Date.now()
  const due = await all<{ id: string }>(
    db
      .prepare(
        `SELECT s.id FROM sync_scopes s JOIN connections c ON c.id = s.connection_id
         WHERE s.next_attempt_at <= ?1 AND s.lease_expires_at < ?1 AND c.auth_state = 'connected'
           AND (?2 IS NULL OR s.connection_id = ?2)
           AND (s.connection_id <> 'ega' OR (SELECT ega_sync_enabled FROM settings WHERE id = 1) = 1)
         ORDER BY s.next_attempt_at LIMIT ?3`,
      )
      .bind(now, only ?? null, LIMITS.scopes),
  )
  if (due.length === 0) return []
  return all<DueScope>(
    db
      .prepare(
        `UPDATE sync_scopes SET lease_token = ?1, lease_expires_at = ?2, generation = generation + 1,
           last_attempt_at = ?3
         WHERE id IN (SELECT value FROM json_each(?4)) AND lease_expires_at < ?3 AND next_attempt_at <= ?3
           AND (connection_id <> 'ega' OR (SELECT ega_sync_enabled FROM settings WHERE id = 1) = 1)
         RETURNING *, (SELECT epoch FROM connections WHERE id = connection_id) AS epoch`,
      )
      .bind(crypto.randomUUID(), now + LIMITS.leaseMs, now, JSON.stringify(due.map((row) => row.id))),
  )
}

/** One MCP session per source and pass, replaced once if its token is refused. */
class ClientPool {
  readonly #clients = new Map<Provider, Promise<{ client: McpClient; token: string }>>()
  readonly env: Env
  readonly budget: Budget
  constructor(env: Env, budget: Budget) {
    this.env = env
    this.budget = budget
  }

  get(provider: Provider): Promise<{ client: McpClient; token: string }> {
    const current = this.#clients.get(provider)
    if (current) return current
    const created = this.#create(provider)
    this.#clients.set(provider, created)
    return created
  }

  async #create(provider: Provider, rejected?: string) {
    const token = await accessToken(this.env, provider, rejected)
    return { token, client: createClient(this.env, provider, token, this.budget) }
  }

  async use<T>(provider: Provider, work: (client: McpClient) => Promise<T>): Promise<T> {
    const first = await this.get(provider)
    try {
      return await work(first.client)
    } catch (error) {
      if (!(error instanceof ConnectorError) || error.code !== 'unauthorized') throw error
      const latest = await this.get(provider)
      if (latest.token === first.token) {
        this.#clients.set(provider, this.#create(provider, first.token))
      }
      return work((await this.get(provider)).client)
    }
  }

  async close(): Promise<void> {
    const settled = await Promise.allSettled(this.#clients.values())
    await Promise.all(
      settled.map((entry) => (entry.status === 'fulfilled' ? entry.value.client.close() : undefined)),
    )
  }
}

/** Reads only, unless the caller names the operations of an action the owner started. */
export function createClient(
  env: Env,
  provider: Provider,
  token: string,
  budget: Budget,
  allowed: readonly string[] = Object.keys(CONNECTORS[provider].operations),
): McpClient {
  const endpoint = endpointFor(env, provider)
  if (!endpoint) throw new ConnectorError('not_configured')
  const connector = CONNECTORS[provider]
  return new McpClient({
    ...endpoint,
    era: connector.era,
    bearer: token,
    allowedTools: new Set(allowed),
    budget,
  })
}

export const newBudget = () =>
  new Budget(LIMITS.calls, LIMITS.bytes, Date.now() + LIMITS.wallMs, LIMITS.callMs)

async function dispatchPushSafe(env: Env): Promise<void> {
  try {
    await dispatchPushNotifications(env)
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'push_dispatch_failed',
        class: error instanceof Error ? error.name : 'Error',
      }),
    )
  }
}

export async function runPass(env: Env, only?: Provider): Promise<void> {
  const scopes = await claimScopes(env.DB, only)
  if (scopes.length === 0) {
    // Still run pending push retries or quiet-hours releases on scheduled ticks.
    if (!only) await dispatchPushSafe(env)
    return
  }
  const titlesAllowed = (await readSettings(env.DB)).title_policy === 'titles'
  const budget = newBudget()
  const pool = new ClientPool(env, budget)
  // Scopes of one source can hold the same item, so they commit one after another.
  // Sources run side by side, so a slow one does not hold up the rest.
  const lanes = Map.groupBy(scopes, (scope) => scope.connection_id)
  try {
    await Promise.all(
      [...lanes.values()].map(async (lane) => {
        for (const scope of lane) await runScope(env, pool, scope, titlesAllowed)
      }),
    )
  } finally {
    await pool.close()
  }
  await dispatchPushSafe(env)
}

async function runScope(env: Env, pool: ClientPool, scope: DueScope, titlesAllowed: boolean) {
  const provider = scope.connection_id
  const startedAt = Date.now()
  const before = { calls: pool.budget.calls, bytes: pool.budget.bytes }
  let rowsSeen = 0
  let changed = 0
  let failure: ConnectorError | null = null
  try {
    if (scope.scope === CONTRACT_SCOPE) {
      const report = await pool.use(provider, (client) => checkContract(client, CONNECTORS[provider]))
      await commitContract(env.DB, scope, report)
    } else {
      const definition = findScope(provider, scope.scope)
      if (!definition) throw new ConnectorError('internal')
      const observedAt = Date.now()
      const result = await pool.use(provider, (client) =>
        definition.read(client, {
          target: scope.target,
          cursor: scope.cursor,
          observedAt,
          linkOrigin: linkOriginFor(env, provider),
        }),
      )
      rowsSeen = result.rowsSeen
      const summary = await commitScope({
        db: env.DB,
        provider,
        epoch: scope.epoch,
        scope,
        definition,
        result,
        observedAt,
        titlesAllowed,
      })
      changed = summary.changed
    }
  } catch (error) {
    failure = toFailure(error)
    await recordFailure(env.DB, scope, failure)
  }

  const run = {
    scope: scope.scope,
    connection: provider,
    outcome: failure?.code ?? 'ok',
    detail: failure?.detail,
    duration_ms: Date.now() - startedAt,
    // Shared by concurrent scopes, so these are upper bounds.
    calls: pool.budget.calls - before.calls,
    bytes: pool.budget.bytes - before.bytes,
    rows_seen: rowsSeen,
    rows_changed: changed,
  }
  console.log(JSON.stringify({ event: 'sync', ...run }))
  // Quiet successes stay in logs only, which keeps D1 writes inside the free allowance.
  if (!failure && changed === 0) return
  await env.DB.prepare(
    `INSERT INTO sync_runs
       (id, scope_id, started_at, duration_ms, outcome, calls, bytes, rows_seen, rows_changed, retry_class)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(
      crypto.randomUUID(),
      scope.id,
      startedAt,
      run.duration_ms,
      run.outcome,
      run.calls,
      run.bytes,
      rowsSeen,
      changed,
      failure ? retryClass(failure.code) : null,
    )
    .run()
}

function retryClass(code: FailureCode): 'reconnect' | 'contract' | 'access' | 'scheduled' | 'backoff' {
  switch (code) {
    case 'unauthorized':
      return 'reconnect'
    case 'contract_mismatch':
      return 'contract'
    case 'forbidden':
      return 'access'
    case 'rate_limited':
    case 'budget_exhausted':
    case 'grant_busy':
      return 'scheduled'
    default:
      return 'backoff'
  }
}

function nextAttempt(failure: ConnectorError, failures: number, now: number): number {
  const jitter = 0.8 + Math.random() * 0.4
  switch (failure.code) {
    case 'rate_limited':
      return failure.retryAt ?? now + 60_000
    case 'budget_exhausted':
    case 'grant_busy':
      return now + 30_000
    case 'contract_mismatch':
    case 'forbidden':
      return now + CONTRACT_RETRY_MS * jitter
    default:
      return now + (BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)] ?? 900_000) * jitter
  }
}

async function recordFailure(db: D1Database, scope: DueScope, failure: ConnectorError): Promise<void> {
  const now = Date.now()
  // Another pass or a disconnect owns this scope now. Leave its state alone.
  if (failure.code === 'lease_lost') return
  const released = await db
    .prepare(
      `UPDATE sync_scopes SET lease_token = NULL, lease_expires_at = 0, error_code = ?1,
         failures = failures + ?2, next_attempt_at = ?3
       WHERE id = ?4 AND lease_token = ?5`,
    )
    .bind(
      failure.code,
      failure.code === 'budget_exhausted' || failure.code === 'grant_busy' ? 0 : 1,
      Math.round(nextAttempt(failure, scope.failures, now)),
      scope.id,
      scope.lease_token,
    )
    .run()
  if (released.meta.changes === 0) return

  if (failure.code === 'unauthorized') {
    // Every read joins on auth_state, so this hides the source's data at once.
    await db.batch([
      db
        .prepare(
          `UPDATE connections SET epoch = epoch + 1, auth_state = CASE WHEN EXISTS (
               SELECT 1 FROM grants g WHERE g.connection_id = connections.id AND g.expires_at <= ?1)
             THEN 'expired' ELSE 'revoked' END
           WHERE id = ?2 AND epoch = ?3 AND auth_state = 'connected'`,
        )
        .bind(now, scope.connection_id, scope.epoch),
      bumpRevision(db),
    ])
    return
  }
  if (failure.code === 'forbidden') await dropScopeAccess(db, scope, now)
  if (failure.code === 'contract_mismatch') {
    const operation = findScope(scope.connection_id, scope.scope)?.operation
    if (operation) {
      await db
        .prepare(
          `UPDATE connections SET capabilities = json_set(capabilities, '$.' || ?1, 'incompatible')
           WHERE id = ?2 AND epoch = ?3`,
        )
        .bind(operation, scope.connection_id, scope.epoch)
        .run()
    }
  }
  await bumpRevision(db).run()
}

async function commitContract(db: D1Database, scope: DueScope, report: ContractReport): Promise<void> {
  const provider = scope.connection_id
  const now = Date.now()
  await guardedBatch(db, [
    leaseGuard(db, scope, scope.epoch, now),
    ...contractStatements(db, provider, report, now),
    db
      .prepare(
        `UPDATE sync_scopes SET lease_token = NULL, lease_expires_at = 0, failures = 0, error_code = NULL,
           last_success_at = ?1, last_complete_at = ?1, extent = 'complete', next_attempt_at = ?2
         WHERE id = ?3`,
      )
      .bind(now, now + CONTRACT_INTERVAL_MS, scope.id),
    bumpRevision(db),
  ])
}

export function contractStatements(
  db: D1Database,
  provider: Provider,
  report: ContractReport,
  now: number,
): D1PreparedStatement[] {
  const usable = CONNECTORS[provider].scopes
    .filter((scope) => report.capabilities[scope.operation] === 'ok')
    .map((scope) => scope.name)
  return [
    db
      .prepare(
        `UPDATE connections SET capabilities = ?1, tool_digest = ?2, contract_version = ?3,
           contract_checked_at = ?4 WHERE id = ?5`,
      )
      .bind(
        JSON.stringify(report.capabilities),
        report.digest,
        CONNECTORS[provider].contractVersion,
        now,
        provider,
      ),
    db
      .prepare(
        `UPDATE sync_scopes SET next_attempt_at = ?1
         WHERE connection_id = ?2 AND error_code = 'contract_mismatch' AND lease_expires_at < ?1
           AND scope IN (SELECT value FROM json_each(?3))`,
      )
      .bind(now, provider, JSON.stringify(usable)),
  ]
}

export const contractScopeId = (provider: Provider) => scopeId(provider, CONTRACT_SCOPE)
