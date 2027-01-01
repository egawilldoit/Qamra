import { Hono } from 'hono'
import { ConnectorError, toFailure } from '../../connectors/errors'
import {
  type ItemRow,
  type ProjectLinkRow,
  type ProjectRow,
  all,
  bumpRevision,
  readSettings,
} from '../../db/rows'
import { connect, connectError, disconnect, purge, requestRefresh } from '../connections'
import { answer, create, runAction, syncAfterAction } from '../actions'
import { addFile, arrangeQueue, manageChat, markSeen, respondInChat, sendChat, stopChat } from '../chat'
import {
  deletePushSubscription,
  deletePushSubscriptionByEndpoint,
  savePushSubscription,
  sendTestPush,
} from '../push'
import { ApiError, conflict, invalid, notFound } from '../errors'
import { guardedBatch } from '../sync/commit'
import { activeProjectGuard, projectGuardFailed } from '../project-guard'
import { remapItems } from '../sync/projects'
import { runPass } from '../sync/run'
import {
  type AppEnv,
  answerBody,
  assignItem,
  assignLink,
  chatBody,
  createBody,
  createProject,
  fileQuery,
  manageBody,
  patchSettings,
  pushSubscribeBody,
  pushTestBody,
  pushUnsubscribeBody,
  queueBody,
  readBody,
  readId,
  readPosition,
  readProvider,
  readQuery,
  respondBody,
  runItemAction,
  seenBody,
  stopBody,
  updateProject,
} from './input'
import { linkDto, projectDto, settingsDto } from './read'

export const writeRoutes = new Hono<AppEnv>()

// ------------------------------------------------------ pins and read state

writeRoutes.put('/pins/:id', async (c) => {
  const id = readId(c)
  const [inserted] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO pins (item_id, connection_id, kind, pinned_at)
       SELECT i.id, i.connection_id, i.kind, ?1 FROM items i
       JOIN connections c ON c.id = i.connection_id AND c.auth_state = 'connected' WHERE i.id = ?2
       ON CONFLICT (item_id) DO UPDATE SET kind = excluded.kind`,
    ).bind(Date.now(), id),
    bumpRevision(c.env.DB),
  ])
  if (!inserted?.meta.changes) throw notFound()
  return c.json({ ok: true })
})

writeRoutes.delete('/pins/:id', async (c) => {
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM pins WHERE item_id = ?').bind(readId(c)),
    bumpRevision(c.env.DB),
  ])
  return c.json({ ok: true })
})

writeRoutes.put('/read-position', async (c) => {
  const { feed, seq } = await readBody(c, readPosition)
  // Monotonic, and never past an event that exists.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO read_positions (feed, seq)
       VALUES (?1, MIN(?2, COALESCE((SELECT MAX(seq) FROM events), 0)))
       ON CONFLICT (feed) DO UPDATE SET seq = MAX(read_positions.seq, excluded.seq)`,
    ).bind(feed, seq),
    bumpRevision(c.env.DB),
  ])
  return c.json({ ok: true })
})

// ----------------------------------------------------------------- projects

const findProject = async (db: D1Database, id: string) => {
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<ProjectRow>()
  if (!row) throw notFound()
  return row
}

writeRoutes.post('/projects', async (c) => {
  const { name } = await readBody(c, createProject)
  const [created] = await c.env.DB.batch<ProjectRow>([
    c.env.DB.prepare(
      `INSERT INTO projects (id, name, sort_order)
       VALUES (?1, ?2, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects)) RETURNING *`,
    ).bind(`p_${crypto.randomUUID()}`, name),
    bumpRevision(c.env.DB),
  ])
  const row = created?.results[0]
  if (!row) throw new Error('project_not_created')
  return c.json(projectDto(row), 201)
})

writeRoutes.put('/projects/:id', async (c) => {
  const id = readId(c)
  const input = await readBody(c, updateProject)
  const existing = await findProject(c.env.DB, id)
  if (input.archived === true && (existing as ProjectRow & { is_inbox?: number }).is_inbox === 1) {
    throw invalid('The Inbox project cannot be archived.')
  }
  const [updated] = await c.env.DB.batch<ProjectRow>([
    c.env.DB.prepare(
      `UPDATE projects SET name = COALESCE(?1, name), sort_order = COALESCE(?2, sort_order),
         archived = COALESCE(?3, archived), status = CASE WHEN ?3 = 1 THEN 'archived' WHEN ?3 = 0 AND status = 'archived' THEN 'active' ELSE status END, archived_at = CASE WHEN ?3 = 1 THEN COALESCE(archived_at, unixepoch() * 1000) WHEN ?3 = 0 THEN NULL ELSE archived_at END, revision = revision + 1
       WHERE id = ?4 AND revision = ?5 RETURNING *`,
    ).bind(
      input.name ?? null,
      input.sortOrder ?? null,
      input.archived === undefined ? null : Number(input.archived),
      id,
      input.revision,
    ),
    bumpRevision(c.env.DB),
  ])
  const row = updated?.results[0]
  if (!row) throw conflict()
  return c.json(projectDto(row))
})

writeRoutes.put('/project-links/:id', async (c) => {
  const id = readId(c)
  const { projectId, revision } = await readBody(c, assignLink)
  const db = c.env.DB
  const link = await db
    .prepare("SELECT * FROM project_links WHERE id = ? AND identity_type <> 'item'")
    .bind(id)
    .first<ProjectLinkRow>()
  if (!link) throw notFound()
  if (projectId && (await findProject(db, projectId)).archived) throw invalid('That project is archived. Restore it first.')
  if (link.revision !== revision) throw conflict()
  const guard=projectId?[activeProjectGuard(db,projectId)]:[]
  let updated:D1Result<ProjectLinkRow>|undefined
  try{const results=await db.batch<ProjectLinkRow>([
    ...guard,
    db
      .prepare(
        `UPDATE project_links SET project_id = ?1, revision = revision + 1
         WHERE id = ?2 AND revision = ?3 RETURNING *`,
      )
      .bind(projectId, id, revision),
    remapItems(db, link.connection_id),
    bumpRevision(db),
  ]);updated=results[guard.length]}catch(error){if(projectGuardFailed(error))throw conflict();throw error}
  const row = updated?.results[0]
  if (!row) throw conflict()
  return c.json(linkDto(row, await all<ProjectRow>(db.prepare('SELECT * FROM projects'))))
})

writeRoutes.put('/items/:id/project', async (c) => {
  const id = readId(c)
  const { projectId, inherit } = await readBody(c, assignItem)
  const db = c.env.DB
  const item = await db
    .prepare(
      `SELECT i.* FROM items i JOIN connections c ON c.id = i.connection_id AND c.auth_state = 'connected'
       WHERE i.id = ?`,
    )
    .bind(id)
    .first<ItemRow>()
  if (!item) throw notFound()
  if (!inherit && projectId && (await findProject(db, projectId)).archived) throw invalid('That project is archived. Restore it first.')
  const nativeId = `${item.kind}:${item.native_key}`
  try{await db.batch([
    ...(!inherit&&projectId?[activeProjectGuard(db,projectId)]:[]),
    inherit
      ? db
          .prepare(
            "DELETE FROM project_links WHERE connection_id = ? AND identity_type = 'item' AND native_id = ?",
          )
          .bind(item.connection_id, nativeId)
      : db
          .prepare(
            `INSERT INTO project_links (id, connection_id, identity_type, native_id, project_id, explicit)
             VALUES (?1, ?2, 'item', ?3, ?4, 1)
             ON CONFLICT (connection_id, identity_type, native_id) DO UPDATE SET
               project_id = excluded.project_id, explicit = 1, revision = project_links.revision + 1`,
          )
          .bind(`l_${crypto.randomUUID()}`, item.connection_id, nativeId, projectId),
    remapItems(db, item.connection_id),
    bumpRevision(db),
  ])}catch(error){if(projectGuardFailed(error))throw conflict();throw error}
  return c.json({ ok: true })
})

// ------------------------------------------------------- actions at a source

/** Four bytes for every character of the longest text, and some room. */
const ACTION_BYTES = 90_000

writeRoutes.post('/items/:id/actions', async (c) => {
  const body = await readBody(c, runItemAction, ACTION_BYTES)
  const { provider, container, reply } = await runAction(c.env, readId(c), body)
  c.executionCtx.waitUntil(syncAfterAction(c.env, provider, container))
  return c.json({ reply })
})

writeRoutes.post('/items/:id/answer', async (c) => {
  await answer(c.env, readId(c), await readBody(c, answerBody, ACTION_BYTES))
  c.executionCtx.waitUntil(syncAfterAction(c.env, 't3', null))
  return c.json({ ok: true })
})

writeRoutes.post('/items/:id/chat', async (c) =>
  c.json(await sendChat(c.env, readId(c), await readBody(c, chatBody, ACTION_BYTES)), 202),
)

writeRoutes.post('/items/:id/chat/files', async (c) =>
  c.json(await addFile(c.env, readId(c), readQuery(c, fileQuery).name, c.req.raw), 201),
)

writeRoutes.post('/items/:id/chat/queue', async (c) => {
  await arrangeQueue(c.env, readId(c), await readBody(c, queueBody))
  return c.json({ ok: true })
})

writeRoutes.post('/items/:id/chat/manage', async (c) => {
  await manageChat(c.env, readId(c), await readBody(c, manageBody))
  return c.json({ ok: true })
})

writeRoutes.put('/items/:id/chat/seen', async (c) => {
  await markSeen(c.env, readId(c), await readBody(c, seenBody))
  return c.json({ ok: true })
})

writeRoutes.post('/items/:id/chat/stop', async (c) => {
  await stopChat(c.env, readId(c), await readBody(c, stopBody, ACTION_BYTES))
  return c.json({ ok: true })
})

writeRoutes.post('/items/:id/chat/respond', async (c) => {
  await respondInChat(c.env, readId(c), await readBody(c, respondBody, ACTION_BYTES))
  return c.json({ ok: true })
})

writeRoutes.post('/create', async (c) => {
  const provider = await create(c.env, await readBody(c, createBody, ACTION_BYTES))
  c.executionCtx.waitUntil(syncAfterAction(c.env, provider, null))
  return c.json({ ok: true }, 201)
})

// -------------------------------------------------------------- connections

writeRoutes.post('/connections/:id/connect', async (c) => {
  const provider = readProvider(c, 'id')
  try {
    const authorizeUrl = await connect(c.env, provider, c.get('subject'))
    if (authorizeUrl === null) c.executionCtx.waitUntil(runPass(c.env, provider))
    return c.json({ authorizeUrl })
  } catch (error) {
    throw connectError(error)
  }
})

writeRoutes.post('/connections/:id/refresh', async (c) => {
  const provider = readProvider(c, 'id')
  const nextEligibleAt = await requestRefresh(c.env, provider)
  c.executionCtx.waitUntil(runPass(c.env, provider))
  return c.json({ nextEligibleAt }, 202)
})

writeRoutes.post('/connections/:id/disconnect', async (c) =>
  c.json(await disconnect(c.env, readProvider(c, 'id'))),
)

writeRoutes.delete('/connections/:id/cache', async (c) => {
  try {
    return c.json({
      remaining: await purge(c.env, readProvider(c, 'id')),
      backupNote: 'Cloudflare D1 keeps recovery history for up to 7 days on this plan.',
    })
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(503, toFailure(error).code, 'The data was not deleted. Try again.')
  }
})

// ----------------------------------------------------------------- settings

writeRoutes.patch('/settings', async (c) => {
  const input = await readBody(c, patchSettings)
  const db = c.env.DB
  const current = await readSettings(db)
  if (current.revision !== input.revision) throw conflict()
  const policyChanged = input.titlePolicy !== undefined && input.titlePolicy !== current.title_policy
  const statements = [
    // A lost race aborts every statement, so titles are never removed by a failed save.
    db
      .prepare(
        `INSERT INTO lease_guard (id, ok) VALUES (1, (SELECT 1 FROM settings WHERE id = 1 AND revision = ?))
         ON CONFLICT (id) DO UPDATE SET ok = excluded.ok`,
      )
      .bind(input.revision),
    db
      .prepare(
        `UPDATE settings SET owner_zone = COALESCE(?1, owner_zone), planning_zone = COALESCE(?2, planning_zone),
           theme = COALESCE(?3, theme), title_policy = COALESCE(?4, title_policy),
           quiet_hours_start = CASE WHEN ?5 = 1 THEN ?6 ELSE quiet_hours_start END,
           quiet_hours_end = CASE WHEN ?5 = 1 THEN ?7 ELSE quiet_hours_end END,
           revision = revision + 1, projection_revision = projection_revision + 1
         WHERE id = 1 AND revision = ?8`,
      )
      .bind(
        input.ownerZone ?? null,
        input.planningZone ?? null,
        input.theme ?? null,
        input.titlePolicy ?? null,
        input.quietHoursStart !== undefined ? 1 : 0,
        input.quietHoursStart ?? null,
        input.quietHoursEnd ?? null,
        input.revision,
      ),
  ]
  if (policyChanged) {
    // The new epoch discards any pass that started under the old policy.
    statements.push(db.prepare('UPDATE connections SET epoch = epoch + 1'))
    statements.push(db.prepare('UPDATE calendar_account SET lease_token = NULL, lease_until = 0, next_attempt_at = 0 WHERE id = 1'))
    statements.push(
      ...(input.titlePolicy === 'alias'
        ? [
            db.prepare('UPDATE items SET title = NULL WHERE title IS NOT NULL'),
            db.prepare('UPDATE project_links SET label = NULL WHERE label IS NOT NULL'),
            db.prepare('UPDATE calendar_events SET title = NULL WHERE title IS NOT NULL'),
          ]
        : [
            db
              .prepare(
                `UPDATE sync_scopes SET next_attempt_at = ?1, lease_expires_at = 0
                 WHERE scope <> 'contract' AND error_code IS NULL`,
              )
              .bind(Date.now()),
          ]),
    )
  }
  try {
    await guardedBatch(db, statements)
  } catch (error) {
    throw error instanceof ConnectorError && error.code === 'lease_lost' ? conflict() : error
  }
  return c.json(settingsDto({ settings: await readSettings(db) }))
})

// ----------------------------------------------------------------- web push

writeRoutes.post('/push/subscriptions', async (c) => {
  const body = await readBody(c, pushSubscribeBody)
  const label = body.label ?? 'Browser device'
  const subscription = await savePushSubscription(c.env, {
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    label,
  })
  return c.json({ subscription }, 201)
})

writeRoutes.delete('/push/subscriptions/:id', async (c) => {
  await deletePushSubscription(c.env, readId(c))
  return c.json({ ok: true })
})

writeRoutes.post('/push/unsubscribe', async (c) => {
  const body = await readBody(c, pushUnsubscribeBody)
  await deletePushSubscriptionByEndpoint(c.env, body.endpoint)
  return c.json({ ok: true })
})

writeRoutes.post('/push/test', async (c) => {
  const raw = await c.req.text()
  if (raw.length > 10_000) throw invalid('That request is too large.')
  let subscriptionId: string | undefined
  if (raw.trim().length > 0) {
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      throw invalid('That request is not valid.')
    }
    const parsed = pushTestBody.safeParse(parsedJson)
    if (!parsed.success) throw invalid('One of the values is not valid.')
    subscriptionId = parsed.data.subscriptionId
  }
  return c.json(await sendTestPush(c.env, subscriptionId))
})
