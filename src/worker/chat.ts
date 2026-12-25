import { z } from 'zod'
import type { BotChatDto, ChatAnswerDto } from '../shared/api'
import { loadTarget } from './actions'
import { type Env, endpointFor } from './env'
import { ApiError, notFound } from './errors'
import { accessToken } from './grants'

/**
 * Live conversations with Hermes bots. The Worker only checks and forwards:
 * nothing is stored, and an answer streams through without being parsed.
 */

const TIMEOUT_MS = 25_000

const REFUSALS: Record<string, string> = {
  budget: 'This bot has a run budget in Hermes, and live chat does not work with one. Ask it in Hermes.',
  busy: 'Hermes is running as much as it can now. Try again in a minute.',
  denied: 'The policy on the Hermes gateway does not allow this.',
  not_configured: 'Hermes has no working key for this bot. Check the bot in Hermes.',
}

const conversation = z.object({ id: z.string(), title: z.string().nullable(), at: z.number() })
const chatPage: z.ZodType<BotChatDto> = z.object({
  conversation: z.string().nullable(),
  conversations: z.array(conversation),
  messages: z.array(
    z.object({ mine: z.boolean(), text: z.string(), at: z.number().nullable(), cut: z.boolean() }),
  ),
  running: z.object({ runId: z.string(), conversation: z.string(), text: z.string(), at: z.number() }).nullable(),
})

async function call(env: Env, id: string, path: string, write: boolean, body?: unknown): Promise<Response> {
  const row = await loadTarget(env, id)
  if (row.connection_id !== 'hermes' || row.kind !== 'bot') throw notFound()
  const endpoint = endpointFor(env, 'hermes')
  if (!endpoint) throw new ApiError(503, 'not_configured', 'Hermes is not set up in Qamra.')
  const stream = path.includes('/events')
  let response: Response
  try {
    response = await endpoint.fetcher(
      new Request(new URL(`/chat/${encodeURIComponent(row.native_key)}${path}`, endpoint.url), {
        method: write ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${await accessToken(env, 'hermes')}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(write ? { body: JSON.stringify(body ?? {}) } : {}),
        redirect: 'manual',
        // An answer may take many minutes. The gateway ends a stream that went silent.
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
  if (response.status === 404) throw new ApiError(404, 'run_gone', 'Hermes no longer has this run.')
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

export async function readChat(env: Env, id: string, wanted: string | undefined): Promise<BotChatDto> {
  const query = wanted ? `?conversation=${encodeURIComponent(wanted)}` : ''
  return read(await call(env, id, query, false), chatPage)
}

export async function sendChat(
  env: Env,
  id: string,
  body: { conversation: string; text: string; requestId: string },
): Promise<{ runId: string }> {
  const started = await read(await call(env, id, '', true, body), z.object({ runId: z.string() }))
  record('chat')
  return started
}

export async function followRun(env: Env, id: string, run: string, after: number | undefined): Promise<Response> {
  const query = after === undefined ? '' : `?after=${after}`
  const { body } = await call(env, id, `/runs/${encodeURIComponent(run)}/events${query}`, false)
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

export async function stopRun(env: Env, id: string, run: string): Promise<void> {
  const response = await call(env, id, `/runs/${encodeURIComponent(run)}/stop`, true)
  await response.body?.cancel()
  record('chat_stop')
}

export async function respondToRun(env: Env, id: string, run: string, body: ChatAnswerDto): Promise<void> {
  const response = await call(env, id, `/runs/${encodeURIComponent(run)}/respond`, true, body)
  await response.body?.cancel()
  record(`chat_${body.kind}`)
}
