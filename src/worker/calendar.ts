import { ConnectorError, toFailure } from '../connectors/errors'
import {
  type CalendarEvent, type CalendarGrant, type CalendarList, GoogleCalendar, type IssuedCalendarGrant,
  asRemote, authorizeUrl, calendarGrant, exchangeCode, isGone, refreshCalendarGrant, revokeCalendarGrant,
} from '../connectors/google/calendar'
import { Budget } from '../connectors/http'
import { base64url } from '../connectors/oauth'
import { all, bumpRevision, readSettings } from '../db/rows'
import { SYNC_AHEAD_DAYS, SYNC_BACK_DAYS, type SyncOp, type SyncTask, type TaskLink, eventTitle, planSync } from '../domain/calendar'
import { addDays, localDate } from '../domain/time'
import { open, seal, sha256 } from './crypto'
import type { Env } from './env'
import { projectGuard, projectGuardFailed } from './project-guard'
import { LIVE_TASKS } from './task-views'

/** The only module that reads or writes the calendar tables. */

const SESSION_MS = 10 * 60_000
const LEASE_MS = 60_000
const INTERVAL_MS = 5 * 60_000
const CALENDAR_LIST_MS = 6 * 3_600_000
const REFRESH_MARGIN_MS = 90_000
/** One pass has its own cron invocation: 50 outbound requests and 10 ms CPU on the free plan. */
const LIMITS = { calls: 40, bytes: 6_000_000, wallMs: 45_000, callMs: 8_000, writes: 12, moves: 4, together: 4, adopts: 200, calendars: 2, pages: 5, shown: 6 } as const
const GRANT_CONTEXT = 'calendar:grant'

type StoredCalendar = { id: string; name: string; shown: boolean; syncedAt: number }
export type AccountRow = {
  state: 'disconnected' | 'connected' | 'expired'
  ciphertext: string | null; nonce: string | null; key_version: number | null; expires_at: number | null
  pending_hash: string | null; pending_owner_hash: string | null; pending_ciphertext: string | null
  pending_nonce: string | null; pending_key_version: number | null; pending_expires_at: number | null; completing_hash: string | null
  calendars: string; calendars_at: number; task_calendar_id: string | null
  last_success_at: number | null; error_code: string | null; failures: number
  next_attempt_at: number; lease_token: string | null; lease_until: number
  epoch: number; event_tag: string
}

export const readAccount = async (db: D1Database): Promise<AccountRow> => {
  const row = await db.prepare('SELECT * FROM calendar_account WHERE id = 1').first<AccountRow>()
  if (!row) throw new Error('calendar_account_missing')
  return row
}
export const storedCalendars = (row: Pick<AccountRow, 'calendars'>) => JSON.parse(row.calendars) as StoredCalendar[]

const clientOf = (env: Env) =>
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GRANT_KEYS && env.APP_ORIGIN
    ? { id: env.GOOGLE_CLIENT_ID.trim(), secret: env.GOOGLE_CLIENT_SECRET.trim() }
    : null
export const calendarConfigured = (env: Env) => clientOf(env) !== null
function requireClient(env: Env) {
  const client = clientOf(env)
  if (!client) throw new ConnectorError('not_configured')
  return client
}
const callbackUrl = (env: Env) => env.APP_ORIGIN + '/api/oauth/google/callback'
const newBudget = () => new Budget(LIMITS.calls, LIMITS.bytes, Date.now() + LIMITS.wallMs, LIMITS.callMs)

// ------------------------------------------------------------------- sign-in

export async function connectCalendar(env: Env, subject: string): Promise<string> {
  const client = requireClient(env)
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const hash = await sha256(state)
  const { url, verifier } = await authorizeUrl(client, callbackUrl(env), state)
  const sealed = await seal(env.GRANT_KEYS ?? '', 'calendar:pending:' + hash, { verifier })
  await env.DB.prepare(
    `UPDATE calendar_account SET pending_hash = ?1, pending_owner_hash = ?2, pending_ciphertext = ?3,
       pending_nonce = ?4, pending_key_version = ?5, pending_expires_at = ?6, completing_hash = NULL WHERE id = 1`,
  ).bind(hash, await sha256(subject), sealed.ciphertext, sealed.nonce, sealed.key_version, Date.now() + SESSION_MS).run()
  return url
}

/** The state is used up before Google's token endpoint is contacted. */
export async function completeCalendarCallback(env: Env, subject: string, query: URLSearchParams): Promise<void> {
  const client = requireClient(env)
  const db = env.DB
  const state = query.get('state')
  if (!state || state.length > 200) throw new ConnectorError('forbidden')
  const hash = await sha256(state)
  const row = await readAccount(db)
  const used = await db.prepare(
    `UPDATE calendar_account SET pending_hash = NULL, pending_owner_hash = NULL, pending_ciphertext = NULL,
       pending_nonce = NULL, pending_key_version = NULL, pending_expires_at = NULL, completing_hash = ?1
     WHERE id = 1 AND pending_hash = ?1 RETURNING id`,
  ).bind(hash).first()
  if (!used || row.pending_hash !== hash || (row.pending_expires_at ?? 0) <= Date.now() || row.pending_owner_hash !== (await sha256(subject))) {
    throw new ConnectorError('forbidden')
  }
  const code = query.get('code')
  if (query.has('error') || !code) throw new ConnectorError('forbidden')
  const pending = (await open(env.GRANT_KEYS ?? '', 'calendar:pending:' + hash, {
    ciphertext: row.pending_ciphertext ?? '', nonce: row.pending_nonce ?? '', key_version: row.pending_key_version ?? 0,
  })) as { verifier: string }
  const issued = await exchangeCode(client, { code, verifier: pending.verifier, redirectUri: callbackUrl(env), issuer: query.get('iss') })

  // Nothing is stored until Google has answered with this account's calendars.
  const settings = await readSettings(db)
  const google = new GoogleCalendar(issued.grant.accessToken, newBudget(), { zone: settings.planning_zone, origin: env.APP_ORIGIN ?? '', tag: row.event_tag })
  const listed = await google.calendars().finally(() => google.close())
  const calendars = mergeCalendars(storedCalendars(row), listed)
  const kept = calendars.find(({ id }) => id === row.task_calendar_id) ?? calendars.find(isQamra)
  const statements = [
    projectGuard(db, 'EXISTS(SELECT 1 FROM calendar_account WHERE id = 1 AND completing_hash = ?)', [hash]),
    db.prepare(
      `UPDATE calendar_account SET state = 'connected', calendars = ?1, calendars_at = ?2, task_calendar_id = ?3,
         error_code = NULL, failures = 0, next_attempt_at = 0, completing_hash = NULL, epoch = epoch + 1 WHERE id = 1`,
    ).bind(JSON.stringify(calendars), Date.now(), kept?.id ?? null),
    await grantStatement(env, issued),
    bumpRevision(db),
  ]
  try {
    await db.batch(statements)
  } catch (error) {
    if (!projectGuardFailed(error)) throw error
    // Disconnected, or started again, while Google was answering.
    if ((await readAccount(db)).state === 'disconnected') await revokeCalendarGrant(issued.grant)
    throw new ConnectorError('forbidden')
  }
}

const isQamra = (calendar: { name: string }) => calendar.name.trim().toLowerCase() === 'qamra'

async function grantStatement(env: Env, issued: IssuedCalendarGrant) {
  const sealed = await seal(env.GRANT_KEYS ?? '', GRANT_CONTEXT, issued.grant)
  return env.DB.prepare('UPDATE calendar_account SET ciphertext = ?1, nonce = ?2, key_version = ?3, expires_at = ?4 WHERE id = 1')
    .bind(sealed.ciphertext, sealed.nonce, sealed.key_version, issued.expiresAt)
}

async function readGrant(env: Env, row: AccountRow): Promise<CalendarGrant> {
  if (!row.ciphertext || !row.nonce || row.key_version === null) throw new ConnectorError('unauthorized')
  return calendarGrant.parse(await open(env.GRANT_KEYS ?? '', GRANT_CONTEXT, { ciphertext: row.ciphertext, nonce: row.nonce, key_version: row.key_version }))
}

/** Google's own holiday and birthday calendars start hidden. Only a complete list proves that a calendar is gone. */
function mergeCalendars(before: StoredCalendar[], { calendars: listed, complete }: CalendarList): StoredCalendar[] {
  const known = new Map(before.map((calendar) => [calendar.id, calendar]))
  const found = new Set(listed.map(({ id }) => id))
  const unlisted = complete ? [] : before.filter(({ id }) => !found.has(id))
  let room = LIMITS.shown - unlisted.filter(({ shown }) => shown).length - listed.filter(({ id }) => known.get(id)?.shown).length
  return listed.map(({ id, name }): StoredCalendar => {
    const old = known.get(id)
    if (old) return { ...old, name }
    const shown = !id.endsWith('@group.v.calendar.google.com') && room > 0
    if (shown) room -= 1
    return { id, name, shown, syncedAt: 0 }
  }).concat(unlisted)
}

/** Local access ends first. Events already in Google stay there. */
export async function disconnectCalendar(env: Env): Promise<{ revokedAtSource: boolean }> {
  const db = env.DB
  let grant: CalendarGrant | null = null
  try {
    grant = await readGrant(env, await readAccount(db))
  } catch {
    // A missing or unreadable grant must not stop the owner from disconnecting.
  }
  await db.batch([
    db.prepare(
      `UPDATE calendar_account SET state = 'disconnected', ciphertext = NULL, nonce = NULL, key_version = NULL, expires_at = NULL,
         pending_hash = NULL, pending_owner_hash = NULL, pending_ciphertext = NULL, pending_nonce = NULL,
         pending_key_version = NULL, pending_expires_at = NULL, completing_hash = NULL, epoch = epoch + 1, calendars = '[]', calendars_at = 0, task_calendar_id = NULL,
         last_success_at = NULL, error_code = NULL, failures = 0, lease_token = NULL, lease_until = 0 WHERE id = 1`,
    ),
    db.prepare('DELETE FROM calendar_events'),
    db.prepare('DELETE FROM calendar_task_links'),
    bumpRevision(db),
  ])
  return { revokedAtSource: grant ? await revokeCalendarGrant(grant) : false }
}

// ------------------------------------------------------------------- choices

export async function chooseCalendars(env: Env, input: { shownIds?: string[] | undefined; taskCalendarId?: string | null | undefined }): Promise<'ok' | 'unknown' | 'too_many'> {
  const db = env.DB
  const row = await readAccount(db)
  const calendars = storedCalendars(row)
  const ids = new Set(calendars.map(({ id }) => id))
  if (input.shownIds && input.shownIds.length > LIMITS.shown) return 'too_many'
  if (input.shownIds?.some((id) => !ids.has(id)) || (input.taskCalendarId && !ids.has(input.taskCalendarId))) return 'unknown'
  const shown = input.shownIds ? new Set(input.shownIds) : null
  const next = calendars.map((calendar) => (shown ? { ...calendar, shown: shown.has(calendar.id), syncedAt: shown.has(calendar.id) && !calendar.shown ? 0 : calendar.syncedAt } : calendar))
  const taskCalendarId = input.taskCalendarId === undefined ? row.task_calendar_id : input.taskCalendarId
  await db.batch([
    // A pass that started with the old choice finishes its writes alone, but may not store what it read.
    db.prepare('UPDATE calendar_account SET calendars = ?1, task_calendar_id = ?2, next_attempt_at = 0, epoch = epoch + 1 WHERE id = 1')
      .bind(JSON.stringify(next), taskCalendarId),
    db.prepare('DELETE FROM calendar_events WHERE calendar_id NOT IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify([...next.filter((calendar) => calendar.shown).map(({ id }) => id), ...(taskCalendarId ? [taskCalendarId] : [])])),
    bumpRevision(db),
  ])
  return 'ok'
}

/** Asks for a pass soon. Costs one row, so every task change may call it. */
export const requestCalendarSync = (db: D1Database) =>
  db.prepare("UPDATE calendar_account SET next_attempt_at = 0 WHERE id = 1 AND state = 'connected' AND next_attempt_at > 0 AND failures = 0").run()

// --------------------------------------------------------------------- a pass

export async function syncCalendar(env: Env, options: { now?: boolean } = {}): Promise<'idle' | 'ok' | 'failed'> {
  const db = env.DB
  if (!clientOf(env)) return 'idle'
  const startedAt = Date.now()
  const token = crypto.randomUUID()
  const row = await db.prepare(
    `UPDATE calendar_account SET lease_token = ?1, lease_until = ?2, next_attempt_at = ?3
     WHERE id = 1 AND state = 'connected' AND lease_until < ?4 AND (?5 = 1 OR next_attempt_at <= ?4) RETURNING *`,
  ).bind(token, startedAt + LEASE_MS, startedAt + INTERVAL_MS, startedAt, options.now ? 1 : 0).first<AccountRow>()
  if (!row) return 'idle'
  let failure: ConnectorError | null = null
  let report = { written: 0, moved: 0, failed: 0, more: false }
  try {
    report = await runPass(env, row, token, options.now ?? false)
    if (report.failed) failure = new ConnectorError('tool_error')
  } catch (error) {
    failure = projectGuardFailed(error) ? new ConnectorError('lease_lost') : toFailure(error)
    if (failure.code !== 'lease_lost') await recordFailure(db, row, token, failure)
    // A choice changed meanwhile: start over with it on the next tick.
    else await db.prepare('UPDATE calendar_account SET lease_token = NULL, lease_until = 0, next_attempt_at = 0 WHERE id = 1 AND lease_token = ?1').bind(token).run()
  }
  // Counts only. Calendar names and titles never reach the log.
  console.log(JSON.stringify({ event: 'calendar_sync', outcome: failure?.code ?? 'ok', detail: failure?.detail, duration_ms: Date.now() - startedAt, ...report }))
  return failure ? 'failed' : 'ok'
}

async function recordFailure(db: D1Database, row: AccountRow, token: string, failure: ConnectorError) {
  const now = Date.now()
  // Google can end an access token early. A new one on the next pass settles whether the sign-in still holds.
  const expired = failure.code === 'unauthorized' && isExpiring(row)
  const wait = failure.code === 'rate_limited' ? Math.max(0, (failure.retryAt ?? 0) - now) : Math.min(60_000 * 2 ** row.failures, 3_600_000)
  await db.batch([
    db.prepare(
      `UPDATE calendar_account SET error_code = ?1, failures = failures + 1, next_attempt_at = ?2, lease_token = NULL, lease_until = 0,
         state = CASE WHEN ?4 = 1 THEN 'expired' ELSE state END, expires_at = CASE WHEN ?1 = 'unauthorized' THEN 0 ELSE expires_at END
       WHERE id = 1 AND lease_token = ?3`,
    ).bind(failure.code, now + Math.max(60_000, wait), token, expired ? 1 : 0),
    bumpRevision(db),
  ])
}

const isExpiring = (row: AccountRow) => (row.expires_at ?? 0) - REFRESH_MARGIN_MS <= Date.now()

const leaseGuard = (db: D1Database, token: string) =>
  projectGuard(db, 'EXISTS(SELECT 1 FROM calendar_account WHERE id = 1 AND lease_token = ?)', [token])

/** Also fails once the owner changed a choice, signed in again or hid titles. */
const choiceGuard = (db: D1Database, token: string, epoch: number) =>
  projectGuard(db, 'EXISTS(SELECT 1 FROM calendar_account WHERE id = 1 AND lease_token = ? AND epoch = ?)', [token, epoch])

/** The lease means one pass at a time renews the token. */
async function usableGrant(env: Env, row: AccountRow, token: string): Promise<CalendarGrant> {
  const client = requireClient(env)
  const grant = await readGrant(env, row)
  if (!isExpiring(row)) return grant
  const issued = await refreshCalendarGrant(client, grant)
  await env.DB.batch([choiceGuard(env.DB, token, row.epoch), await grantStatement(env, issued)])
  return issued.grant
}

async function runPass(env: Env, row: AccountRow, token: string, asked: boolean) {
  const db = env.DB
  const settings = await readSettings(db)
  const zone = settings.planning_zone
  const today = localDate(Date.now(), zone)
  const from = addDays(today, -SYNC_BACK_DAYS)
  const to = addDays(today, SYNC_AHEAD_DAYS + 1)
  const grant = await usableGrant(env, row, token)
  const google = new GoogleCalendar(grant.accessToken, newBudget(), { zone, origin: env.APP_ORIGIN ?? '', tag: row.event_tag })
  try {
    let calendars = storedCalendars(row)
    // Also when asked, to find a calendar just made, and after a failure: a calendar deleted in Google is the likely reason.
    const listed = asked || row.calendars_at + CALENDAR_LIST_MS <= Date.now() || row.failures > 0 ? await google.calendars() : null
    if (listed) calendars = mergeCalendars(calendars, listed)
    const report = { written: 0, moved: 0, failed: 0, more: false }
    const known = new Set(storedCalendars(row).map(({ id }) => id))
    // A new calendar named Qamra is taken at once. One the owner has already passed over is not.
    const taskCalendar = (row.task_calendar_id === null
      ? calendars.find((calendar) => !known.has(calendar.id) && isQamra(calendar))
      : calendars.find(({ id }) => id === row.task_calendar_id))?.id ?? null
    const cached: { calendarId: string; events: CalendarEvent[]; complete: boolean }[] = []
    const shown = new Set(calendars.filter((calendar) => calendar.shown).map(({ id }) => id))

    const hasLinks = taskCalendar !== null || (await db.prepare('SELECT 1 FROM calendar_task_links LIMIT 1').first()) !== null
    let problem: string | null = null
    if (hasLinks) {
      const remote = taskCalendar ? await google.events(taskCalendar, from, to, LIMITS.pages) : { events: [], complete: true }
      await syncTasks({ db, google, token, today, taskCalendar, ...remote, report })
      // Said out loud, because nothing new is written while the list is cut short.
      if (!remote.complete) problem = 'too_many_events'
      // A task is already in Qamra's lists. Here it appears only once it has an hour.
      if (taskCalendar) cached.push({ calendarId: taskCalendar, complete: remote.complete, events: remote.events.filter((event) => (event.taskId ? !event.allDay : shown.has(taskCalendar))) })
    }

    const due = calendars.filter((calendar) => calendar.shown && calendar.id !== taskCalendar).sort((a, b) => a.syncedAt - b.syncedAt).slice(0, LIMITS.calendars)
    for (const calendar of due) cached.push({ calendarId: calendar.id, ...(await google.events(calendar.id, from, to, LIMITS.pages)) })
    const syncedAt = new Map(due.map(({ id }) => [id, Date.now()]))
    calendars = calendars.map((calendar) => ({ ...calendar, syncedAt: syncedAt.get(calendar.id) ?? calendar.syncedAt }))

    const changes = await cacheStatements(db, cached, settings.title_policy === 'titles', from)
    const lost = listed ? storedCalendars(row).filter(({ id }) => !calendars.some((calendar) => calendar.id === id)).map(({ id }) => id) : []
    if (lost.length) changes.push(db.prepare('DELETE FROM calendar_events WHERE calendar_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(lost)))
    if (report.failed) problem = 'tool_error'
    const waiting = calendars.some((calendar) => calendar.shown && calendar.id !== taskCalendar && calendar.syncedAt === 0)
    await db.batch([
      choiceGuard(db, token, row.epoch),
      ...changes,
      db.prepare(
        `UPDATE calendar_account SET calendars = ?1, calendars_at = CASE WHEN ?2 = 1 THEN ?3 ELSE calendars_at END, last_success_at = ?3,
           error_code = ?4, failures = 0, task_calendar_id = ?6, next_attempt_at = CASE WHEN ?5 = 1 THEN 0 ELSE next_attempt_at END,
           lease_token = NULL, lease_until = 0 WHERE id = 1`,
      ).bind(JSON.stringify(calendars), listed ? 1 : 0, Date.now(), problem, (report.more && !report.failed) || waiting ? 1 : 0, taskCalendar),
      // The pages poll this number, so it moves only when they would show something else.
      ...(changes.length || report.moved || row.last_success_at === null || row.error_code !== problem || listed ? [bumpRevision(db)] : []),
    ])
    return report
  } finally {
    await google.close()
  }
}

async function cacheStatements(db: D1Database, read: { calendarId: string; events: CalendarEvent[]; complete: boolean }[], titles: boolean, from: string): Promise<D1PreparedStatement[]> {
  type Row = { calendar_id: string; event_id: string; title: string | null; all_day: number; starts_at: number | null; ends_at: number | null; first_date: string; last_date: string; url: string | null; task_id: string | null }
  if (read.length === 0) return []
  const ids = JSON.stringify(read.map(({ calendarId }) => calendarId))
  const before = new Map((await all<Row>(db.prepare(
    `SELECT calendar_id, event_id, title, all_day, starts_at, ends_at, first_date, last_date, url, task_id
     FROM calendar_events WHERE calendar_id IN (SELECT value FROM json_each(?1))`,
  ).bind(ids))).map((row) => [JSON.stringify([row.calendar_id, row.event_id]), row]))
  const changed: Row[] = []
  const gone: [string, string][] = []
  for (const { calendarId, events, complete } of read) {
    const seen = new Set<string>()
    for (const event of events) {
      const key = JSON.stringify([calendarId, event.id])
      seen.add(key)
      const next: Row = {
        calendar_id: calendarId, event_id: event.id, title: titles ? event.title : null, all_day: event.allDay ? 1 : 0,
        starts_at: event.startsAt, ends_at: event.endsAt, first_date: event.firstDate, last_date: event.lastDate, url: event.url, task_id: event.taskId,
      }
      const old = before.get(key)
      if (!old || (Object.keys(next) as (keyof Row)[]).some((name) => old[name] !== next[name])) changed.push(next)
    }
    for (const [key, old] of before) {
      if (old.calendar_id === calendarId && !seen.has(key) && (complete || old.last_date < from)) gone.push([calendarId, old.event_id])
    }
  }
  const out: D1PreparedStatement[] = []
  if (changed.length) out.push(db.prepare(
    `INSERT INTO calendar_events (calendar_id, event_id, title, all_day, starts_at, ends_at, first_date, last_date, url, task_id)
     SELECT value ->> 'calendar_id', value ->> 'event_id', value ->> 'title', value ->> 'all_day', value ->> 'starts_at', value ->> 'ends_at',
       value ->> 'first_date', value ->> 'last_date', value ->> 'url', value ->> 'task_id' FROM json_each(?1) WHERE true
     ON CONFLICT (calendar_id, event_id) DO UPDATE SET title = excluded.title, all_day = excluded.all_day, starts_at = excluded.starts_at,
       ends_at = excluded.ends_at, first_date = excluded.first_date, last_date = excluded.last_date, url = excluded.url, task_id = excluded.task_id`,
  ).bind(JSON.stringify(changed)))
  if (gone.length) out.push(db.prepare(
    `DELETE FROM calendar_events WHERE (calendar_id, event_id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(?1))`,
  ).bind(JSON.stringify(gone)))
  return out
}

// ---------------------------------------------------------------------- tasks

type LinkRow = { task_id: string; calendar_id: string; event_id: string | null; event_date: string; event_title: string; removed: number }

async function syncTasks(input: {
  db: D1Database; google: GoogleCalendar; token: string; today: string; taskCalendar: string | null
  events: CalendarEvent[]; complete: boolean
  report: { written: number; moved: number; failed: number; more: boolean }
}) {
  const { db, google, token, today, taskCalendar, report } = input
  const day = 'COALESCE(t.planned_for_date, t.due_date, t.start_date)'
  const [taskRows, linkRows] = await Promise.all([
    all<{ id: string; title: string; revision: number; status: string; day: string | null; live: number }>(db.prepare(
      `SELECT t.id, t.title, t.revision, t.status, ${day} AS day,
         (${LIVE_TASKS} AND t.someday = 0 AND t.status <> 'canceled') AS live
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.id IN (SELECT task_id FROM calendar_task_links)
         OR (${LIVE_TASKS} AND t.someday = 0 AND t.status NOT IN ('done', 'canceled') AND ${day} BETWEEN ?1 AND ?2)
       ORDER BY day, t.id`,
    ).bind(today, addDays(today, SYNC_AHEAD_DAYS))),
    all<LinkRow>(db.prepare('SELECT * FROM calendar_task_links')),
  ])
  const tasks: SyncTask[] = taskRows.map((row) => ({ id: row.id, title: row.title, revision: row.revision, done: row.status === 'done', day: row.day, live: row.live === 1 }))
  const links: TaskLink[] = linkRows.map((row) => ({ taskId: row.task_id, calendarId: row.calendar_id, eventId: row.event_id, eventDate: row.event_date, eventTitle: row.event_title, removed: row.removed === 1 }))
  const ops = planSync({
    today, tasks, complete: input.complete, remote: input.events.map(asRemote),
    // No calendar for tasks means every link belongs to one that is no longer chosen.
    links, calendarId: taskCalendar ?? '',
  }).filter((op) => taskCalendar !== null || op.kind === 'delete' || op.kind === 'recover' || op.kind === 'forget')

  const free = ops.filter((op) => op.kind === 'adopt' || op.kind === 'forget').slice(0, LIMITS.adopts)
  const calls = ops.filter((op) => op.kind !== 'adopt' && op.kind !== 'forget')
  let moves = 0
  const batch = calls.filter((op) => op.kind !== 'move' || (moves += 1) <= LIMITS.moves).slice(0, LIMITS.writes)
  report.more = calls.length > batch.length
  const now = Date.now()
  const calendarId = taskCalendar ?? ''
  type Save = { taskId: string; eventId: string | null; date: string; title: string }
  const store = (saved: Save[], forgotten: string[], removed: string[]) => [
    ...(saved.length ? [db.prepare(
      `INSERT INTO calendar_task_links (task_id, calendar_id, event_id, event_date, event_title, removed, updated_at)
       SELECT value ->> 'taskId', ?2, value ->> 'eventId', value ->> 'date', value ->> 'title', 0, ?3 FROM json_each(?1) WHERE true
       ON CONFLICT (task_id) DO UPDATE SET calendar_id = excluded.calendar_id, event_id = excluded.event_id, event_date = excluded.event_date,
         event_title = excluded.event_title, removed = 0, updated_at = excluded.updated_at`,
    ).bind(JSON.stringify(saved), calendarId, now)] : []),
    ...(forgotten.length ? [db.prepare('DELETE FROM calendar_task_links WHERE task_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(forgotten))] : []),
    ...(removed.length ? [db.prepare('UPDATE calendar_task_links SET removed = 1, updated_at = ?2 WHERE task_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(removed), now)] : []),
  ]

  // Written down before Google is asked. If the answer is lost, the next pass finds the event instead of making a second one.
  const creates = batch.filter((op) => op.kind === 'create').map(({ taskId, date, title }) => ({ taskId, date, title, eventId: null }))
  if (creates.length) await db.batch([leaseGuard(db, token), ...store(creates, [], [])])

  const saved: Save[] = free.filter((op) => op.kind === 'adopt')
  const forgotten = free.filter((op) => op.kind === 'forget').map(({ taskId }) => taskId)
  const removed: string[] = []
  let fatal: unknown = null
  for (let at = 0; at < batch.length && !fatal; at += LIMITS.together) {
    for (const result of await Promise.allSettled(batch.slice(at, at + LIMITS.together).map((op) => apply(op)))) {
      if (result.status === 'fulfilled') continue
      if (result.reason instanceof ConnectorError && result.reason.code === 'tool_error') report.failed += 1
      else fatal ??= result.reason
    }
  }
  // What did happen is stored even when another write failed.
  const statements = store(saved, forgotten, removed)
  if (statements.length) await db.batch([leaseGuard(db, token), ...statements])
  if (fatal) throw fatal

  async function apply(op: SyncOp): Promise<void> {
    switch (op.kind) {
      case 'create': {
        const id = await google.create(calendarId, { id: op.taskId, title: op.title, date: op.date })
        report.written += 1
        saved.push({ taskId: op.taskId, eventId: id, date: op.date, title: op.title })
        return
      }
      case 'update': {
        await google.update(calendarId, op.eventId, {
          ...(op.changes.title ? { title: op.title } : {}), ...(op.changes.date ? { date: op.date } : {}), time: op.time,
        })
        report.written += 1
        saved.push({ taskId: op.taskId, eventId: op.eventId, date: op.date, title: op.title })
        return
      }
      case 'delete':
        await google.remove(op.calendarId, op.eventId)
        report.written += 1
        forgotten.push(op.taskId)
        return
      case 'check': {
        const event = await google.event(calendarId, op.eventId)
        if (!event) {
          removed.push(op.taskId)
          return
        }
        const task = tasks.find(({ id }) => id === op.taskId)
        const link = links.find(({ taskId }) => taskId === op.taskId)
        if (!task || !link || task.day === null) return
        const planned = task.done || task.day === link.eventDate ? null : task.day
        if (!task.done && planned === null) {
          // Moved further than one pass reads. The task follows here too.
          if (event.firstDate !== link.eventDate) await moveTask(op.taskId, task.revision, event.firstDate)
          return
        }
        // Finished, or moved on both sides. Qamra wins, as it does for events in the list.
        const title = eventTitle(task)
        if (planned || title !== link.eventTitle) {
          await google.update(calendarId, op.eventId, { ...(title === link.eventTitle ? {} : { title }), ...(planned ? { date: planned } : {}), time: event.time })
          report.written += 1
        }
        saved.push({ taskId: op.taskId, eventId: op.eventId, date: planned ?? event.firstDate, title })
        return
      }
      case 'recover': {
        try {
          const { events } = await google.events(op.calendarId, op.date, addDays(op.date, 1), 1)
          const event = events.find(({ taskId }) => taskId === op.taskId)
          if (event) {
            await google.remove(op.calendarId, event.id)
            report.written += 1
          }
        } catch (error) {
          // The old calendar itself is gone.
          if (!isGone(error)) throw error
        }
        forgotten.push(op.taskId)
        return
      }
      case 'move':
        await moveTask(op.taskId, op.revision, op.date)
        return
      default:
    }
  }

  async function moveTask(taskId: string, revision: number, date: string): Promise<void> {
    try {
      await db.batch([
        leaseGuard(db, token),
        projectGuard(db, 'EXISTS(SELECT 1 FROM tasks WHERE id = ? AND revision = ?)', [taskId, revision]),
        db.prepare(
          `UPDATE tasks SET planned_for_date = ?1, today_pick_rank = CASE WHEN today_pick_date IS ?1 THEN today_pick_rank END,
             today_pick_date = CASE WHEN today_pick_date IS ?1 THEN today_pick_date END, revision = revision + 1, updated_at = ?2 WHERE id = ?3`,
        ).bind(date, now, taskId),
        db.prepare('UPDATE calendar_task_links SET event_date = ?1, updated_at = ?2 WHERE task_id = ?3').bind(date, now, taskId),
      ])
      report.moved += 1
    } catch (error) {
      // Changed in Qamra at the same moment. The next pass compares again.
      if (!projectGuardFailed(error)) throw error
      report.more = true
    }
  }
}
