import { CONNECTORS, findScope } from '../connectors'
import { allOperations } from '../connectors/contract'
import {
  type ConnectionRow,
  type ItemRow,
  type PlanDayRow,
  type ScopeRow,
  type SettingsRow,
  all,
} from '../db/rows'
import { aliasFor } from '../domain/project'
import { isInFlightState, isOpenTaskState, reasonRank } from '../domain/status'
import { addDays, localDate, startOfLocalDay } from '../domain/time'
import type {
  Evidence,
  Freshness,
  ItemKind,
  Provider,
  Reason,
} from '../domain/types'
import type { CountDto, CoverageDto, EventDto, FamilyDto, ItemDto, OutcomeDto, PlanRowDto, TimerDto } from '../shared/api'
import { invalid } from './errors'
import { CONTRACT_SCOPE } from './sync/scopes'

/** Everything a request needs to interpret rows. Loaded once per request. */
export type View = {
  db: D1Database
  now: number
  settings: SettingsRow
  /** Today in the planning zone, which decides date-only deadlines. */
  planningToday: string
  connections: ConnectionRow[]
  scopes: ScopeRow[]
}

export async function loadView(db: D1Database): Promise<View> {
  const [settings, connections, scopes] = await db.batch([
    db.prepare('SELECT * FROM settings WHERE id = 1'),
    db.prepare("SELECT * FROM connections ORDER BY CASE id WHEN 'ega' THEN 1 WHEN 't3' THEN 2 ELSE 3 END"),
    db.prepare('SELECT * FROM sync_scopes ORDER BY id'),
  ])
  const row = (settings?.results as SettingsRow[] | undefined)?.[0]
  if (!row) throw new Error('settings_missing')
  const now = Date.now()
  const planningToday = localDate(now, row.planning_zone)
  return {
    db,
    now,
    settings: row,
    planningToday,
    connections: (connections?.results ?? []) as ConnectionRow[],
    scopes: (scopes?.results ?? []) as ScopeRow[],
  }
}

// ---------------------------------------------------------------- freshness

function freshnessOf(at: number | null, staleMs: number, now: number): Freshness {
  if (at === null) return 'never'
  return now - at <= staleMs ? 'fresh' : 'stale'
}

/** Stays the same when bots come and go, and does not show part of the name. */
function botAlias(target: string): string {
  let hash = 0x811c9dc5
  for (const character of target) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193)
  return `bot ${(hash >>> 0).toString(36).slice(-4).toUpperCase()}`
}

export function coverageOf(view: View, filter: { source?: Provider; scopes?: string[] } = {}): CoverageDto[] {
  const state = new Map(view.connections.map((row) => [row.id, row.auth_state]))
  return view.scopes.flatMap((scope) => {
    const definition = findScope(scope.connection_id, scope.scope)
    if (
      !definition ||
      scope.scope === CONTRACT_SCOPE ||
      state.get(scope.connection_id) !== 'connected' ||
      (scope.connection_id === 'ega' && view.settings.ega_sync_enabled === 0) ||
      (filter.source && scope.connection_id !== filter.source) ||
      (filter.scopes && !filter.scopes.includes(`${scope.connection_id}:${scope.scope}`))
    ) {
      return []
    }
    const target =
      scope.target && view.settings.title_policy === 'alias'
        ? botAlias(scope.target)
        : scope.target
    return [
      {
        connectionId: scope.connection_id,
        scopeId: scope.id,
        label: definition.label(target),
        freshness: freshnessOf(scope.last_success_at, definition.staleMs, view.now),
        extent: scope.extent,
        lastSuccessAt: scope.last_success_at,
        observedAt: view.now,
        errorCode: scope.error_code,
      },
    ]
  })
}

/** Scopes that decide each headline number. */
export const ATTENTION_SCOPES = [
  'ega:tasks',
  'ega:today',
  't3:active',
  't3:failed',
  'hermes:bot',
  'hermes:incidents',
]
export const RUNNING_SCOPES = ['t3:active', 'hermes:bot']

/**
 * A count is exact only if every contributing scope is fresh, complete and error
 * free. A source the owner never connected is not missing. One that lost its
 * access is, so the count is then a lower bound.
 */
export function isExact(view: View, scopeNames: string[]): boolean {
  const state = new Map<string, string>(view.connections.map((row) => [row.id, row.auth_state]))
  const wanted = scopeNames.filter((name) => {
    const provider = name.split(':')[0] ?? ''
    if (provider === 'ega' && view.settings.ega_sync_enabled === 0) return false
    return state.get(provider) !== 'disconnected'
  })
  if (wanted.length === 0) return false
  const coverage = coverageOf(view, { scopes: scopeNames })
  const covered = new Set(coverage.map((row) => row.scopeId.split(':').slice(0, 2).join(':')))
  return (
    wanted.every((name) => covered.has(name)) &&
    coverage.every(
      (row) => row.freshness === 'fresh' && row.extent === 'complete' && row.errorCode === null,
    )
  )
}

// -------------------------------------------------------------------- items

type JoinedItem = ItemRow & {
  project_name: string | null
  parent_id: string | null
  child_count: number
  pinned: number
  complete_at: number | null
  eff_rank: number | null
  eff_since: number | null
  running_since: number | null
}

const OPEN_TASK = "i.kind = 'task' AND i.state IN ('todo','in_progress','review','blocked')"
const OVERDUE = `(${OPEN_TASK} AND i.due_date < ?1)`
const EFFECTIVE_RANK = `COALESCE(i.attention_rank, CASE WHEN ${OVERDUE} THEN 4 END)`
const EFFECTIVE_SINCE = `COALESCE(i.attention_since, CASE WHEN ${OVERDUE} THEN (unixepoch(i.due_date) + 86400) * 1000 END, 0)`

/** A blank digest marks a row whose source has denied access to it. */
export const VISIBLE = "c.auth_state = 'connected' AND i.digest <> '' AND (i.connection_id <> 'ega' OR (SELECT ega_sync_enabled FROM settings WHERE id = 1) = 1)"
/** ?1 is always the planning day. Disconnected sources never pass the join. */
const FROM_ITEMS = `FROM items i JOIN connections c ON c.id = i.connection_id AND ${VISIBLE}`
const SELECT_ITEMS = `SELECT i.*, p.name AS project_name, parent.id AS parent_id,
    (SELECT COUNT(*) FROM items k WHERE k.connection_id = i.connection_id AND k.parent_key = i.native_key
       AND k.retired_at IS NULL) AS child_count,
    EXISTS (SELECT 1 FROM pins WHERE pins.item_id = i.id) AS pinned,
    (SELECT MAX(s.last_complete_at) FROM memberships m JOIN sync_scopes s ON s.id = m.scope_id
       WHERE m.item_id = i.id AND s.extent = 'complete') AS complete_at,
    ${EFFECTIVE_RANK} AS eff_rank, ${EFFECTIVE_SINCE} AS eff_since,
    CASE WHEN i.state = 'running' THEN (SELECT MAX(e.observed_at) FROM events e WHERE e.item_id = i.id
      AND json_extract(e.after, '$.state') = 'running'
      AND json_extract(e.before, '$.state') IS NOT 'running') END AS running_since
  ${FROM_ITEMS}
  LEFT JOIN projects p ON p.id = i.project_id
  LEFT JOIN items parent ON parent.connection_id = i.connection_id AND parent.native_key = i.parent_key
    AND parent.kind = CASE i.kind WHEN 'incident' THEN 'job' ELSE i.kind END AND parent.retired_at IS NULL`

/** An incident under a job that already needs attention is the same problem. */
const NEEDS_OWNER = `i.retired_at IS NULL AND ${EFFECTIVE_RANK} IS NOT NULL
  AND NOT (i.kind = 'incident' AND EXISTS (SELECT 1 FROM items j WHERE j.connection_id = i.connection_id
    AND j.kind = 'job' AND j.native_key = i.parent_key AND j.attention_rank IS NOT NULL AND j.retired_at IS NULL))`
const IN_FLIGHT = `i.retired_at IS NULL AND i.kind IN ('thread', 'job')
  AND (i.state IN ('running', 'queued', 'waiting')
    OR (i.state = 'completed' AND json_extract(i.evidence, '$.pendingWork') > 0))`

const STALE_MS: Record<ItemKind, number> = {
  task: 900_000,
  thread: 900_000,
  job: 360_000,
  bot: 360_000,
  incident: 360_000,
}

export function toItem(view: View, row: JoinedItem): ItemDto {
  const evidence = JSON.parse(row.evidence) as Evidence
  const reasons = JSON.parse(row.reasons) as Reason[]
  if (row.due_date && row.due_date < view.planningToday && isOpenTaskState(row.state)) {
    reasons.push('overdue')
  }
  reasons.sort((a, b) => reasonRank(a) - reasonRank(b))
  const observedAt = Math.max(row.observed_at, row.complete_at ?? 0)
  const staleMs = isInFlightState(row.state) && row.kind === 'thread' ? 180_000 : STALE_MS[row.kind]
  return {
    id: row.id,
    source: row.connection_id,
    kind: row.kind,
    projectId: row.project_id,
    projectName: row.project_name,
    title: row.title ?? aliasFor(row.kind, row.id),
    titleIsAlias: row.title === null,
    state: row.state,
    nativeState: row.native_state,
    delivery: row.delivery,
    reasons,
    evidence,
    dueDate: row.due_date,
    parentId: row.parent_id,
    childCount: row.child_count,
    pinned: row.pinned === 1,
    botName:
      row.connection_id === 'hermes' && row.kind !== 'bot' && view.settings.title_policy === 'titles'
        ? row.container_key
        : null,
    freshness: freshnessOf(observedAt, staleMs, view.now),
    observedAt,
    sourceUpdatedAt: row.source_updated_at,
    completedAt: row.completed_at,
    runningSince: row.running_since,
    attentionSince: reasons.length > 0 ? row.eff_since || null : null,
    openUrl: row.url,
    retired: row.retired_at !== null,
  }
}

export type ItemFilter = {
  view: 'attention' | 'running' | 'pinned' | 'all'
  project?: string
  source?: Provider
  kind?: ItemKind
  state?: string
  cursor?: string
  limit: number
}

type Clause = { sql: string; values: (string | number)[] }

function filterClause(filter: Omit<ItemFilter, 'cursor' | 'limit' | 'view'>): Clause {
  const parts: string[] = []
  const values: (string | number)[] = []
  if (filter.project === 'unmapped') parts.push('i.project_id IS NULL')
  else if (filter.project) {
    parts.push('i.project_id = ?')
    values.push(filter.project)
  }
  if (filter.source) {
    parts.push('i.connection_id = ?')
    values.push(filter.source)
  }
  if (filter.kind) {
    parts.push('i.kind = ?')
    values.push(filter.kind)
  }
  if (filter.state) {
    parts.push('i.state = ?')
    values.push(filter.state)
  }
  return { sql: parts.map((part) => ` AND ${part}`).join(''), values }
}

export function encodeCursor(values: (string | number)[]): string {
  return btoa(JSON.stringify(values)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function decodeCursor(cursor: string, shape: ('number' | 'string')[]): (string | number)[] {
  try {
    const parsed: unknown = JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')))
    if (
      Array.isArray(parsed) &&
      parsed.length === shape.length &&
      parsed.every((value, index) => typeof value === shape[index])
    ) {
      return parsed as (string | number)[]
    }
  } catch {
    throw invalid('That page link is not valid.')
  }
  throw invalid('That page link is not valid.')
}

const RUNNING_ORDER = "CASE i.state WHEN 'running' THEN 1 WHEN 'queued' THEN 2 WHEN 'waiting' THEN 3 ELSE 4 END"
const LAST_CHANGE = 'COALESCE(i.source_updated_at, i.observed_at)'

/** A literal 0 would be read as a column number by ORDER BY. */
const SINGLE_GROUP = '(i.id IS NULL)'

const VIEWS = {
  attention: { where: NEEDS_OWNER, first: EFFECTIVE_RANK, second: EFFECTIVE_SINCE },
  running: { where: IN_FLIGHT, first: RUNNING_ORDER, second: LAST_CHANGE },
  pinned: { where: 'i.id IN (SELECT item_id FROM pins)', first: SINGLE_GROUP, second: LAST_CHANGE },
  all: { where: 'i.retired_at IS NULL', first: SINGLE_GROUP, second: LAST_CHANGE },
} as const

/** Stable keyset page: group first, newest first inside it, then id. */
export async function listItems(
  view: View,
  filter: ItemFilter,
): Promise<{ data: ItemDto[]; nextCursor: string | null }> {
  const { where, first, second } = VIEWS[filter.view]
  const clause = filterClause(filter)
  const cursor = filter.cursor ? decodeCursor(filter.cursor, ['number', 'number', 'string']) : null
  const [group = 0, at = 0, id = ''] = cursor ?? []
  const keyset = cursor
    ? ` AND (${first} > ? OR (${first} = ? AND (${second} < ? OR (${second} = ? AND i.id > ?))))`
    : ''
  const rows = await all<JoinedItem & { sort_first: number; sort_second: number }>(
    view.db
      .prepare(
        `SELECT q.*, ${first.replaceAll('i.', 'q.')} AS sort_first, ${second.replaceAll('i.', 'q.')} AS sort_second
         FROM (${SELECT_ITEMS} WHERE ${where}${clause.sql}${keyset}
           ORDER BY ${first}, ${second} DESC, i.id LIMIT ?) q
         ORDER BY sort_first, sort_second DESC, q.id`,
      )
      .bind(
        view.planningToday,
        ...clause.values,
        ...(cursor ? [group, group, at, at, id] : []),
        filter.limit + 1,
      ),
  )
  const page = rows.slice(0, filter.limit)
  const last = page.at(-1)
  return {
    data: page.map((row) => toItem(view, row)),
    nextCursor:
      rows.length > filter.limit && last ? encodeCursor([last.sort_first, last.sort_second, last.id]) : null,
  }
}

export async function itemsByWhere(
  view: View,
  where: string,
  values: (string | number)[],
  limit = 100,
): Promise<ItemDto[]> {
  const rows = await all<JoinedItem>(
    view.db
      .prepare(`${SELECT_ITEMS} WHERE ${where} LIMIT ?`)
      .bind(view.planningToday, ...values, limit),
  )
  return rows.map((row) => toItem(view, row))
}

/** Above this a thread counts as the top of its family, so a broken loop cannot run on. */
const MAX_FAMILY_DEPTH = 8

/**
 * Follows the stored parent links up from the given rows. A starter that ended is kept:
 * its helpers still belong to it.
 */
export async function readFamily(view: View, rows: readonly ItemDto[]): Promise<FamilyDto> {
  const ids = rows.filter((row) => row.kind === 'thread').map((row) => row.id)
  if (ids.length === 0) return { parentOf: {}, starters: [] }
  const parentJoin = (child: string) =>
    `JOIN items p ON p.connection_id = ${child}.connection_id AND p.kind = ${child}.kind
       AND p.native_key = ${child}.parent_key AND p.digest <> ''`
  const links = await all<{ id: string; parent_id: string }>(
    view.db
      .prepare(
        `WITH RECURSIVE up(id, parent_id, depth) AS (
           SELECT i.id, p.id, 1 FROM items i ${parentJoin('i')}
             WHERE i.id IN (SELECT value FROM json_each(?1))
           UNION
           SELECT i.id, p.id, up.depth + 1 FROM up JOIN items i ON i.id = up.parent_id ${parentJoin('i')}
             WHERE up.depth < ${MAX_FAMILY_DEPTH})
         SELECT DISTINCT id, parent_id FROM up`,
      )
      .bind(JSON.stringify(ids)),
  )
  const listed = new Set(ids)
  const missing = [...new Set(links.map((link) => link.parent_id))].filter((id) => !listed.has(id))
  return {
    parentOf: Object.fromEntries(links.map((link) => [link.id, link.parent_id])),
    starters: missing.length
      ? await itemsByWhere(view, 'i.id IN (SELECT value FROM json_each(?))', [JSON.stringify(missing)], missing.length)
      : [],
  }
}

/** Pins whose row was removed by access loss or retention. */
export async function missingPins(view: View): Promise<ItemDto[]> {
  const rows = await all<{ item_id: string; connection_id: Provider; kind: ItemKind; pinned_at: number }>(
    view.db.prepare(
      `SELECT * FROM pins WHERE item_id NOT IN (
         SELECT i.id ${FROM_ITEMS})
       -- An EGA pin hidden only because EGA sync is off still exists; it is not a missing item.
       AND NOT (connection_id = 'ega'
         AND (SELECT ega_sync_enabled FROM settings WHERE id = 1) = 0
         AND EXISTS (SELECT 1 FROM items i WHERE i.id = pins.item_id))
       ORDER BY pinned_at DESC LIMIT 100`,
    ),
  )
  return rows.map((row) => ({
    id: row.item_id,
    source: row.connection_id,
    kind: row.kind,
    projectId: null,
    projectName: null,
    title: aliasFor(row.kind, row.item_id),
    titleIsAlias: true,
    state: 'unknown',
    nativeState: 'unavailable',
    delivery: null,
    reasons: [],
    evidence: {},
    dueDate: null,
    parentId: null,
    childCount: 0,
    pinned: true,
    botName: null,
    freshness: 'never',
    observedAt: row.pinned_at,
    sourceUpdatedAt: null,
    completedAt: null,
    runningSince: null,
    attentionSince: null,
    openUrl: null,
    retired: true,
  }))
}

// ------------------------------------------------------------------- counts

type UnitRow = { project_id: string | null; kind: ItemKind; total: number; attention: number; running: number }

/** One indexed scan supplies every total on the overview and project pages. */
export function unitCounts(view: View): Promise<UnitRow[]> {
  return all<UnitRow>(
    view.db
      .prepare(
        `SELECT i.project_id, i.kind, COUNT(*) AS total,
           SUM(CASE WHEN ${NEEDS_OWNER} THEN 1 ELSE 0 END) AS attention,
           SUM(CASE WHEN i.state = 'running' AND i.kind IN ('thread', 'job') THEN 1 ELSE 0 END) AS running
         ${FROM_ITEMS} WHERE i.retired_at IS NULL GROUP BY i.project_id, i.kind`,
      )
      .bind(view.planningToday),
  )
}

/** Runs whose last observation is still fresh. Expired ones are only last known. */
export async function freshRunning(view: View): Promise<Partial<Record<ItemKind, number>>> {
  const rows = await all<{ kind: ItemKind; total: number }>(
    view.db
      .prepare(
        `SELECT i.kind, COUNT(*) AS total ${FROM_ITEMS}
         WHERE i.retired_at IS NULL AND i.state = 'running' AND i.kind IN ('thread', 'job')
           AND MAX(i.observed_at, COALESCE((SELECT MAX(s.last_complete_at) FROM memberships m
             JOIN sync_scopes s ON s.id = m.scope_id WHERE m.item_id = i.id AND s.extent = 'complete'), 0))
             >= ?1 - CASE i.kind WHEN 'thread' THEN 180000 ELSE 360000 END
         GROUP BY i.kind`,
      )
      .bind(view.now),
  )
  return Object.fromEntries(rows.map((row) => [row.kind, row.total]))
}

export function countDto(units: Partial<Record<ItemKind, number>>, exact: boolean): CountDto {
  return { value: Object.values(units).reduce((sum, count) => sum + count, 0), exact, units }
}

// --------------------------------------------------------------------- plan

export async function readPlan(
  view: View,
  date: string,
): Promise<{ selections: PlanRowDto[]; suggestions: ItemDto[]; timer: TimerDto; observed: boolean }> {
  const connected =
    view.settings.ega_sync_enabled === 1 &&
    view.connections.some((row) => row.id === 'ega' && row.auth_state === 'connected')
  if (!connected) return { selections: [], suggestions: [], timer: null, observed: false }
  const [day, entries] = await Promise.all([
    view.db
      .prepare("SELECT * FROM plan_days WHERE connection_id = 'ega' AND date = ?")
      .bind(date)
      .first<PlanDayRow>(),
    all<{ task_key: string; selected: number; position: number; block: PlanRowDto['block'] }>(
      view.db
        .prepare(
          `SELECT task_key, selected, position, block FROM plan_entries
           WHERE connection_id = 'ega' AND date = ? ORDER BY selected DESC, position`,
        )
        .bind(date),
    ),
  ])
  if (!day) return { selections: [], suggestions: [], timer: null, observed: false }
  const keys = [...new Set([...entries.map((entry) => entry.task_key), day.timer_task_key ?? ''])]
  const items = await all<JoinedItem>(
    view.db
      .prepare(
        `${SELECT_ITEMS} WHERE i.connection_id = 'ega' AND i.kind = 'task'
           AND i.native_key IN (SELECT value FROM json_each(?2))`,
      )
      .bind(view.planningToday, JSON.stringify(keys)),
  )
  const byKey = new Map(items.map((row) => [row.native_key, toItem(view, row)]))
  const selections: PlanRowDto[] = []
  const suggestions: ItemDto[] = []
  for (const entry of entries) {
    const item = byKey.get(entry.task_key)
    if (!item) continue
    if (entry.selected) selections.push({ block: entry.block, position: entry.position, item })
    else suggestions.push(item)
  }
  const scope = view.scopes.find((row) => row.id === 'ega:today')
  const observedAt = Math.max(day.observed_at, date === view.planningToday ? (scope?.last_success_at ?? 0) : 0)
  const timerItem = day.timer_task_key ? byKey.get(day.timer_task_key) : undefined
  return {
    selections,
    suggestions,
    observed: true,
    timer:
      day.timer_known && day.timer_task_key
        ? {
            itemId: timerItem?.id ?? null,
            title: timerItem?.title ?? null,
            startedAt: day.timer_started_at,
            observedAt,
            freshness: freshnessOf(observedAt, 180_000, view.now),
            trackedSeconds: day.tracked_seconds,
          }
        : null,
  }
}

// ----------------------------------------------------------- history pages

type HistoryJoin = {
  item_id: string
  connection_id: Provider
  kind: ItemKind
  title: string | null
  project_id: string | null
  project_name: string | null
}

const historyFields = (row: HistoryJoin) => ({
  itemId: row.item_id,
  source: row.connection_id,
  kind: row.kind,
  title: row.title ?? aliasFor(row.kind, row.item_id),
  projectId: row.project_id,
  projectName: row.project_name,
})

type EventJoin = HistoryJoin & {
  seq: number
  before: string | null
  after: string
  occurred_at: number | null
  observed_at: number
}

export async function listEvents(
  view: View,
  filter: { project?: string; item?: string; beforeSeq?: number; limit: number },
): Promise<EventDto[]> {
  const parts: string[] = []
  const values: (string | number)[] = []
  if (filter.project === 'unmapped') parts.push('e.project_id IS NULL')
  else if (filter.project) {
    parts.push('e.project_id = ?')
    values.push(filter.project)
  }
  if (filter.item) {
    parts.push('e.item_id = ?')
    values.push(filter.item)
  }
  if (filter.beforeSeq !== undefined) {
    parts.push('e.seq < ?')
    values.push(filter.beforeSeq)
  }
  const rows = await all<EventJoin>(
    view.db
      .prepare(
        `SELECT e.seq, e.before, e.after, e.occurred_at, e.observed_at, e.item_id, e.connection_id,
           e.project_id, i.kind, i.title, p.name AS project_name
         FROM events e JOIN items i ON i.id = e.item_id
         JOIN connections c ON c.id = e.connection_id AND ${VISIBLE}
         LEFT JOIN projects p ON p.id = e.project_id
         ${parts.length > 0 ? `WHERE ${parts.join(' AND ')}` : ''}
         ORDER BY e.seq DESC LIMIT ?`,
      )
      .bind(...values, filter.limit),
  )
  return rows.map((row) => ({
    ...historyFields(row),
    seq: row.seq,
    before: row.before ? (JSON.parse(row.before) as EventDto['after']) : null,
    after: JSON.parse(row.after) as EventDto['after'],
    occurredAt: row.occurred_at,
    observedAt: row.observed_at,
  }))
}

export async function listOutcomes(
  view: View,
  filter: {
    project?: string
    source?: Provider
    state?: string
    delivery?: string
    date?: string
    cursor?: string
    limit: number
  },
): Promise<{ data: OutcomeDto[]; nextCursor: string | null }> {
  const parts: string[] = []
  const values: (string | number)[] = []
  const add = (sql: string, ...bound: (string | number)[]) => {
    parts.push(sql)
    values.push(...bound)
  }
  if (filter.project === 'unmapped') add('o.project_id IS NULL')
  else if (filter.project) add('o.project_id = ?', filter.project)
  if (filter.source) add('o.connection_id = ?', filter.source)
  if (filter.delivery) add('o.delivery = ?', filter.delivery)
  // Completed means verified completion unless another ending is asked for.
  add('o.state = ?', filter.state ?? 'completed')
  if (filter.date) {
    const zone = view.settings.owner_zone
    add(
      'o.sort_at >= ? AND o.sort_at < ?',
      startOfLocalDay(filter.date, zone),
      startOfLocalDay(addDays(filter.date, 1), zone),
    )
  }
  if (filter.cursor) {
    const [at = 0, id = ''] = decodeCursor(filter.cursor, ['number', 'string'])
    add('(o.sort_at < ? OR (o.sort_at = ? AND o.id > ?))', at, at, id)
  }
  const rows = await all<
    HistoryJoin & Pick<OutcomeDto, 'id' | 'state' | 'delivery'> & {
      completed_at: number | null
      observed_at: number
      sort_at: number
    }
  >(
    view.db
      .prepare(
        `SELECT o.id, o.item_id, o.connection_id, o.project_id, o.state, o.delivery, o.completed_at,
           o.observed_at, o.sort_at, i.kind, i.title, p.name AS project_name
         FROM outcomes o JOIN items i ON i.id = o.item_id
         JOIN connections c ON c.id = o.connection_id AND ${VISIBLE}
         LEFT JOIN projects p ON p.id = o.project_id
         WHERE ${parts.join(' AND ')} ORDER BY o.sort_at DESC, o.id LIMIT ?`,
      )
      .bind(...values, filter.limit + 1),
  )
  const page = rows.slice(0, filter.limit)
  const last = page.at(-1)
  return {
    data: page.map((row) => ({
      ...historyFields(row),
      id: row.id,
      state: row.state,
      delivery: row.delivery,
      completedAt: row.completed_at,
      observedAt: row.observed_at,
    })),
    nextCursor: rows.length > filter.limit && last ? encodeCursor([last.sort_at, last.id]) : null,
  }
}

// -------------------------------------------------------------- connections

export function capabilityList(row: ConnectionRow) {
  const stored = JSON.parse(row.capabilities) as Record<string, 'ok' | 'missing' | 'incompatible'>
  return Object.entries(allOperations(CONNECTORS[row.id])).map(([name, operation]) => ({
    name,
    label: operation.label,
    status: stored[name] ?? ('unchecked' as const),
  }))
}

/** Age of the least recently confirmed scope that is polled at least every five minutes. */
export function connectionFreshness(view: View, id: Provider): { freshness: Freshness; at: number | null } {
  const coverage = coverageOf(view, { source: id }).filter((row) => {
    const definition = findScope(id, row.scopeId.split(':')[1] ?? '')
    return definition !== undefined && definition.intervalMs <= 300_000
  })
  if (coverage.length === 0) return { freshness: 'never', at: null }
  const oldest = coverage.reduce<number | null>(
    (low, row) => (low === null || row.lastSuccessAt === null ? null : Math.min(low, row.lastSuccessAt)),
    Number.MAX_SAFE_INTEGER,
  )
  const freshness = coverage.some((row) => row.freshness === 'never')
    ? 'never'
    : coverage.some((row) => row.freshness === 'stale')
      ? 'stale'
      : 'fresh'
  return { freshness, at: oldest }
}
