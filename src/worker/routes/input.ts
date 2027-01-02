import type { Context } from 'hono'
import { z } from 'zod'
import { ITEM_KINDS, ITEM_STATES, DELIVERY_STATES, PROVIDERS, type Provider } from '../../domain/types'
import { isPlanDate, isValidZone } from '../../domain/time'
import type { Env } from '../env'
import { invalid, notFound } from '../errors'

export type AppEnv = { Bindings: Env; Variables: { requestId: string; subject: string } }

export const localId = z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/)
const limit = z.coerce.number().int().min(1).max(100).default(50)
const cursor = z.string().max(400).optional()
const project = localId.optional()

export const planDate = z.string().refine(isPlanDate)

export const itemQuery = z.object({
  view: z.enum(['attention', 'running', 'pinned', 'all']).default('all'),
  project,
  source: z.enum(PROVIDERS).optional(),
  kind: z.enum(ITEM_KINDS).optional(),
  state: z.enum(ITEM_STATES).optional(),
  family: z.literal('1').optional(),
  cursor,
  limit,
})
export const outcomeQuery = z.object({
  project,
  source: z.enum(PROVIDERS).optional(),
  state: z.enum(ITEM_STATES).optional(),
  delivery: z.enum(DELIVERY_STATES).optional(),
  date: planDate.optional(),
  cursor,
  limit,
})
export const activityQuery = z.object({ project, cursor, limit })
export const todayQuery = z.object({ date: planDate.optional() })

const name = z.string().trim().min(1).max(80)
const revision = z.number().int().positive()
export const createProject = z.strictObject({ name })
export const updateProject = z.strictObject({
  name: name.optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  archived: z.boolean().optional(),
  revision,
})
export const assignLink = z.strictObject({ projectId: localId.nullable(), revision })
export const assignItem = z.strictObject({
  projectId: localId.nullable(),
  inherit: z.boolean().optional(),
})
export const readPosition = z.strictObject({
  feed: z.string().regex(/^(all|project:[A-Za-z0-9_-]{1,80})$/),
  seq: z.number().int().nonnegative(),
})
const requestId = z.uuid()
const answerText = z.string().min(1).max(8_000)
export const runItemAction = z.strictObject({
  action: z.string().regex(/^[a-z-]{1,40}$/),
  text: z.string().max(20_000).optional(),
  requestId,
})
export const answerBody = z.strictObject({
  requestId: z.string().min(1).max(200),
  answers: z.record(z.string().max(200), z.union([answerText, z.array(answerText).max(50)])),
})
/** Empty means the bot's main chat. */
const conversation = z.string().regex(/^([A-Za-z0-9][A-Za-z0-9._:-]{0,127})?$/)
export const chatQuery = z.object({ conversation: conversation.default('') })
export const olderQuery = z.object({
  conversation: conversation.default(''),
  before: z.coerce.number().int().positive().max(9_999_999_999_999),
  since: z.coerce.number().int().nonnegative().max(9_999_999_999_999).optional(),
  reports: z.literal('1').optional(),
})
export const searchQuery = z.object({ q: z.string().trim().min(2).max(100) })
export const imageQuery = z.object({
  conversation: conversation.default(''),
  message: z.string().regex(/^(m[0-9]{1,15}|j[A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/),
  n: z.coerce.number().int().min(0).max(99),
})
export const fileQuery = z.object({ name: z.string().max(300).default('') })
export const chatBody = z
  .strictObject({
    conversation,
    text: z.string().trim().max(12_000),
    files: z.array(z.uuid()).max(10).default([]),
    requestId,
  })
  .refine((body) => body.text !== '' || body.files.length > 0)
export const queueBody = z.strictObject({
  conversation,
  action: z.enum(['remove', 'join', 'resume']),
  id: z.string().min(1).max(256).optional(),
})
const named = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/)
export const manageBody = z.union([
  z.strictObject({ conversation: named, title: z.string().trim().min(1).max(100) }),
  z.strictObject({ conversation: named, pinned: z.boolean() }),
  z.strictObject({ conversation: named, archived: z.boolean() }),
])
export const seenBody = z.strictObject({ conversation, at: z.number().int().positive().max(9_999_999_999_999) })
export const stopBody = z.strictObject({ conversation, generation: z.number().int() })
export const respondBody = z.strictObject({
  conversation,
  kind: z.enum(['approval', 'clarify']),
  promptId: z.string().min(1).max(256),
  generation: z.number().int(),
  answer: z.string().trim().min(1).max(8_000),
})
export const createBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('task'),
    linkId: localId,
    text: z.string().trim().min(1).max(200),
    dueDate: planDate.nullable().optional(),
    requestId,
  }),
  z.strictObject({
    kind: z.literal('thread'),
    linkId: localId,
    text: z.string().trim().min(1).max(20_000),
    dueDate: z.null().optional(),
    requestId,
  }),
])
const zone = z.string().max(64).refine(isValidZone)
const quietHour = z.number().int().min(0).max(23).nullable()
export const patchSettings = z
  .strictObject({
    ownerZone: zone.optional(),
    planningZone: zone.optional(),
    theme: z.enum(['system', 'light', 'dark']).optional(),
    titlePolicy: z.enum(['alias', 'titles']).optional(),
    quietHoursStart: quietHour.optional(),
    quietHoursEnd: quietHour.optional(),
    revision,
  })
  .refine(
    (value) => {
      const hasStart = value.quietHoursStart !== undefined
      const hasEnd = value.quietHoursEnd !== undefined
      if (!hasStart && !hasEnd) return true
      if (hasStart !== hasEnd) return false
      if (value.quietHoursStart === null && value.quietHoursEnd === null) return true
      if (value.quietHoursStart === null || value.quietHoursEnd === null) return false
      return value.quietHoursStart !== value.quietHoursEnd
    },
    { message: 'Quiet hours need a different start and end hour, or both off.' },
  )

export const pushSubscribeBody = z.strictObject({
  endpoint: z.string().trim().min(1).max(2_048),
  keys: z.strictObject({
    p256dh: z.string().trim().min(1).max(256),
    auth: z.string().trim().min(1).max(128),
  }),
  label: z.string().trim().min(1).max(80).optional(),
})

export const pushUnsubscribeBody = z.strictObject({
  endpoint: z.string().trim().min(1).max(2_048),
})

export const pushTestBody = z.strictObject({
  subscriptionId: localId.optional(),
})

export function readQuery<T>(context: Context<AppEnv>, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(context.req.query())
  if (!parsed.success) throw invalid('One of the filters is not valid.')
  return parsed.data
}

export async function readBody<T>(context: Context<AppEnv>, schema: z.ZodType<T>, maxBytes = 10_000): Promise<T> {
  // Browsers always send a length. Without one the size cannot be bounded.
  if (!(Number(context.req.header('content-length')) <= maxBytes)) throw invalid('That request is too large.')
  let body: unknown
  try {
    body = await context.req.json()
  } catch {
    throw invalid('That request is not valid.')
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw invalid('One of the values is not valid.')
  return parsed.data
}

export function readId(context: Context<AppEnv>): string {
  const parsed = localId.safeParse(context.req.param('id'))
  if (!parsed.success) throw notFound()
  return parsed.data
}

export function readProvider(context: Context<AppEnv>, parameter: string): Provider {
  const parsed = z.enum(PROVIDERS).safeParse(context.req.param(parameter))
  if (!parsed.success) throw notFound()
  return parsed.data
}
