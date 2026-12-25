import {
  type Grant,
  type IssuedGrant,
  grantSchema,
  refreshGrant,
} from '../connectors/oauth'
import { ConnectorError } from '../connectors/errors'
import type { GrantRow } from '../db/rows'
import type { Provider } from '../domain/types'
import { open, seal } from './crypto'
import type { Env } from './env'

/** The only module that reads or writes `grants`. */

const REFRESH_MARGIN_MS = 90_000
const REFRESH_LEASE_MS = 20_000
const context = (provider: Provider) => `grant:${provider}`

function keysOf(env: Env): string {
  if (!env.GRANT_KEYS) throw new ConnectorError('not_configured')
  return env.GRANT_KEYS
}

const loadRow = (env: Env, provider: Provider) =>
  env.DB.prepare('SELECT * FROM grants WHERE connection_id = ?').bind(provider).first<GrantRow>()

async function decrypt(env: Env, row: GrantRow): Promise<Grant> {
  return grantSchema.parse(await open(keysOf(env), context(row.connection_id), row))
}

export async function sealGrant(env: Env, provider: Provider, issued: IssuedGrant) {
  return { ...(await seal(keysOf(env), context(provider), issued.grant)), expires_at: issued.expiresAt }
}

export async function loadGrant(env: Env, provider: Provider): Promise<Grant | null> {
  const row = await loadRow(env, provider)
  return row ? decrypt(env, row) : null
}

/**
 * Returns a usable access token. One caller at a time may renew: the lease is
 * claimed with a conditional update and the result is stored only if the grant
 * revision has not moved. `rejected` is a token the source just refused.
 */
export async function accessToken(env: Env, provider: Provider, rejected?: string): Promise<string> {
  if (provider === 'hermes') {
    if (!env.HERMES_GATEWAY_TOKEN) throw new ConnectorError('not_configured')
    if (rejected) throw new ConnectorError('unauthorized')
    return env.HERMES_GATEWAY_TOKEN
  }
  const row = await loadRow(env, provider)
  if (!row) throw new ConnectorError('unauthorized')
  const grant = await decrypt(env, row)
  const now = Date.now()
  const expired = row.expires_at !== null && row.expires_at <= now
  const expiring = row.expires_at !== null && row.expires_at - REFRESH_MARGIN_MS <= now
  const refused = rejected === grant.accessToken
  if (!refused && !expiring) return grant.accessToken
  if (!grant.refreshToken) {
    if (refused || expired) throw new ConnectorError('unauthorized')
    return grant.accessToken
  }

  const leaseUntil = now + REFRESH_LEASE_MS
  const lease = await env.DB.prepare(
    `UPDATE grants SET refresh_lease_until = ?1
     WHERE connection_id = ?2 AND revision = ?3 AND refresh_lease_until < ?4`,
  )
    .bind(leaseUntil, provider, row.revision, now)
    .run()
  if (lease.meta.changes === 0) {
    if (!refused && !expired) return grant.accessToken
    throw new ConnectorError('grant_busy')
  }

  let issued: IssuedGrant
  try {
    issued = await refreshGrant(grant)
  } catch (error) {
    // Let the next pass retry at once, unless another caller holds the lease now.
    await env.DB.prepare(
      'UPDATE grants SET refresh_lease_until = 0 WHERE connection_id = ? AND refresh_lease_until = ?',
    )
      .bind(provider, leaseUntil)
      .run()
    throw error
  }
  return (await sealAndStore(env, provider, row.revision, issued)).accessToken
}

async function sealAndStore(env: Env, provider: Provider, revision: number, issued: IssuedGrant) {
  const sealed = await sealGrant(env, provider, issued)
  const stored = await env.DB.prepare(
    `UPDATE grants SET ciphertext = ?1, nonce = ?2, key_version = ?3, expires_at = ?4,
       revision = revision + 1, refresh_lease_until = 0
     WHERE connection_id = ?5 AND revision = ?6`,
  )
    .bind(sealed.ciphertext, sealed.nonce, sealed.key_version, sealed.expires_at, provider, revision)
    .run()
  // Disconnected or reconnected meanwhile: this token must not be used.
  if (stored.meta.changes === 0) throw new ConnectorError('lease_lost')
  return issued.grant
}
