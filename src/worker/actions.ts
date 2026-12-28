import { CONNECTORS } from '../connectors'
import { ActionRefused, type ActionTarget, type ItemAction } from '../connectors/actions'
import { ConnectorError, toFailure } from '../connectors/errors'
import { Budget } from '../connectors/http'
import type { McpClient } from '../connectors/mcp'
import { answerQuestion, asksQuestion, readQuestion } from '../connectors/t3'
import type { ItemRow, ProjectLinkRow } from '../db/rows'
import { localDate } from '../domain/time'
import type { Evidence, Provider } from '../domain/types'
import type { ActionDto, ContentDto, CreateDto, ItemActionsDto, QuestionDto } from '../shared/api'
import type { Env } from './env'
import { ApiError, conflict, notFound } from './errors'
import { accessToken } from './grants'
import { createClient, runPass } from './sync/run'

/**
 * Everything here runs because the owner pressed something. The background sync
 * uses a client that refuses these operations.
 */

type TargetRow = ItemRow & { capabilities: string; planning_zone: string; timer_task_key: string | null }

const LABEL = (provider: Provider) => CONNECTORS[provider].label

export async function loadTarget(env: Env, id: string): Promise<TargetRow> {
  const row = await env.DB.prepare(
    `SELECT i.*, c.capabilities, s.planning_zone,
       (SELECT d.timer_task_key FROM plan_days d WHERE d.connection_id = i.connection_id AND d.timer_known = 1
        ORDER BY d.date DESC LIMIT 1) AS timer_task_key
     FROM items i
     JOIN connections c ON c.id = i.connection_id AND c.auth_state = 'connected'
     JOIN settings s ON s.id = 1
     WHERE i.id = ? AND i.digest <> '' AND i.retired_at IS NULL
       AND (i.connection_id <> 'ega' OR s.ega_sync_enabled = 1)`,
  )
    .bind(id)
    .first<TargetRow>()
  if (!row) throw notFound()
  return row
}

const toTarget = (row: TargetRow): ActionTarget => ({
  kind: row.kind,
  nativeKey: row.native_key,
  containerKey: row.container_key,
  state: row.state,
  delivery: row.delivery,
  evidence: JSON.parse(row.evidence) as Evidence,
  today: localDate(Date.now(), row.planning_zone),
  timerRunning: row.timer_task_key === row.native_key,
})

const canUse = (capabilities: string, operation: string) =>
  (JSON.parse(capabilities) as Record<string, string>)[operation] === 'ok'

const actionDto = ({ id, label, confirm, input }: ItemAction): ActionDto => ({
  id,
  label,
  ...(confirm ? { confirm } : {}),
  ...(input ? { input } : {}),
})

export async function listActions(env: Env, id: string): Promise<ItemActionsDto> {
  let row: TargetRow
  try {
    row = await loadTarget(env, id)
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    // A retired item stays readable but cannot be acted on.
    return { actions: [], asksQuestion: false, needsAccess: false }
  }
  const target = toTarget(row)
  const fitting = CONNECTORS[row.connection_id].actions.filter((action) => action.available(target))
  const allowed = fitting.filter((action) => canUse(row.capabilities, action.operation))
  const asks = row.kind === 'thread' && asksQuestion(target)
  const mayAnswer = asks && canUse(row.capabilities, 't3_pending_request')
  return {
    actions: allowed.map(actionDto),
    asksQuestion: mayAnswer,
    needsAccess: allowed.length < fitting.length || asks !== mayAnswer,
  }
}

/** Runs one owner request with a client limited to what that request needs. */
async function withClient<T>(
  env: Env,
  provider: Provider,
  operations: readonly string[],
  work: (client: McpClient) => Promise<T>,
): Promise<T> {
  const label = LABEL(provider)
  // One deadline for the whole request. Asking a bot can take most of it.
  const budget = new Budget(10, 2_000_000, Date.now() + 60_000, 50_000)
  const attempt = async (token: string) => {
    const client = createClient(env, provider, token, budget, operations)
    try {
      return await work(client)
    } finally {
      await client.close()
    }
  }
  try {
    const token = await accessToken(env, provider)
    try {
      return await attempt(token)
    } catch (error) {
      // A refused token means nothing ran, so one more try is safe.
      if (!(error instanceof ConnectorError) || error.code !== 'unauthorized') throw error
      return await attempt(await accessToken(env, provider, token))
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof ActionRefused) throw new ApiError(409, 'action_refused', error.message)
    const { code, retryAt } = toFailure(error)
    switch (code) {
      case 'forbidden':
      case 'unauthorized':
        throw new ApiError(
          403,
          'action_forbidden',
          `${label} did not allow this. Open Connections, renew access and allow changes.`,
        )
      case 'tool_error':
        throw new ApiError(409, 'action_refused', `${label} refused this. Its state may have changed, so check it there.`)
      case 'rate_limited':
        throw new ApiError(429, code, `${label} is limiting requests. Try again in a minute.`, retryAt)
      case 'grant_busy':
      case 'not_configured':
      case 'budget_exhausted':
        throw new ApiError(503, code, `${label} was not reached. Nothing changed. Try again.`)
      default:
        // The request may have arrived, so this must not claim that nothing happened.
        throw new ApiError(
          503,
          'action_unconfirmed',
          `${label} did not confirm this. Check it there before you try again.`,
        )
    }
  }
}

const record = (action: string, provider: Provider) =>
  // No item, title or text: logs hold only which kind of action ran.
  console.log(JSON.stringify({ event: 'action', connection: provider, action }))

export async function runAction(
  env: Env,
  id: string,
  request: { action: string; text?: string | undefined; requestId: string },
): Promise<{ provider: Provider; container: string | null; reply: string | null }> {
  const row = await loadTarget(env, id)
  const provider = row.connection_id
  const target = toTarget(row)
  const action = CONNECTORS[provider].actions.find((entry) => entry.id === request.action && entry.available(target))
  // The state moved since the page was drawn.
  if (!action) throw conflict()
  const text = request.text?.trim() ?? ''
  if (action.input && (!text || text.length > action.input.maxLength)) {
    throw new ApiError(400, 'invalid_request', `Write between 1 and ${action.input.maxLength} characters.`)
  }
  const operations = provider === 'ega' ? [action.operation, 'ega_get_today_plan'] : [action.operation]
  const reply = await withClient(env, provider, operations, (client) =>
    action.run(client, target, { text, requestId: request.requestId }),
  )
  record(action.id, provider)
  return { provider, container: row.container_key, reply }
}

/** Null when the source cannot show more than Qamra already has. */
export async function getContent(env: Env, id: string): Promise<ContentDto | null> {
  const row = await loadTarget(env, id)
  const reader = CONNECTORS[row.connection_id].content
  if (!reader) return null
  return withClient(env, row.connection_id, [reader.operation], (client) => reader.read(client, row.native_key))
}

async function loadAsking(env: Env, id: string): Promise<TargetRow> {
  const row = await loadTarget(env, id)
  if (row.kind !== 'thread') throw notFound()
  return row
}

export async function getQuestion(env: Env, id: string): Promise<QuestionDto | null> {
  const row = await loadAsking(env, id)
  return withClient(env, 't3', ['t3_pending_request'], (client) => readQuestion(client, row.native_key))
}

export async function answer(
  env: Env,
  id: string,
  body: { requestId: string; answers: Record<string, string | string[]> },
): Promise<void> {
  const row = await loadAsking(env, id)
  await withClient(env, 't3', ['t3_pending_request'], (client) =>
    answerQuestion(client, row.native_key, body.requestId, body.answers),
  )
  record('answer', 't3')
}

export async function create(env: Env, body: CreateDto): Promise<Provider> {
  const link = await env.DB.prepare(
    `SELECT l.* FROM project_links l JOIN connections c ON c.id = l.connection_id AND c.auth_state = 'connected'
     WHERE l.id = ?`,
  )
    .bind(body.linkId)
    .first<ProjectLinkRow>()
  const action = link ? CONNECTORS[link.connection_id].create : undefined
  if (!link || !action || action.kind !== body.kind || action.identity !== link.identity_type) throw notFound()
  if (link.connection_id === 'ega') {
    const sync = await env.DB.prepare('SELECT ega_sync_enabled FROM settings WHERE id = 1').first<{ ega_sync_enabled: number }>()
    if (sync?.ega_sync_enabled === 0) {
      throw new ApiError(409, 'ega_sync_off', 'EGA House sync is off. Add the task in Qamra instead.')
    }
  }
  await withClient(env, link.connection_id, [action.operation], (client) =>
    action.run(client, {
      projectKey: link.native_id,
      text: body.text,
      dueDate: body.dueDate ?? null,
      requestId: body.requestId,
    }),
  )
  record(`create_${body.kind}`, link.connection_id)
  return link.connection_id
}

/** Reads the source again at once so the page shows the result, not a guess. */
export async function syncAfterAction(env: Env, provider: Provider, container: string | null): Promise<void> {
  await env.DB.prepare(
    `UPDATE sync_scopes SET next_attempt_at = 0
     WHERE connection_id = ?1 AND scope NOT IN ('contract', 'projects', 'bots')
       AND (target = '' OR target = ?2) AND error_code IS NOT 'rate_limited'`,
  )
    .bind(provider, container)
    .run()
  await runPass(env, provider)
}
