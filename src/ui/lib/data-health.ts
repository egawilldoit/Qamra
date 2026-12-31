import type { ConnectionDto, CoverageDto } from '../../shared/api'

export type EmptyKind =
  | 'first-connection' | 'first-sync' | 'empty' | 'filtered'
  | 'partial' | 'expired' | 'unavailable' | 'all-clear'

/** A successful empty read remains empty when other scopes are partial. */
export function resolveEmpty(
  coverage: readonly CoverageDto[],
  connections?: readonly ConnectionDto[],
  filtered = false,
): EmptyKind {
  const conns = connections ?? []
  if (connections && conns.length === 0) return 'first-connection'
  if (conns.some(c => c.state === 'expired' || c.state === 'revoked') ||
      coverage.some(c => c.errorCode === 'unauthorized' || c.errorCode === 'forbidden')) return 'expired'
  if (!coverage.length) {
    if (connections) return conns.some(c => c.state === 'connected') ? 'first-sync' : 'first-connection'
    return filtered ? 'filtered' : 'empty'
  }
  if (coverage.every(c => c.freshness === 'never' && c.lastSuccessAt === null)) return 'first-sync'
  const fresh = coverage.some(c => c.freshness === 'fresh')
  if (!fresh && coverage.every(c => c.errorCode !== null)) return 'unavailable'
  if (filtered) return 'filtered'
  return coverage.every(c => c.freshness === 'fresh' && c.extent === 'complete' && c.errorCode === null)
    ? 'all-clear' : 'empty'
}

export function scopeIssue(scope: CoverageDto): string | null {
  const problems: string[] = []
  if (scope.errorCode !== null) problems.push('sync failed')
  if (scope.freshness === 'stale') problems.push('last data is stale')
  if (scope.freshness === 'never') problems.push('not synced yet')
  if (scope.extent === 'partial') problems.push('partial coverage')
  return problems.length ? problems.join(' · ') : null
}

export function healthSources(connections: readonly ConnectionDto[], coverage: readonly CoverageDto[]) {
  const scopes = new Map<string,CoverageDto>()
  for (const scope of [...coverage,...connections.flatMap(connection => connection.coverage)]) {
    const key=scope.connectionId + ':' + scope.scopeId
    const previous=scopes.get(key)
    const time=scope.observedAt??0
    const previousTime=previous?.observedAt??0
    if (!previous || time>previousTime || (time===previousTime && scopeIssue(scope)!==null && scopeIssue(previous)===null)) scopes.set(key,scope)
  }
  return connections.map(connection => ({
    connection,
    scopes: [...scopes.values()].filter(scope => scope.connectionId === connection.id)
      .map(scope=>({label:scope.label,issue:scopeIssue(scope)})),
    connectionIssue: connection.state === 'expired' || connection.state === 'revoked' ? 'Reconnect needed' :
      connection.state !== 'connected' ? 'Not connected' :
      connection.errorCode !== null ? 'Sync failed' : connection.freshness === 'stale' ? 'Data is stale' :
      connection.freshness === 'never' ? 'Waiting for first sync' : null,
  }))
}
