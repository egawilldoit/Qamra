import { z } from 'zod'
import type { ChatAnswerDto, ChatChange, ChatFileDto, ChatSentDto, ChatsDto } from '../shared/api'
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
  files_gone: 'Qamra no longer holds these files. Remove them and add them again.',
  text_files_only: 'This chat takes images and small text files only. Send other files in the main chat.',
  too_large: 'These images are too large together. Send fewer at once.',
  started: 'The bot already works on this message.',
  main: 'The main chat keeps its name and its place.',
  title: 'Another chat has this name already, or Hermes does not allow it.',
  not_configured: 'Hermes has no working key for this bot. Check the bot in Hermes.',
}

async function loadBot(env: Env, id: string) {
  const row = await loadTarget(env, id)
  if (row.connection_id !== 'hermes' || row.kind !== 'bot') throw notFound()
  return row
}

async function call(env: Env, id: string, path: string, write: boolean, body?: object): Promise<Response> {
  const row = await loadBot(env, id)
  return ask(env, `/chat/${encodeURIComponent(row.native_key)}${path}`, write, body)
}

/** Bytes go on as they are, everything else as JSON. */
async function ask(env: Env, path: string, write: boolean, body?: object): Promise<Response> {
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
          ...(write && !(body instanceof ArrayBuffer) ? { 'content-type': 'application/json' } : {}),
        },
        ...(write ? { body: body instanceof ArrayBuffer ? body : JSON.stringify(body ?? {}) } : {}),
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
  if (response.status === 413) throw new ApiError(413, 'invalid_request', 'This file is too large. The limit is 8 MB.')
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

/** Conversations can be long, so they pass through without being parsed here. */
const passJson = ({ body }: Response) => new Response(body, { headers: { 'content-type': 'application/json' } })

export async function readOlder(
  env: Env,
  id: string,
  { conversation, before, since, reports }: { conversation: string; before: number; since?: number | undefined; reports?: '1' | undefined },
): Promise<Response> {
  return passJson(await call(env, id, query({ conversation, before, since, reports }), false))
}

export const searchChats = async (env: Env, id: string, q: string): Promise<Response> =>
  passJson(await call(env, id, `/search${query({ q })}`, false))

const IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export async function readImage(
  env: Env,
  id: string,
  { conversation, message, n }: { conversation: string; message: string; n: number },
): Promise<Response> {
  const response = await call(env, id, `/image${query({ conversation, message, n })}`, false)
  const type = response.headers.get('content-type') ?? ''
  if (!IMAGES.includes(type)) {
    await response.body?.cancel()
    throw notFound()
  }
  return new Response(response.body, { headers: { 'content-type': type, 'content-disposition': 'inline' } })
}

const added = z.object({ id: z.string(), name: z.string(), image: z.boolean() })
const MAX_FILE = 8 * 1024 * 1024

/** The gateway holds the file until its message is sent. Nothing is stored here. */
export async function addFile(env: Env, id: string, name: string, request: Request): Promise<ChatFileDto> {
  // Browsers always send a length. Without one the size cannot be bounded.
  if (!(Number(request.headers.get('content-length') ?? Number.NaN) <= MAX_FILE)) {
    throw new ApiError(413, 'invalid_request', 'This file is too large. The limit is 8 MB.')
  }
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength === 0) throw new ApiError(400, 'invalid_request', 'This file is empty.')
  return read(await call(env, id, `/files${query({ name })}`, true, bytes), added)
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
  body: { conversation: string; text: string; files: string[]; requestId: string },
): Promise<ChatSentDto> {
  const sent = await read(await call(env, id, '', true, body), z.object({ conversation: z.string(), submission: z.string() }))
  record('chat')
  return sent
}

async function act(env: Env, id: string, path: string, body: object, action: string): Promise<void> {
  const response = await call(env, id, path, true, body)
  await response.body?.cancel()
  record(action)
}

export const stopChat = (env: Env, id: string, body: { conversation: string; generation: number }) =>
  act(env, id, '/stop', body, 'chat_stop')

export const respondInChat = (env: Env, id: string, body: ChatAnswerDto & { conversation: string }) =>
  act(env, id, '/respond', body, 'chat_answer')

export const arrangeQueue = (env: Env, id: string, body: { conversation: string; action: string; id?: string | undefined }) =>
  act(env, id, '/queue', body, 'chat_queue')

export const manageChat = (env: Env, id: string, body: ChatChange & { conversation: string }) =>
  act(env, id, '/manage', body, 'chat_manage')
