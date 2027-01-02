import { base64url } from '../connectors/oauth'
import { all } from '../db/rows'
import { calendarFeed } from '../domain/calendar-feed'
import { open, seal, sha256 } from './crypto'
import type { Env } from './env'
import { ApiError } from './errors'
import { CALENDAR_TASKS, TASK_DAY } from './task-views'

/** The only module that reads or writes calendar_feed. */

/** Everything below this path is served without a sign-in. The Access override names the same path. */
const FEED_PATH = '/calendar-feed/'
const FILE = /^\/calendar-feed\/([A-Za-z0-9_-]{43})\.ics$/
const CONTEXT = 'calendar:feed'
/** Keeps one answer well inside the free plan's 10 ms of CPU. Open tasks go first, then the latest finished ones. */
const MAX_TASKS = 500

type FeedRow = { ciphertext: string; nonce: string; key_version: number }

/** url is null when the link works but its stored copy can no longer be decrypted. */
export async function readFeed(env: Env): Promise<{ on: boolean; url: string | null }> {
  const row = await env.DB.prepare('SELECT ciphertext, nonce, key_version FROM calendar_feed WHERE id = 1').first<FeedRow>()
  if (!row) return { on: false, url: null }
  try {
    return { on: true, url: (env.APP_ORIGIN ?? '') + FEED_PATH + String(await open(env.GRANT_KEYS ?? '', CONTEXT, row)) + '.ics' }
  } catch {
    return { on: true, url: null }
  }
}

/** Without replace an existing link stays, so a second press or an old tab cannot break it. */
export async function createFeed(env: Env, replace: boolean): Promise<void> {
  if (!env.GRANT_KEYS) throw new ApiError(503, 'not_configured', 'This deployment has no encryption key yet, so the link cannot be stored.')
  // 256 random bits.
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const sealed = await seal(env.GRANT_KEYS, CONTEXT, token)
  await env.DB.prepare(
    `INSERT INTO calendar_feed (id, token_hash, ciphertext, nonce, key_version, created_at) VALUES (1, ?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (id) DO ${replace
      ? `UPDATE SET token_hash = excluded.token_hash, ciphertext = excluded.ciphertext, nonce = excluded.nonce,
           key_version = excluded.key_version, created_at = excluded.created_at`
      : 'NOTHING'}`,
  ).bind(await sha256(token), sealed.ciphertext, sealed.nonce, sealed.key_version, Date.now()).run()
}

export const removeFeed = (env: Env) => env.DB.prepare('DELETE FROM calendar_feed WHERE id = 1').run()

const plain = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** The one answer given without a sign-in. Whatever is wrong with a request, the answer is the same 404. */
export async function serveFeed(request: Request, env: Env): Promise<Response> {
  const missing = () => plain('Not found', 404)
  const url = new URL(request.url)
  const token = FILE.exec(url.pathname)?.[1]
  if (!token || (request.method !== 'GET' && request.method !== 'HEAD') || url.origin !== env.APP_ORIGIN) return missing()
  try {
    const known = await env.DB.prepare('SELECT 1 FROM calendar_feed WHERE id = 1 AND token_hash = ?1').bind(await sha256(token)).first()
    if (!known) return missing()
    const zone = (await env.DB.prepare('SELECT planning_zone FROM settings WHERE id = 1').first<{ planning_zone: string }>())?.planning_zone ?? 'UTC'
    const rows = await all<{ id: string; title: string; done: number; day: string; start: string | null; end: string | null; updatedAt: number }>(env.DB.prepare(
      `SELECT t.id, t.title, t.status = 'done' AS done, ${TASK_DAY} AS day, t.updated_at AS updatedAt,
         CASE WHEN t.planned_for_date IS NOT NULL THEN t.start_time END AS start, CASE WHEN t.planned_for_date IS NOT NULL THEN t.end_time END AS end
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE ${CALENDAR_TASKS} AND ${TASK_DAY} IS NOT NULL
       ORDER BY done, day DESC, t.id LIMIT ${MAX_TASKS}`,
    ))
    return new Response(calendarFeed(rows.map((row) => ({ ...row, done: row.done === 1 })), zone), { headers: { 'content-type': 'text/calendar; charset=utf-8' } })
  } catch (error) {
    // Google keeps the events it has when an answer fails. The address is never logged.
    console.error(JSON.stringify({ event: 'calendar_feed_failed', class: error instanceof Error ? error.name : 'unknown' }))
    return plain('Try again later', 503)
  }
}
