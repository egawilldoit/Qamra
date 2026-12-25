import { z } from 'zod'
import type { ChatAnswerDto, ChatSentDto, ChatsDto, OlderMessagesDto } from '../shared/api'
import { loadTarget } from './actions'
import { type Env, endpointFor } from './env'
import { ApiError, notFound } from './errors'
import { accessToken } from './grants'

/**
 * Live conversations with Hermes bots. The Worker only checks and forwards:
 * nothing is stored, and an open chat streams through without being parsed.
 */

const TIMEOUT_MS = 25_000

const REFUSALS: Record<string, string> = {
  budget: 'This bot has a run budget in Hermes, and live chat does not work with one. Ask it in Hermes.',
  busy: 'Hermes is running as much as it can now. Try again in a minute.',
  denied: 'The policy on the Hermes gateway does not allow this.',
  read_only: 'This chat belongs to another app, so it can only be read here.',
  unreachable: 'Hermes did not open this chat for writing. Try again in a moment.',
  not_configured: 'Hermes has no working key for this bot. Check the bot in Hermes.',
}

const step = z.union([
  z.object({ kind: z.literal('note'), text: z.string() }),
  z.object({ kind: z.literal('step'), tool: z.string() }),
])
const older: z.ZodType<OlderMessagesDto> = z.object({
  messages: z.array(
    z.object({
      id: z.string(),
      mine: z.boolean(),
      text: z.string(),
      at: z.number(),
      cut: z.boolean(),
      steps: z.array(step),
      job: z.string().nullable(),
    }),
  ),
  more: z.boolean(),
})

async function loadBot(env: Env, id: string) {
  const row = await loadTarget(env, id)
  if (row.connection_id !== 'hermes' || row.kind !== 'bot') throw notFound()
  return row
}

async function call(env: Env, id: string, path: string, write: boolean, body?: unknown): Promise<Response> {
  const row = await loadBot(env, id)
  return ask(env, `/chat/${encodeURIComponent(row.native_key)}${path}`, write, body)
}

async function ask(env: Env, path: string, write: boolean, body?: unknown): Promise<Response> {
  const endpoint = endpointFor(env, 'hermes')
  if (!endpoint) throw new ApiError(503, 'not_configured', 'Hermes is not set up in Qamra.')
  const stream = /^\/chat\/[^/]+\/live/.test(path)
  let response: Response
  try {
    response = await endpoint.fetcher(
      new Request(new URL(path, endpoint.url), {
        method: write ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${await accessToken(env, 'hermes')}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(write ? { body: JSON.stringify(body ?? {}) } : {}),
        redirect: 'manual',
        // A chat stays open for as long as it is on screen.
        ...(stream ? {} : { signal: AbortSignal.timeout(TIMEOUT_MS) }),
      }),
    )
  } catch {
    throw unanswered(write)
  }
  if (response.ok) return response
  const known = z.object({ code: z.string() }).safeParse(await response.json().catch(() => null))
  const code = known.success ? known.data.code : 'unavailable'
  const message = REFUSALS[code]
  if (message) throw new ApiError(code === 'busy' ? 429 : code === 'denied' ? 403 : 409, `chat_${code}`, message)
  if (response.status === 404) throw new ApiError(404, 'chat_gone', 'Hermes no longer has this chat.')
  if (response.status === 409) throw new ApiError(409, 'action_refused', 'Hermes refused this. Its state may have changed.')
  throw unanswered(write)
}

const unanswered = (write: boolean) =>
  write
    ? new ApiError(503, 'action_unconfirmed', 'Hermes did not confirm this. Trying again will not send it twice.')
    : new ApiError(503, 'unavailable', 'Hermes did not answer. Try again.')

async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) throw new ApiError(503, 'contract_mismatch', 'Hermes answered in a way Qamra does not know.')
  return parsed.data
}

const record = (action: string) => console.log(JSON.stringify({ event: 'action', connection: 'hermes', action }))

const query = (values: Record<string, string | number | undefined>) => {
  const set = Object.entries(values).filter(([, value]) => value !== undefined && value !== '')
  return set.length ? `?${new URLSearchParams(set.map(([key, value]) => [key, String(value)]))}` : ''
}

export async function readOlder(
  env: Env,
  id: string,
  { conversation, before, reports }: { conversation: string; before: number; reports?: '1' | undefined },
): Promise<OlderMessagesDto> {
  return read(await call(env, id, query({ conversation, before, reports }), false), older)
}

const latest = z.object({ bots: z.array(z.object({ bot: z.string(), spoke: z.record(z.string(), z.number()) })) })

/** The feed that holds where every chat counts from. */
const SINCE = 'chats'
const feedOf = (id: string, conversation: string) => `chat:${id}:${conversation}`

/** When each bot last spoke, from Hermes, next to what the owner has seen. */
export async function readChats(env: Env): Promise<ChatsDto> {
  const [bots, positions] = await env.DB.batch<{ id: string; native_key: string } & { feed: string; seq: number }>([
    env.DB.prepare(
      `SELECT i.id, i.native_key FROM items i
       JOIN connections c ON c.id = i.connection_id AND c.auth_state = 'connected'
       WHERE i.connection_id = 'hermes' AND i.kind = 'bot' AND i.digest <> '' AND i.retired_at IS NULL`,
    ),
    env.DB.prepare(`SELECT feed, seq FROM read_positions WHERE feed = '${SINCE}' OR feed LIKE 'chat:%'`),
  ])
  const rows = bots?.results ?? []
  const seen = positions?.results ?? []
  const since = seen.find((row) => row.feed === SINCE)?.seq ?? Date.now()
  if (rows.length === 0) return { since, data: [] }
  const answer = await read(await ask(env, '/chats', false), latest)
  const spoke = new Map(answer.bots.map((entry) => [entry.bot, entry.spoke]))
  return {
    since,
    data: rows.map(({ id, native_key }) => {
      const prefix = feedOf(id, '')
      return {
        id,
        spoke: spoke.get(native_key) ?? {},
        seen: Object.fromEntries(
          seen.filter((row) => row.feed.startsWith(prefix)).map((row) => [row.feed.slice(prefix.length), row.seq]),
        ),
      }
    }),
  }
}

/** Only moves forward, and never into the future. */
export async function markSeen(env: Env, id: string, { conversation, at }: { conversation: string; at: number }): Promise<void> {
  await loadBot(env, id)
  await env.DB.prepare(
    `INSERT INTO read_positions (feed, seq) VALUES (?1, ?2)
     ON CONFLICT (feed) DO UPDATE SET seq = MAX(read_positions.seq, excluded.seq)`,
  )
    .bind(feedOf(id, conversation), Math.min(at, Date.now() + 60_000))
    .run()
}

export async function openChat(env: Env, id: string, conversation: string): Promise<Response> {
  const { body } = await call(env, id, `/live${query({ conversation })}`, false)
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

export async function sendChat(
  env: Env,
  id: string,
  body: { conversation: string; text: string; requestId: string },
): Promise<ChatSentDto> {
  const sent = await read(await call(env, id, '', true, body), z.object({ conversation: z.string(), submission: z.string() }))
  record('chat')
  return sent
}

export async function stopChat(env: Env, id: string, body: { conversation: string; generation: number }): Promise<void> {
  const response = await call(env, id, '/stop', true, body)
  await response.body?.cancel()
  record('chat_stop')
}

export async function respondInChat(env: Env, id: string, body: ChatAnswerDto & { conversation: string }): Promise<void> {
  const response = await call(env, id, '/respond', true, body)
  await response.body?.cancel()
  record('chat_answer')
}
