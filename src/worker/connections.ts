import { CONNECTORS } from '../connectors'
import { ConnectorError, toFailure } from '../connectors/errors'
import { type Budget } from '../connectors/http'
import {
  base64url,
  beginAuthorization,
  finishAuthorization,
  pendingAuthorizationSchema,
  revokeGrant,
} from '../connectors/oauth'
import { type OauthSessionRow, bumpRevision } from '../db/rows'
import type { Provider } from '../domain/types'
import { open, seal, sha256 } from './crypto'
import { type Env, endpointFor } from './env'
import { ApiError } from './errors'
import { loadGrant, sealGrant } from './grants'
import { guardedBatch } from './sync/commit'
import { checkContract } from './sync/contract-check'
import { contractStatements, createClient, newBudget } from './sync/run'
import { fixedScopeStatements } from './sync/scopes'

const SESSION_MS = 10 * 60_000
const MANUAL_REFRESH_MS = 30_000

const callbackUrl = (env: Env, provider: Provider) => `${env.APP_ORIGIN}/api/oauth/${provider}/callback`
const sessionContext = (provider: Provider, stateHash: string) => `oauth:${provider}:${stateHash}`

const CONNECT_ERRORS: Partial<Record<ConnectorError['code'], string>> = {
  contract_mismatch: 'This source no longer matches what Qamra supports.',
  forbidden: 'The source refused this connection.',
  unauthorized: 'The source did not accept the sign-in.',
  not_configured: 'This source has no endpoint configured in this deployment.',
}

export function connectError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  const { code, retryAt } = toFailure(error)
  return new ApiError(503, code, CONNECT_ERRORS[code] ?? 'The source did not answer. Try again.', retryAt)
}

function requireEndpoint(env: Env, provider: Provider) {
  const endpoint = endpointFor(env, provider)
  if (!endpoint) throw new ConnectorError('not_configured')
  return endpoint
}

/** Starts owner consent, or connects at once for the private gateway. */
export async function connect(env: Env, provider: Provider, subject: string): Promise<string | null> {
  const connector = CONNECTORS[provider]
  const endpoint = requireEndpoint(env, provider)
  if (connector.method === 'private') {
    if (!env.HERMES_GATEWAY_TOKEN) throw new ConnectorError('not_configured')
    await activate(env, provider, env.HERMES_GATEWAY_TOKEN, [])
    return null
  }
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const stateHash = await sha256(state)
  const { authorizeUrl, pending } = await beginAuthorization(
    { resourceUrl: endpoint.url, scopes: connector.oauthScopes },
    callbackUrl(env, provider),
    state,
  )
  const sealed = await seal(env.GRANT_KEYS ?? '', sessionContext(provider, stateHash), pending)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_sessions WHERE connection_id = ?').bind(provider),
    env.DB.prepare(
      `INSERT INTO oauth_sessions
         (state_hash, connection_id, owner_hash, ciphertext, nonce, key_version, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      stateHash,
      provider,
      await sha256(subject),
      sealed.ciphertext,
      sealed.nonce,
      sealed.key_version,
      Date.now() + SESSION_MS,
    ),
  ])
  return authorizeUrl
}

/** Consumes the single-use state before contacting the token endpoint. */
export async function completeCallback(
  env: Env,
  provider: Provider,
  subject: string,
  query: URLSearchParams,
): Promise<void> {
  requireEndpoint(env, provider)
  const state = query.get('state')
  if (!state || state.length > 200) throw new ConnectorError('forbidden')
  const stateHash = await sha256(state)
  const session = await env.DB.prepare(
    'DELETE FROM oauth_sessions WHERE state_hash = ?1 AND connection_id = ?2 RETURNING *',
  )
    .bind(stateHash, provider)
    .first<OauthSessionRow>()
  if (!session || session.expires_at <= Date.now() || session.owner_hash !== (await sha256(subject))) {
    throw new ConnectorError('forbidden')
  }
  const code = query.get('code')
  if (query.has('error') || !code) throw new ConnectorError('forbidden')
  const pending = pendingAuthorizationSchema.parse(
    await open(env.GRANT_KEYS ?? '', sessionContext(provider, stateHash), session),
  )
  const issued = await finishAuthorization(pending, code, query.get('iss'))
  const sealed = await sealGrant(env, provider, issued)
  await activate(env, provider, issued.grant.accessToken, [
    env.DB.prepare(
      `INSERT INTO grants (connection_id, ciphertext, nonce, key_version, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (connection_id) DO UPDATE SET ciphertext = excluded.ciphertext, nonce = excluded.nonce,
         key_version = excluded.key_version, expires_at = excluded.expires_at,
         revision = grants.revision + 1, refresh_lease_until = 0`,
    ).bind(provider, sealed.ciphertext, sealed.nonce, sealed.key_version, sealed.expires_at),
  ])
}

/**
 * Nothing is stored until the source proves at least one reviewed operation.
 * Each operation is then judged alone: a missing one stops only its own scopes.
 */
async function activate(env: Env, provider: Provider, token: string, grantWrites: D1PreparedStatement[]) {
  const budget: Budget = newBudget()
  const client = createClient(env, provider, token, budget)
  let report: Awaited<ReturnType<typeof checkContract>>
  try {
    report = await checkContract(client, CONNECTORS[provider])
  } finally {
    await client.close()
  }
  const readable = Object.keys(CONNECTORS[provider].operations)
  if (!readable.some((name) => report.capabilities[name] === 'ok')) throw new ConnectorError('contract_mismatch')
  const now = Date.now()
  await env.DB.batch([
    ...grantWrites,
    env.DB.prepare(
      "UPDATE connections SET auth_state = 'connected', epoch = epoch + 1 WHERE id = ?",
    ).bind(provider),
    env.DB.prepare(
      `UPDATE sync_scopes SET next_attempt_at = ?1, failures = 0, error_code = NULL,
         lease_token = NULL, lease_expires_at = 0 WHERE connection_id = ?2`,
    ).bind(now, provider),
    ...fixedScopeStatements(env.DB, provider, now),
    ...contractStatements(env.DB, provider, report, now),
    bumpRevision(env.DB),
  ])
}

/** Local access ends first. Telling the source is best effort. */
export async function disconnect(env: Env, provider: Provider): Promise<{ revokedAtSource: boolean }> {
  let grant: Awaited<ReturnType<typeof loadGrant>> = null
  try {
    grant = await loadGrant(env, provider)
  } catch {
    // An unreadable grant must not stop the owner from disconnecting.
    console.warn(JSON.stringify({ event: 'grant_unreadable', connection: provider }))
  }
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE connections SET auth_state = 'disconnected', epoch = epoch + 1 WHERE id = ?",
    ).bind(provider),
    env.DB.prepare('DELETE FROM grants WHERE connection_id = ?').bind(provider),
    env.DB.prepare('DELETE FROM oauth_sessions WHERE connection_id = ?').bind(provider),
    env.DB.prepare(
      'UPDATE sync_scopes SET lease_token = NULL, lease_expires_at = 0 WHERE connection_id = ?',
    ).bind(provider),
    bumpRevision(env.DB),
  ])
  return { revokedAtSource: grant ? await revokeGrant(grant) : false }
}

/** Only for a source that is no longer connected. Projects and settings stay. */
export async function purge(env: Env, provider: Provider): Promise<number> {
  const row = await env.DB.prepare('SELECT auth_state FROM connections WHERE id = ?')
    .bind(provider)
    .first<{ auth_state: string }>()
  if (row?.auth_state === 'connected') {
    throw new ApiError(409, 'still_connected', 'Disconnect this source before deleting its data.')
  }
  const tables = [
    'events',
    'outcomes',
    'pins',
    'plan_entries',
    'plan_days',
    'items',
    'project_links',
    'sync_scopes',
    'grants',
    'oauth_sessions',
  ]
  await guardedBatch(env.DB, [
    // Aborts the whole deletion if a connect finished in the meantime.
    env.DB.prepare(
      `INSERT INTO lease_guard (id, ok) VALUES (1,
         (SELECT 1 FROM connections WHERE id = ? AND auth_state <> 'connected'))
       ON CONFLICT (id) DO UPDATE SET ok = excluded.ok`,
    ).bind(provider),
    env.DB.prepare('UPDATE connections SET epoch = epoch + 1 WHERE id = ?').bind(provider),
    env.DB.prepare(
      'DELETE FROM sync_runs WHERE scope_id IN (SELECT id FROM sync_scopes WHERE connection_id = ?)',
    ).bind(provider),
    ...tables.map((table) =>
      env.DB.prepare(`DELETE FROM ${table} WHERE connection_id = ?`).bind(provider),
    ),
    bumpRevision(env.DB),
  ])
  const remaining = await env.DB.prepare(
    `SELECT ${tables
      .map((table) => `(SELECT COUNT(*) FROM ${table} WHERE connection_id = ?1)`)
      .join(' + ')} AS remaining`,
  )
    .bind(provider)
    .first<{ remaining: number }>()
  return remaining?.remaining ?? 0
}

/**
 * Makes scopes due now. Scopes checked in the last 30 seconds, and scopes the
 * source has throttled, keep their schedule, so repeated presses are free.
 */
export async function requestRefresh(env: Env, provider: Provider): Promise<number> {
  const now = Date.now()
  await env.DB.prepare(
    `UPDATE sync_scopes SET next_attempt_at = ?1
     WHERE connection_id = ?2 AND scope <> 'contract' AND next_attempt_at > ?1
       AND COALESCE(last_attempt_at, 0) <= ?3
       AND NOT (error_code IS NOT NULL AND error_code = 'rate_limited')`,
  )
    .bind(now, provider, now - MANUAL_REFRESH_MS)
    .run()
  const throttled = await env.DB.prepare(
    `SELECT MAX(next_attempt_at) AS at FROM sync_scopes
     WHERE connection_id = ? AND error_code = 'rate_limited'`,
  )
    .bind(provider)
    .first<{ at: number | null }>()
  return Math.max(now + MANUAL_REFRESH_MS, throttled?.at ?? 0)
}
