import type { ScopeDefinition, ScopeResult } from '../../connectors/contract'
import { CONNECTORS } from '../../connectors'
import { ConnectorError } from '../../connectors/errors'
import { type ItemRow, type ProjectLinkRow, type ScopeRow, bumpRevision } from '../../db/rows'
import { linkKey, resolveProject } from '../../domain/project'
import { attentionRank, isInFlightState, reconcileReasons } from '../../domain/status'
import type { Observation, Provider, Reason } from '../../domain/types'
import { sha256 } from '../crypto'
import { autoLinkStatements } from './projects'
import { scopeId } from './scopes'

const PARTIAL_TOUCH_MS = 6 * 3_600_000
/** Allows for clock differences and one missed read. */
const NEWS_MARGIN_MS = 15 * 60_000

export type CommitInput = {
  db: D1Database
  provider: Provider
  epoch: number
  scope: ScopeRow
  definition: ScopeDefinition
  result: ScopeResult
  observedAt: number
  titlesAllowed: boolean
}
export type CommitSummary = { changed: number }

type LinkRow = Pick<
  ProjectLinkRow,
  'identity_type' | 'native_id' | 'project_id' | 'explicit' | 'revision' | 'slug' | 'label'
>
type NextItem = Omit<ItemRow, 'retired_at'>

/** Two independent 32-bit mixes: change detection only, never security. */
function digestOf(value: unknown): string {
  const text = JSON.stringify(value)
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

const itemKey = (kind: string, nativeKey: string) => `${kind}\u0000${nativeKey}`
const parseReasons = (json: string) => JSON.parse(json) as Reason[]

/** Aborts the batch unless this pass still holds the lease on a live connection. */
export function leaseGuard(db: D1Database, scope: ScopeRow, epoch: number, now: number) {
  return db
    .prepare(
      `INSERT INTO lease_guard (id, ok) VALUES (1, (
         SELECT 1 FROM sync_scopes s JOIN connections c ON c.id = s.connection_id
         WHERE s.id = ?1 AND s.lease_token = ?2 AND s.generation = ?3 AND s.lease_expires_at > ?4
           AND c.epoch = ?5 AND c.auth_state = 'connected'))
       ON CONFLICT (id) DO UPDATE SET ok = excluded.ok`,
    )
    .bind(scope.id, scope.lease_token, scope.generation, now, epoch)
}

export async function guardedBatch(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  try {
    await db.batch(statements)
  } catch (error) {
    if (error instanceof Error && error.message.includes('lease_guard.ok')) {
      throw new ConnectorError('lease_lost')
    }
    throw error
  }
}

function nextItem(
  observation: Observation,
  previous: ItemRow | undefined,
  id: string,
  containerKey: string | null,
  projectId: string | null,
  input: CommitInput,
): NextItem {
  const { observedAt, provider, titlesAllowed } = input
  const reasons = reconcileReasons(previous ? parseReasons(previous.reasons) : [], observation)
  const rank = attentionRank(reasons)
  const keep = <T>(next: T | undefined, stored: T | undefined | null): T | null =>
    next === undefined ? (stored ?? null) : next
  const row = {
    id,
    connection_id: provider,
    kind: observation.kind,
    native_key: observation.nativeKey,
    parent_key: keep(observation.parentKey, previous?.parent_key),
    container_key: containerKey,
    project_id: projectId,
    title: titlesAllowed ? (keep(observation.title, previous?.title)?.slice(0, 300) ?? null) : null,
    native_state: observation.nativeState,
    state: observation.state,
    delivery: observation.delivery,
    reasons: JSON.stringify(reasons),
    attention_rank: rank,
    attention_since:
      rank === null
        ? null
        : (previous?.attention_since ?? observation.sourceUpdatedAt ?? observedAt),
    evidence: JSON.stringify(observation.evidence),
    url: observation.url,
    due_date: keep(observation.dueDate, previous?.due_date),
    source_updated_at: keep(observation.sourceUpdatedAt, previous?.source_updated_at),
    completed_at: keep(observation.completedAt, previous?.completed_at),
  }
  return { ...row, observed_at: observedAt, digest: digestOf(row), revision: (previous?.revision ?? 0) + 1 }
}

const transitionOf = (row: Pick<ItemRow, 'state' | 'delivery' | 'reasons'>) =>
  JSON.stringify({ state: row.state, delivery: row.delivery, reasons: parseReasons(row.reasons) })

const ITEM_COLUMNS = [
  'id', 'connection_id', 'kind', 'native_key', 'parent_key', 'container_key', 'project_id', 'title',
  'native_state', 'state', 'delivery', 'reasons', 'attention_rank', 'attention_since', 'evidence',
  'url', 'due_date', 'source_updated_at', 'completed_at', 'observed_at', 'digest', 'revision',
] as const satisfies readonly (keyof NextItem)[]
const FIXED_COLUMNS = new Set<string>(['id', 'connection_id', 'kind', 'native_key'])

const UPSERT_ITEMS = `
  INSERT INTO items (${ITEM_COLUMNS.join(', ')})
  SELECT ${ITEM_COLUMNS.map((column) => `json_extract(value, '$.${column}')`).join(', ')}
  FROM json_each(?1) WHERE true
  ON CONFLICT (connection_id, kind, native_key) DO UPDATE SET retired_at = NULL,
    ${ITEM_COLUMNS.filter((column) => !FIXED_COLUMNS.has(column))
      .map((column) => `${column} = excluded.${column}`)
      .join(', ')}
  WHERE excluded.observed_at >= items.observed_at`

/** Writes items, memberships, transitions and the cursor in one guarded transaction. */
export async function commitScope(input: CommitInput): Promise<CommitSummary> {
  const { db, provider, scope, definition, result, observedAt } = input
  const complete = result.extent === 'complete'
  const baseline = scope.last_success_at === null

  const [existingResult, memberResult, linkResult] = await db.batch([
    db
      .prepare(
        `SELECT * FROM items WHERE connection_id = ?1
           AND native_key IN (SELECT value FROM json_each(?2))`,
      )
      .bind(provider, JSON.stringify([...new Set(result.observations.map((row) => row.nativeKey))])),
    db.prepare('SELECT item_id FROM memberships WHERE scope_id = ?').bind(scope.id),
    db
      .prepare(
        `SELECT identity_type, native_id, project_id, explicit, revision, slug, label
         FROM project_links WHERE connection_id = ?`,
      )
      .bind(provider),
  ])
  const existing = new Map(
    ((existingResult?.results ?? []) as ItemRow[]).map((row) => [itemKey(row.kind, row.native_key), row]),
  )
  const members = new Set(((memberResult?.results ?? []) as { item_id: string }[]).map((row) => row.item_id))
  const linkRows = (linkResult?.results ?? []) as LinkRow[]
  const links = new Map(linkRows.map((row) => [linkKey(row.identity_type, row.native_id), row]))
  const bySlug = new Map(linkRows.flatMap((row) => (row.slug ? [[row.slug, row.native_id]] : [])))

  const writes: NextItem[] = []
  const transitions: Record<string, unknown>[] = []
  const outcomes: Record<string, unknown>[] = []
  const seen = new Set<string>()

  for (const observation of result.observations) {
    const previous = existing.get(itemKey(observation.kind, observation.nativeKey))
    // History that was already closed before Qamra first looked is not news.
    if (!previous && observation.state === 'resolved') continue
    const id =
      previous?.id ??
      `i_${(await sha256(`${provider}|${observation.kind}|${observation.nativeKey}`)).slice(0, 22)}`
    seen.add(id)
    // Null means the source says there is none. Only undefined keeps what is stored.
    const reported =
      observation.containerKey ??
      (observation.containerSlug ? bySlug.get(observation.containerSlug) : undefined)
    const containerKey =
      reported ?? (observation.containerKey === null ? null : (previous?.container_key ?? null))
    const projectId = resolveProject(links, {
      kind: observation.kind,
      nativeKey: observation.nativeKey,
      parentKey:
        observation.parentKey === undefined ? (previous?.parent_key ?? null) : observation.parentKey,
      containerKey,
    })
    const next = nextItem(observation, previous, id, containerKey, projectId, input)
    const changed = previous?.digest !== next.digest

    // A complete scope proves freshness for unchanged members without a write.
    // Cleanup relies on touches to see what a history scope still lists.
    const touch =
      (!complete || !definition.authoritative) &&
      previous !== undefined &&
      (next.attention_rank !== null ||
        isInFlightState(next.state) ||
        observedAt - previous.observed_at > PARTIAL_TOUCH_MS)
    if (changed || touch || previous?.retired_at != null) {
      writes.push(changed || !previous ? next : { ...next, revision: previous.revision })
    }

    const after = transitionOf(next)
    const before = previous ? transitionOf(previous) : null
    // Something first listed now but last changed before the previous read is old, not news.
    const isNews =
      !baseline && (observation.sourceUpdatedAt ?? observedAt) > (scope.last_success_at ?? 0) - NEWS_MARGIN_MS
    if (before === null ? isNews : before !== after) {
      transitions.push({
        key: `${id}:${previous?.revision ?? 0}:${digestOf(after)}`,
        item_id: id,
        project_id: projectId,
        before,
        after,
        occurred_at: observation.sourceUpdatedAt ?? null,
      })
    }
    if (observation.outcome) {
      const { executionKey, state, delivery, completedAt } = observation.outcome
      outcomes.push({
        id: `${id}.${digestOf(executionKey)}`,
        item_id: id,
        execution_key: executionKey,
        project_id: projectId,
        state,
        delivery,
        completed_at: completedAt,
        // For work that ended before Qamra saw it, the last change is the closest known time.
        sort_at: completedAt ?? (previous || isNews ? null : observation.sourceUpdatedAt) ?? observedAt,
      })
    }
  }

  const joined = [...seen].filter((id) => !members.has(id))
  const left = complete && definition.authoritative ? [...members].filter((id) => !seen.has(id)) : []

  const statements: D1PreparedStatement[] = [leaseGuard(db, scope, input.epoch, Date.now())]
  if (writes.length > 0) statements.push(db.prepare(UPSERT_ITEMS).bind(JSON.stringify(writes)))
  if (joined.length > 0) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO memberships (scope_id, item_id, generation)
           SELECT ?1, value, ?2 FROM json_each(?3)`,
        )
        .bind(scope.id, scope.generation, JSON.stringify(joined)),
    )
  }
  if (transitions.length > 0) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO events
             (transition_key, connection_id, item_id, project_id, before, after, occurred_at, observed_at)
           SELECT json_extract(value, '$.key'), ?1, json_extract(value, '$.item_id'),
             json_extract(value, '$.project_id'), json_extract(value, '$.before'),
             json_extract(value, '$.after'), json_extract(value, '$.occurred_at'), ?2
           FROM json_each(?3)
           -- Only if this read won: a newer one may have been stored since.
           WHERE EXISTS (SELECT 1 FROM items i
             WHERE i.id = json_extract(value, '$.item_id') AND i.observed_at = ?2)`,
        )
        .bind(provider, observedAt, JSON.stringify(transitions)),
    )
  }
  if (outcomes.length > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO outcomes
             (id, connection_id, item_id, execution_key, project_id, state, delivery, completed_at, observed_at, sort_at)
           SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.item_id'),
             json_extract(value, '$.execution_key'), json_extract(value, '$.project_id'),
             json_extract(value, '$.state'), json_extract(value, '$.delivery'),
             json_extract(value, '$.completed_at'), ?2, json_extract(value, '$.sort_at')
           FROM json_each(?3) WHERE true
           ON CONFLICT (item_id, execution_key) DO UPDATE SET
             state = excluded.state, delivery = excluded.delivery,
             completed_at = excluded.completed_at, observed_at = excluded.observed_at
           WHERE excluded.observed_at >= outcomes.observed_at
             AND (outcomes.state IS NOT excluded.state OR outcomes.delivery IS NOT excluded.delivery
               OR outcomes.completed_at IS NOT excluded.completed_at)`,
        )
        .bind(provider, observedAt, JSON.stringify(outcomes)),
    )
  }
  if (left.length > 0) statements.push(...leaveStatements(input, left))
  if (result.retiredKeys?.length) {
    statements.push(
      db
        .prepare(
          `UPDATE items SET retired_at = ?1 WHERE connection_id = ?2 AND retired_at IS NULL
             AND native_key IN (SELECT value FROM json_each(?3))`,
        )
        .bind(observedAt, provider, JSON.stringify(result.retiredKeys)),
    )
  }
  if (result.plan) statements.push(...(await planStatements(input, result.plan)))
  if (result.identities) {
    statements.push(...identityStatements(input, result.identities, links))
    // Project names are source titles, so they need the same permission.
    if (input.titlesAllowed) {
      statements.push(
        ...(await autoLinkStatements(db, provider, result.identities, ({ type, nativeId }) =>
          links.get(linkKey(type, nativeId)),
        )),
      )
    }
  }
  if (result.targets) statements.push(...targetStatements(input, result.targets, complete))

  statements.push(
    db
      .prepare(
        `UPDATE sync_scopes SET lease_token = NULL, lease_expires_at = 0, failures = 0, error_code = NULL,
           last_success_at = ?1, last_complete_at = CASE WHEN ?2 = 'complete' THEN ?1 ELSE last_complete_at END,
           extent = ?2, cursor = COALESCE(?3, cursor), next_attempt_at = ?4 WHERE id = ?5`,
      )
      .bind(observedAt, result.extent, result.cursor ?? null, observedAt + definition.intervalMs, scope.id),
    bumpRevision(db),
  )
  await guardedBatch(db, statements)
  return { changed: writes.length + left.length }
}

/** Ends membership, retires items no authoritative scope still lists, and re-checks sibling scopes. */
function leaveStatements(input: CommitInput, left: string[]): D1PreparedStatement[] {
  const { db, provider, scope, definition, observedAt } = input
  const ids = JSON.stringify(left)
  const authoritative = JSON.stringify(
    CONNECTORS[provider].scopes.filter((entry) => entry.authoritative).map((entry) => entry.name),
  )
  return [
    db
      .prepare(
        'DELETE FROM memberships WHERE scope_id = ?1 AND item_id IN (SELECT value FROM json_each(?2))',
      )
      .bind(scope.id, ids),
    db
      .prepare(
        `UPDATE items SET retired_at = ?1
         WHERE id IN (SELECT value FROM json_each(?2)) AND retired_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM memberships m JOIN sync_scopes s ON s.id = m.scope_id
             WHERE m.item_id = items.id AND s.scope IN (SELECT value FROM json_each(?3)))`,
      )
      .bind(observedAt, ids, authoritative),
    db
      .prepare(
        `UPDATE sync_scopes SET next_attempt_at = ?1
         WHERE connection_id = ?2 AND failures = 0 AND next_attempt_at > ?1
           AND scope IN (SELECT value FROM json_each(?3))`,
      )
      .bind(observedAt, provider, JSON.stringify(definition.followUp ?? [])),
  ]
}

async function planStatements(
  { db, provider, observedAt }: CommitInput,
  plan: NonNullable<ScopeResult['plan']>,
): Promise<D1PreparedStatement[]> {
  // Tracked time grows every minute a timer runs; the clock is derived instead.
  const digest = digestOf([plan.entries, plan.suggestions, plan.timer, plan.timer ? null : plan.trackedSeconds])
  const stored = await db
    .prepare('SELECT digest FROM plan_days WHERE connection_id = ? AND date = ?')
    .bind(provider, plan.date)
    .first<{ digest: string }>()
  if (stored?.digest === digest) return []
  const entries = [
    ...plan.entries.map((entry) => ({ ...entry, selected: 1 })),
    ...plan.suggestions.map((taskKey, position) => ({ taskKey, position, block: 'planned', selected: 0 })),
  ]
  return [
    db.prepare('DELETE FROM plan_entries WHERE connection_id = ? AND date = ?').bind(provider, plan.date),
    db
      .prepare(
        `INSERT INTO plan_entries (connection_id, date, task_key, selected, position, block)
         SELECT ?1, ?2, json_extract(value, '$.taskKey'), json_extract(value, '$.selected'),
           json_extract(value, '$.position'), json_extract(value, '$.block') FROM json_each(?3)`,
      )
      .bind(provider, plan.date, JSON.stringify(entries)),
    db
      .prepare(
        `INSERT INTO plan_days
           (connection_id, date, timer_known, timer_task_key, timer_started_at, tracked_seconds, digest, observed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (connection_id, date) DO UPDATE SET timer_known = excluded.timer_known,
           timer_task_key = excluded.timer_task_key, timer_started_at = excluded.timer_started_at,
           tracked_seconds = excluded.tracked_seconds, digest = excluded.digest, observed_at = excluded.observed_at`,
      )
      .bind(
        provider,
        plan.date,
        plan.timer === undefined ? 0 : 1,
        plan.timer?.taskKey ?? null,
        plan.timer?.startedAt ?? null,
        plan.trackedSeconds,
        digest,
        observedAt,
      ),
  ]
}

function identityStatements(
  { db, provider, titlesAllowed }: CommitInput,
  identities: NonNullable<ScopeResult['identities']>,
  links: ReadonlyMap<string, LinkRow>,
): D1PreparedStatement[] {
  const changed = identities.flatMap((identity) => {
    const label = titlesAllowed ? identity.label : null
    const stored = links.get(linkKey(identity.type, identity.nativeId))
    if (stored && stored.label === label && stored.slug === identity.slug) return []
    return [{ id: `l_${crypto.randomUUID()}`, ...identity, label }]
  })
  if (changed.length === 0) return []
  return [
    db
      .prepare(
        `INSERT INTO project_links (id, connection_id, identity_type, native_id, label, slug)
         SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.type'),
           json_extract(value, '$.nativeId'), json_extract(value, '$.label'), json_extract(value, '$.slug')
         FROM json_each(?2) WHERE true
         ON CONFLICT (connection_id, identity_type, native_id)
         DO UPDATE SET label = excluded.label, slug = excluded.slug`,
      )
      .bind(provider, JSON.stringify(changed)),
  ]
}

function targetStatements(
  { db, provider, observedAt }: CommitInput,
  targets: string[],
  complete: boolean,
): D1PreparedStatement[] {
  const names = CONNECTORS[provider].scopes.filter((scope) => scope.perTarget).map((scope) => scope.name)
  const rows = names.flatMap((name) =>
    targets.map((target) => ({ id: scopeId(provider, name, target), name, target })),
  )
  const statements = [
    db
      .prepare(
        `INSERT OR IGNORE INTO sync_scopes (id, connection_id, scope, target, next_attempt_at)
         SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.name'),
           json_extract(value, '$.target'), ?2 FROM json_each(?3)`,
      )
      .bind(provider, observedAt, JSON.stringify(rows)),
  ]
  if (!complete) return statements
  const live = JSON.stringify(rows.map((row) => row.id))
  return [
    ...statements,
    db
      .prepare(
        `UPDATE items SET retired_at = ?1 WHERE retired_at IS NULL AND id IN (
           SELECT m.item_id FROM memberships m JOIN sync_scopes s ON s.id = m.scope_id
           WHERE s.connection_id = ?2 AND s.target <> '' AND s.id NOT IN (SELECT value FROM json_each(?3)))`,
      )
      .bind(observedAt, provider, live),
    db
      .prepare(
        `DELETE FROM sync_scopes WHERE connection_id = ?1 AND target <> ''
           AND id NOT IN (SELECT value FROM json_each(?2))`,
      )
      .bind(provider, live),
  ]
}

/** Access to one collection ended: hide and strip what only it could show, at once. */
export async function dropScopeAccess(db: D1Database, scope: ScopeRow, now: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE items SET retired_at = ?1, title = NULL, url = NULL, evidence = '{}', digest = ''
         WHERE id IN (SELECT item_id FROM memberships WHERE scope_id = ?2)
           AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.item_id = items.id AND m.scope_id <> ?2)`,
      )
      .bind(now, scope.id),
    db.prepare('DELETE FROM memberships WHERE scope_id = ?').bind(scope.id),
    ...(scope.scope === 'projects' || scope.scope === 'bots'
      ? [
          db
            .prepare(
              `UPDATE project_links SET label = NULL, slug = NULL
               WHERE connection_id = ?1 AND identity_type IN ('ega_project', 't3_project', 'hermes_bot')`,
            )
            .bind(scope.connection_id),
        ]
      : []),
    ...(scope.scope === 'today'
      ? [
          db.prepare('DELETE FROM plan_entries WHERE connection_id = ?').bind(scope.connection_id),
          db.prepare('DELETE FROM plan_days WHERE connection_id = ?').bind(scope.connection_id),
        ]
      : []),
    bumpRevision(db),
  ])
}
