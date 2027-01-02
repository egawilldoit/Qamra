import { getContent, getQuestion, listActions } from '../actions'
import { Hono } from 'hono'
import { CONNECTORS } from '../../connectors'
import { type ProjectLinkRow, type ProjectRow, all } from '../../db/rows'
import { aliasFor } from '../../domain/project'
import { localDate } from '../../domain/time'
import type { ItemKind } from '../../domain/types'
import type {
  ActivityDto,
  ConnectionDto,
  ItemDetailDto,
  ItemsDto,
  ListDto,
  OutcomeDto,
  OverviewDto,
  ProjectDetailDto,
  ProjectDto,
  ProjectLinkDto,
  ProjectsDto,
  SettingsDto,
  TodayDto,
} from '../../shared/api'
import { type Env, endpointFor } from '../env'
import { openChat, readChats, readImage, readOlder, searchChats } from '../chat'
import { getPushConfig } from '../push'
import { notFound } from '../errors'
import {
  ATTENTION_SCOPES,
  RUNNING_SCOPES,
  type View,
  capabilityList,
  connectionFreshness,
  countDto,
  coverageOf,
  decodeCursor,
  encodeCursor,
  freshRunning,
  isExact,
  itemsByWhere,
  listEvents,
  listItems,
  listOutcomes,
  loadView,
  missingPins,
  readFamily,
  readPlan,
  unitCounts,
} from '../queries'
import {
  type AppEnv,
  activityQuery,
  chatQuery,
  imageQuery,
  searchQuery,
  itemQuery,
  olderQuery,
  outcomeQuery,
  readId,
  readQuery,
  todayQuery,
} from './input'

type Units = Partial<Record<ItemKind, number>>
type Totals = { units: Units; attention: number; running: number }

export const settingsDto = (view: Pick<View, 'settings'>): SettingsDto => ({
  ownerZone: view.settings.owner_zone,
  planningZone: view.settings.planning_zone,
  theme: view.settings.theme,
  titlePolicy: view.settings.title_policy,
  quietHoursStart: view.settings.quiet_hours_start,
  quietHoursEnd: view.settings.quiet_hours_end,
  revision: view.settings.revision,
})

export async function connectionDtos(env: Env, view: View): Promise<ConnectionDto[]> {
  const [cached, grants] = await Promise.all([
    all<{ connection_id: string; total: number }>(
      env.DB.prepare('SELECT connection_id, COUNT(*) AS total FROM items GROUP BY connection_id'),
    ),
    all<{ connection_id: string; expires_at: number | null }>(
      env.DB.prepare('SELECT connection_id, expires_at FROM grants'),
    ),
  ])
  return view.connections.map((row) => {
    const scopes = view.scopes.filter((scope) => scope.connection_id === row.id)
    const connected = row.auth_state === 'connected'
    const { freshness, at } = connectionFreshness(view, row.id)
    const failing = scopes.filter((scope) => scope.error_code !== null)
    return {
      id: row.id,
      label: row.label,
      state: row.auth_state,
      configured: endpointFor(env, row.id) !== null,
      method: CONNECTORS[row.id].method,
      freshness,
      lastSuccessAt: at,
      nextAttemptAt:
        connected && scopes.length > 0 ? Math.min(...scopes.map((scope) => scope.next_attempt_at)) : null,
      consecutiveFailures: Math.max(0, ...scopes.map((scope) => scope.failures)),
      errorCode: connected ? (failing[0]?.error_code ?? null) : null,
      expiresAt: connected
        ? (grants.find((grant) => grant.connection_id === row.id)?.expires_at ?? null)
        : null,
      contractCheckedAt: row.contract_checked_at,
      cachedItems: cached.find((entry) => entry.connection_id === row.id)?.total ?? 0,
      capabilities: capabilityList(row),
      coverage: coverageOf(view, { source: row.id }),
      limits: [...CONNECTORS[row.id].limits],
    }
  })
}

function totalsByProject(rows: Awaited<ReturnType<typeof unitCounts>>): Map<string | null, Totals> {
  const totals = new Map<string | null, Totals>()
  for (const row of rows) {
    const entry = totals.get(row.project_id) ?? { units: {}, attention: 0, running: 0 }
    entry.units[row.kind] = row.total
    entry.attention += row.attention
    entry.running += row.running
    totals.set(row.project_id, entry)
  }
  return totals
}

const PROJECT_SCOPES = [...new Set([...ATTENTION_SCOPES, ...RUNNING_SCOPES])]
const NO_TOTALS: Totals = { units: {}, attention: 0, running: 0 }

export const projectDto = (row: ProjectRow, totals: Totals = NO_TOTALS): ProjectDto => ({
  id: row.id,
  name: row.name,
  archived: row.archived === 1,
  sortOrder: row.sort_order,
  revision: row.revision,
  ...totals,
})

const listProjects = (db: D1Database) =>
  all<ProjectRow>(db.prepare('SELECT * FROM projects ORDER BY archived, sort_order, name COLLATE NOCASE'))

const comparable = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export function linkDto(row: ProjectLinkRow, projects: ProjectRow[]): ProjectLinkDto {
  const label = row.label ?? aliasFor(row.identity_type, row.id)
  const match = row.label
    ? projects.find((project) => !project.archived && comparable(project.name) === comparable(label))
    : undefined
  return {
    id: row.id,
    connectionId: row.connection_id,
    type: row.identity_type as ProjectLinkDto['type'],
    label,
    labelIsAlias: row.label === null,
    projectId: row.project_id,
    suggestedProjectId: row.project_id ? null : (match?.id ?? null),
    revision: row.revision,
  }
}

export const readRoutes = new Hono<AppEnv>()

readRoutes.get('/revision', async (c) => {
  const row = await c.env.DB.prepare('SELECT projection_revision AS revision FROM settings WHERE id = 1').first<{
    revision: number
  }>()
  return c.json({ revision: row?.revision ?? 0 })
})

readRoutes.get('/overview', async (c) => {
  const view = await loadView(c.env.DB)
  const [attention, running, plan, counts, fresh, connections] = await Promise.all([
    listItems(view, { view: 'attention', limit: 5 }),
    listItems(view, { view: 'running', state: 'running', limit: 5 }),
    readPlan(view, view.planningToday),
    unitCounts(view),
    freshRunning(view),
    connectionDtos(c.env, view),
  ])
  const attentionUnits: Units = {}
  for (const row of counts) {
    if (row.attention > 0) attentionUnits[row.kind] = (attentionUnits[row.kind] ?? 0) + row.attention
  }
  const open = plan.selections.filter((row) => row.block !== 'completed')
  return c.json({
    revision: view.settings.projection_revision,
    now: view.now,
    date: localDate(view.now, view.settings.owner_zone),
    ownerZone: view.settings.owner_zone,
    attention: { count: countDto(attentionUnits, isExact(view, ATTENTION_SCOPES)), items: attention.data },
    running: { count: countDto(fresh, isExact(view, RUNNING_SCOPES)), items: running.data },
    today: {
      count: countDto({ task: open.length }, isExact(view, ['ega:today'])),
      observed: plan.observed,
      items: open.slice(0, 5),
    },
    timer: plan.timer,
    connections,
    coverage: coverageOf(view),
  } satisfies OverviewDto)
})

readRoutes.get('/items', async (c) => {
  const query = readQuery(c, itemQuery)
  const view = await loadView(c.env.DB)
  const page = await listItems(view, query)
  const unfiltered = !query.project && !query.source && !query.kind && !query.state
  const placeholders =
    query.view === 'pinned' && !page.nextCursor && unfiltered ? await missingPins(view) : []
  const scopes = { attention: ATTENTION_SCOPES, running: RUNNING_SCOPES, pinned: null, all: null }[query.view]
  return c.json({
    revision: view.settings.projection_revision,
    data: [...page.data, ...placeholders],
    coverage: coverageOf(view, {
      ...(scopes ? { scopes } : {}),
      ...(query.source ? { source: query.source } : {}),
    }),
    nextCursor: page.nextCursor,
    ...(query.family ? { family: await readFamily(view, page.data) } : {}),
  } satisfies ItemsDto)
})

readRoutes.get('/items/:id', async (c) => {
  const id = readId(c)
  const view = await loadView(c.env.DB)
  const [item] = await itemsByWhere(view, 'i.id = ?', [id], 1)
  if (!item) throw notFound()
  const [children, parents, history, override, actions] = await Promise.all([
    itemsByWhere(
      view,
      `i.retired_at IS NULL AND EXISTS (SELECT 1 FROM items top WHERE top.id = ?
         AND top.connection_id = i.connection_id AND top.native_key = i.parent_key)`,
      [id],
      50,
    ),
    item.parentId ? itemsByWhere(view, 'i.id = ?', [item.parentId], 1) : [],
    listEvents(view, { item: id, limit: 20 }),
    c.env.DB.prepare(
      `SELECT 1 AS found FROM items i JOIN project_links l ON l.connection_id = i.connection_id
         AND l.identity_type = 'item' AND l.native_id = i.kind || ':' || i.native_key
       WHERE i.id = ? AND (l.project_id IS NOT NULL OR l.explicit = 1)`,
    )
      .bind(id)
      .first(),
    listActions(c.env, id),
  ])
  return c.json({
    item,
    ...actions,
    parent: parents[0] ?? null,
    children,
    projectOverride: override !== null,
    history,
  } satisfies ItemDetailDto)
})

readRoutes.get('/items/:id/content', async (c) => c.json({ content: await getContent(c.env, readId(c)) }))

readRoutes.get('/chats', async (c) => c.json(await readChats(c.env)))

readRoutes.get('/items/:id/chat', (c) => readOlder(c.env, readId(c), readQuery(c, olderQuery)))

readRoutes.get('/items/:id/chat/search', (c) => searchChats(c.env, readId(c), readQuery(c, searchQuery).q))

readRoutes.get('/items/:id/chat/image', (c) => readImage(c.env, readId(c), readQuery(c, imageQuery)))

readRoutes.get('/items/:id/chat/live', async (c) =>
  openChat(c.env, readId(c), readQuery(c, chatQuery).conversation),
)

readRoutes.get('/items/:id/question', async (c) => c.json({ question: await getQuestion(c.env, readId(c)) }))

readRoutes.get('/today', async (c) => {
  const query = readQuery(c, todayQuery)
  const view = await loadView(c.env.DB)
  const date = query.date ?? view.planningToday
  const plan = await readPlan(view, date)
  return c.json({
    revision: view.settings.projection_revision,
    date,
    planningZone: view.settings.planning_zone,
    ownerZone: view.settings.owner_zone,
    ...plan,
    coverage: coverageOf(view, { scopes: ['ega:today'] }),
  } satisfies TodayDto)
})

readRoutes.get('/projects', async (c) => {
  const view = await loadView(c.env.DB)
  const [projects, counts] = await Promise.all([listProjects(c.env.DB), unitCounts(view)])
  const totals = totalsByProject(counts)
  return c.json({
    revision: view.settings.projection_revision,
    data: projects.map((row) => projectDto(row, totals.get(row.id))),
    exact: isExact(view, PROJECT_SCOPES),
    unmapped: totals.get(null) ?? NO_TOTALS,
    coverage: coverageOf(view),
  } satisfies ProjectsDto)
})

readRoutes.get('/projects/:id', async (c) => {
  const id = readId(c)
  const view = await loadView(c.env.DB)
  const row = await c.env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<ProjectRow>()
  if (!row) throw notFound()
  const [attention, running, plan, outcomes, counts] = await Promise.all([
    listItems(view, { view: 'attention', project: id, limit: 50 }),
    listItems(view, { view: 'running', project: id, limit: 50 }),
    readPlan(view, view.planningToday),
    listOutcomes(view, { project: id, limit: 10 }),
    unitCounts(view),
  ])
  return c.json({
    revision: view.settings.projection_revision,
    project: projectDto(row, totalsByProject(counts).get(id)),
    exact: isExact(view, PROJECT_SCOPES),
    attention: attention.data,
    running: running.data,
    today: plan.selections.filter((entry) => entry.item.projectId === id),
    outcomes: outcomes.data,
    coverage: coverageOf(view),
  } satisfies ProjectDetailDto)
})

readRoutes.get('/project-links', async (c) => {
  const [links, projects] = await Promise.all([
    all<ProjectLinkRow>(
      c.env.DB.prepare(
        `SELECT l.* FROM project_links l
         JOIN connections c ON c.id = l.connection_id AND c.auth_state = 'connected'
         WHERE l.identity_type <> 'item'
         ORDER BY l.connection_id, l.identity_type, l.label COLLATE NOCASE, l.id`,
      ),
    ),
    listProjects(c.env.DB),
  ])
  return c.json({ data: links.map((row) => linkDto(row, projects)) })
})

readRoutes.get('/outcomes', async (c) => {
  const query = readQuery(c, outcomeQuery)
  const view = await loadView(c.env.DB)
  const page = await listOutcomes(view, query)
  return c.json({
    revision: view.settings.projection_revision,
    ...page,
    coverage: coverageOf(view, {
      scopes: ['ega:done', 't3:ended', 't3:failed', 'hermes:bot'],
      ...(query.source ? { source: query.source } : {}),
    }),
  } satisfies ListDto<OutcomeDto>)
})

readRoutes.get('/activity', async (c) => {
  const query = readQuery(c, activityQuery)
  const view = await loadView(c.env.DB)
  const feed = query.project ? `project:${query.project}` : 'all'
  const beforeSeq = query.cursor ? Number(decodeCursor(query.cursor, ['number'])[0]) : undefined
  const read = await c.env.DB.prepare('SELECT seq FROM read_positions WHERE feed = ?')
    .bind(feed)
    .first<{ seq: number }>()
  const readSeq = read?.seq ?? 0
  const projectSql = query.project
    ? query.project === 'unmapped'
      ? ' AND e.project_id IS NULL'
      : ' AND e.project_id = ?2'
    : ''
  const [events, unread] = await Promise.all([
    listEvents(view, {
      ...(query.project ? { project: query.project } : {}),
      ...(beforeSeq === undefined ? {} : { beforeSeq }),
      limit: query.limit + 1,
    }),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM events e JOIN items i ON i.id = e.item_id AND i.digest <> ''
       JOIN connections c ON c.id = e.connection_id AND c.auth_state = 'connected'
       WHERE e.seq > ?1${projectSql}`,
    )
      .bind(readSeq, ...(query.project && query.project !== 'unmapped' ? [query.project] : []))
      .first<{ total: number }>(),
  ])
  const data = events.slice(0, query.limit)
  const last = data.at(-1)
  return c.json({
    revision: view.settings.projection_revision,
    data,
    coverage: coverageOf(view),
    nextCursor: events.length > query.limit && last ? encodeCursor([last.seq]) : null,
    feed,
    readSeq,
    unread: unread?.total ?? 0,
  } satisfies ActivityDto)
})

readRoutes.get('/connections', async (c) =>
  c.json({ data: await connectionDtos(c.env, await loadView(c.env.DB)) }),
)

readRoutes.get('/settings', async (c) => c.json(settingsDto(await loadView(c.env.DB))))

readRoutes.get('/push', async (c) => c.json(await getPushConfig(c.env)))
