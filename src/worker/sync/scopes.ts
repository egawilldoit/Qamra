import type { Provider } from '../../domain/types'
import { CONNECTORS } from '../../connectors'

/** Pseudo-scope that re-validates the tool contract every day. */
export const CONTRACT_SCOPE = 'contract'
export const CONTRACT_INTERVAL_MS = 24 * 3_600_000

export const scopeId = (provider: Provider, scope: string, target = '') =>
  target ? `${provider}:${scope}:${target}` : `${provider}:${scope}`

export function fixedScopeStatements(db: D1Database, provider: Provider, now: number) {
  const names = CONNECTORS[provider].scopes.filter((scope) => !scope.perTarget).map((scope) => scope.name)
  return [
    db
      .prepare(
        `INSERT INTO sync_scopes (id, connection_id, scope, target, next_attempt_at)
         SELECT ?1 || ':' || value, ?1, value, '', ?2 FROM json_each(?3) WHERE true
         ON CONFLICT (connection_id, scope, target) DO UPDATE SET next_attempt_at = excluded.next_attempt_at`,
      )
      .bind(provider, now, JSON.stringify(names)),
    db
      .prepare(
        `INSERT INTO sync_scopes (id, connection_id, scope, target, next_attempt_at)
         VALUES (?1, ?2, ?3, '', ?4)
         ON CONFLICT (connection_id, scope, target) DO UPDATE SET next_attempt_at = excluded.next_attempt_at`,
      )
      .bind(scopeId(provider, CONTRACT_SCOPE), provider, CONTRACT_SCOPE, now + CONTRACT_INTERVAL_MS),
  ]
}
