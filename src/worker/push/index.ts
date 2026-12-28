import {
  type ItemRow,
  type PushDispatchRow,
  type PushSubscriptionRow,
  all,
  readSettings,
} from '../../db/rows'
import { REASON_LABEL, SOURCE_LABEL } from '../../domain/labels'
import { aliasFor } from '../../domain/project'
import { isQuietHour, localDate } from '../../domain/time'
import type { Reason } from '../../domain/types'
import type { PushConfigDto, PushSubscriptionDto, PushTestResultDto } from '../../shared/api'
import { type Env, vapidConfig } from '../env'
import { ApiError, invalid, notFound } from '../errors'
import { type PushPayload, decodeBase64Url, sendWebPush } from './webpush'

const MAX_SUBSCRIPTIONS = 12
const MAX_INDIVIDUAL_PER_PASS = 3

export type AttentionCandidate = {
  id: string
  connection_id: ItemRow['connection_id']
  kind: ItemRow['kind']
  native_key: string
  title: string | null
  state: ItemRow['state']
  delivery: ItemRow['delivery']
  reasons: Reason[]
  eff_rank: number
  eff_since: number
}

export function attentionFingerprint(item: {
  state: string
  delivery: string | null
  reasons: readonly Reason[]
}): string {
  const sortedReasons = [...item.reasons].sort().join(',')
  return `${item.state}|${item.delivery ?? ''}|${sortedReasons}`
}

export function selectPushCandidates(
  current: readonly AttentionCandidate[],
  previous: ReadonlyMap<string, string>,
): { toNotify: AttentionCandidate[]; toPrune: string[] } {
  const currentIds = new Set(current.map((item) => item.id))
  const toNotify: AttentionCandidate[] = []
  for (const item of current) {
    const fingerprint = attentionFingerprint(item)
    if (previous.get(item.id) !== fingerprint) {
      toNotify.push(item)
    }
  }
  const toPrune: string[] = []
  for (const itemId of previous.keys()) {
    if (!currentIds.has(itemId)) toPrune.push(itemId)
  }
  return { toNotify, toPrune }
}

export function buildPushNotifications(
  items: readonly AttentionCandidate[],
  totalNeedsMe: number,
  titlePolicy: 'alias' | 'titles',
): PushPayload[] {
  if (items.length === 0) return []

  const formatOne = (item: AttentionCandidate): PushPayload => {
    const title =
      titlePolicy === 'titles' && item.title ? item.title : aliasFor(item.kind, item.native_key)
    const primaryReason = item.reasons[0]
    const reasonText = primaryReason ? REASON_LABEL[primaryReason] : 'Needs you'
    return {
      title,
      body: `${SOURCE_LABEL[item.connection_id]} · ${reasonText}`,
      url: `/?item=${encodeURIComponent(item.id)}`,
      tag: `qamra-item-${item.id}`,
      badgeCount: totalNeedsMe,
    }
  }

  if (items.length <= MAX_INDIVIDUAL_PER_PASS) {
    return items.map(formatOne)
  }

  const top = items.slice(0, 2).map(formatOne)
  const remaining = items.length - 2
  top.push({
    title: 'Qamra',
    body: `${remaining} more ${remaining === 1 ? 'item needs' : 'items need'} you.`,
    url: '/needs-me',
    tag: 'qamra-needs-me-summary',
    badgeCount: totalNeedsMe,
  })
  return top
}

const toDto = (row: PushSubscriptionRow): PushSubscriptionDto => ({
  id: row.id,
  endpoint: row.endpoint,
  label: row.label,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastSentAt: row.last_sent_at,
  lastError: row.last_error,
})

function validateSubscriptionInput(input: { endpoint: string; p256dh: string; auth: string }): void {
  if (!URL.canParse(input.endpoint)) throw invalid('Push endpoint is not a valid URL.')
  const url = new URL(input.endpoint)
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid('Push endpoint must use HTTPS.')
  }
  try {
    const p256dh = decodeBase64Url(input.p256dh)
    const auth = decodeBase64Url(input.auth)
    if (p256dh.length !== 65 || p256dh[0] !== 0x04) {
      throw invalid('Push encryption key is not valid.')
    }
    if (auth.length !== 16) {
      throw invalid('Push auth secret is not valid.')
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw invalid('Push subscription keys are not valid.')
  }
}

async function queryCurrentAttention(
  db: D1Database,
  planningToday: string,
): Promise<AttentionCandidate[]> {
  const OPEN_TASK = "i.kind = 'task' AND i.state IN ('todo','in_progress','review','blocked')"
  const OVERDUE = `(${OPEN_TASK} AND i.due_date < ?1)`
  const EFFECTIVE_RANK = `COALESCE(i.attention_rank, CASE WHEN ${OVERDUE} THEN 4 END)`
  const EFFECTIVE_SINCE = `COALESCE(i.attention_since, CASE WHEN ${OVERDUE} THEN (unixepoch(i.due_date) + 86400) * 1000 END, 0)`
  const NEEDS_OWNER = `i.retired_at IS NULL AND ${EFFECTIVE_RANK} IS NOT NULL
    AND NOT (i.kind = 'incident' AND EXISTS (SELECT 1 FROM items j WHERE j.connection_id = i.connection_id
      AND j.kind = 'job' AND j.native_key = i.parent_key AND j.attention_rank IS NOT NULL AND j.retired_at IS NULL))`

  type Row = Pick<
    ItemRow,
    'id' | 'connection_id' | 'kind' | 'native_key' | 'title' | 'state' | 'delivery' | 'reasons'
  > & {
    eff_rank: number
    eff_since: number
    is_overdue: number
  }

  const rows = await all<Row>(
    db
      .prepare(
        `SELECT i.id, i.connection_id, i.kind, i.native_key, i.title, i.state, i.delivery, i.reasons,
           ${EFFECTIVE_RANK} AS eff_rank, ${EFFECTIVE_SINCE} AS eff_since,
           CASE WHEN ${OVERDUE} THEN 1 ELSE 0 END AS is_overdue
         FROM items i
         JOIN connections c ON c.id = i.connection_id AND c.auth_state = 'connected' AND i.digest <> ''
         WHERE ${NEEDS_OWNER}
         ORDER BY eff_rank ASC, eff_since ASC`,
      )
      .bind(planningToday),
  )

  return rows.map((row) => {
    const reasons = JSON.parse(row.reasons) as Reason[]
    if (row.is_overdue === 1 && !reasons.includes('overdue')) {
      reasons.push('overdue')
    }
    return {
      id: row.id,
      connection_id: row.connection_id,
      kind: row.kind,
      native_key: row.native_key,
      title: row.title,
      state: row.state,
      delivery: row.delivery,
      reasons,
      eff_rank: row.eff_rank,
      eff_since: row.eff_since,
    }
  })
}

export async function getPushConfig(env: Env): Promise<PushConfigDto> {
  const keys = vapidConfig(env)
  const rows = await all<PushSubscriptionRow>(
    env.DB.prepare('SELECT * FROM push_subscriptions ORDER BY updated_at DESC'),
  )
  return {
    configured: keys !== null,
    publicKey: keys?.publicKey ?? null,
    subscriptions: rows.map(toDto),
  }
}

export async function savePushSubscription(
  env: Env,
  input: { endpoint: string; p256dh: string; auth: string; label: string },
): Promise<PushSubscriptionDto> {
  if (!vapidConfig(env)) {
    throw new ApiError(503, 'push_not_configured', 'Push notifications are not configured on the server.')
  }
  validateSubscriptionInput(input)
  const now = Date.now()
  const existing = await all<{ id: string; endpoint: string }>(
    env.DB.prepare('SELECT id, endpoint FROM push_subscriptions'),
  )
  const hadNone = existing.length === 0
  const sameEndpoint = existing.find((row) => row.endpoint === input.endpoint)
  if (!sameEndpoint && existing.length >= MAX_SUBSCRIPTIONS) {
    throw invalid('Remove an older device before adding another one.')
  }

  const id = sameEndpoint?.id ?? `ps_${crypto.randomUUID()}`
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, label, created_at, updated_at, last_error)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL)
       ON CONFLICT (endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         label = excluded.label,
         updated_at = excluded.updated_at,
         last_error = NULL`,
    ).bind(id, input.endpoint, input.p256dh, input.auth, input.label, now),
  ]

  // Seed current Needs me items when adding the first device so existing items do not spam immediately.
  if (hadNone) {
    const settings = await readSettings(env.DB)
    const current = await queryCurrentAttention(env.DB, localDate(now, settings.planning_zone))
    for (const item of current) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO push_dispatches (item_id, fingerprint, notified_at)
           VALUES (?1, ?2, ?3)
           ON CONFLICT (item_id) DO UPDATE SET fingerprint = excluded.fingerprint, notified_at = excluded.notified_at`,
        ).bind(item.id, attentionFingerprint(item), now),
      )
    }
  }

  await env.DB.batch(statements)
  const saved = await env.DB.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
    .bind(input.endpoint)
    .first<PushSubscriptionRow>()
  if (!saved) throw new Error('push_subscription_not_saved')
  return toDto(saved)
}

export async function deletePushSubscription(env: Env, id: string): Promise<void> {
  const result = await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(id).run()
  if (!result.meta.changes) throw notFound()
}

export async function deletePushSubscriptionByEndpoint(env: Env, endpoint: string): Promise<void> {
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).run()
}

export function shouldRecordDispatches(
  result: PushTestResultDto,
  subscriptionCount: number,
): boolean {
  return result.sent > 0 || result.removed >= subscriptionCount
}

export async function deliverToSubscriptions(
  env: Env,
  subscriptions: readonly PushSubscriptionRow[],
  payloads: readonly PushPayload[],
  ttl: number,
  fetcher?: typeof fetch,
): Promise<PushTestResultDto> {
  const keys = vapidConfig(env)
  if (!keys) {
    throw new ApiError(503, 'push_not_configured', 'Push notifications are not configured on the server.')
  }
  const now = Date.now()
  let sent = 0
  let failed = 0
  let removed = 0
  const statements: D1PreparedStatement[] = []

  for (const sub of subscriptions) {
    let subExpired = false
    let subError: string | null = null
    let subSucceeded = false

    for (const payload of payloads) {
      const result = await sendWebPush(sub, payload, keys, { ttl, urgency: 'high', ...(fetcher ? { fetcher } : {}) })
      if (result.ok) {
        sent += 1
        subSucceeded = true
      } else if (result.expired) {
        subExpired = true
        removed += 1
        break
      } else {
        failed += 1
        subError = result.error
      }
    }

    if (subExpired) {
      statements.push(env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id))
    } else if (subSucceeded && !subError) {
      statements.push(
        env.DB.prepare('UPDATE push_subscriptions SET last_sent_at = ?1, last_error = NULL WHERE id = ?2').bind(
          now,
          sub.id,
        ),
      )
    } else if (subError) {
      statements.push(
        env.DB.prepare('UPDATE push_subscriptions SET last_error = ?1 WHERE id = ?2').bind(subError, sub.id),
      )
    }
  }

  if (statements.length > 0) await env.DB.batch(statements)
  return { sent, failed, removed }
}

export async function sendTestPush(env: Env, subscriptionId?: string): Promise<PushTestResultDto> {
  if (!vapidConfig(env)) {
    throw new ApiError(503, 'push_not_configured', 'Push notifications are not configured on the server.')
  }
  const subscriptions = subscriptionId
    ? await all<PushSubscriptionRow>(
        env.DB.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(subscriptionId),
      )
    : await all<PushSubscriptionRow>(env.DB.prepare('SELECT * FROM push_subscriptions'))

  if (subscriptions.length === 0) {
    throw invalid('No subscribed device to test.')
  }

  const payload: PushPayload = {
    title: 'Qamra',
    body: 'Notifications are active on this device.',
    url: '/settings',
    tag: 'qamra-test',
  }
  return deliverToSubscriptions(env, subscriptions, [payload], 300)
}

/**
 * Called at the end of a sync pass. Fast-exits with minimal D1 reads when
 * push is not configured, no device is subscribed, or quiet hours are active.
 */
export async function dispatchPushNotifications(env: Env): Promise<void> {
  if (!vapidConfig(env)) return

  const subscriptions = await all<PushSubscriptionRow>(env.DB.prepare('SELECT * FROM push_subscriptions'))
  if (subscriptions.length === 0) return

  const now = Date.now()
  const settings = await readSettings(env.DB)
  if (isQuietHour(now, settings.owner_zone, settings.quiet_hours_start, settings.quiet_hours_end)) {
    return
  }

  const planningToday = localDate(now, settings.planning_zone)
  const [current, dispatchRows] = await Promise.all([
    queryCurrentAttention(env.DB, planningToday),
    all<PushDispatchRow>(env.DB.prepare('SELECT * FROM push_dispatches')),
  ])

  const previous = new Map(dispatchRows.map((row) => [row.item_id, row.fingerprint]))
  const { toNotify, toPrune } = selectPushCandidates(current, previous)

  const stateStatements: D1PreparedStatement[] = []
  for (const itemId of toPrune) {
    stateStatements.push(env.DB.prepare('DELETE FROM push_dispatches WHERE item_id = ?').bind(itemId))
  }

  if (toNotify.length > 0) {
    const payloads = buildPushNotifications(toNotify, current.length, settings.title_policy)
    const delivery = await deliverToSubscriptions(env, subscriptions, payloads, 86_400)
    // Only mark items dispatched when at least one device received them (or no live devices remain).
    // Transient failures stay unrecorded so the next cron pass retries them.
    if (shouldRecordDispatches(delivery, subscriptions.length)) {
      for (const item of toNotify) {
        stateStatements.push(
          env.DB.prepare(
            `INSERT INTO push_dispatches (item_id, fingerprint, notified_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT (item_id) DO UPDATE SET fingerprint = excluded.fingerprint, notified_at = excluded.notified_at`,
          ).bind(item.id, attentionFingerprint(item), now),
        )
      }
    }
  }

  if (stateStatements.length > 0) {
    await env.DB.batch(stateStatements)
  }
}
