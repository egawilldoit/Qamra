import { z } from 'zod'
import type { RemoteEvent } from '../../domain/calendar'
import { syncId, taskIdIn } from '../../domain/calendar'
import { addDays, localDate, zonedParts } from '../../domain/time'
import { ConnectorError } from '../errors'
import { type Budget, readText } from '../http'
import { McpClient } from '../mcp'
import { base64url } from '../oauth'

/** Google's own Calendar MCP server. Fixed addresses: none of them comes from a caller. */
const MCP_URL = 'https://calendarmcp.googleapis.com/mcp/v1'
const ISSUER = 'https://accounts.google.com'
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const
const TOOLS = new Set(['list_calendars', 'list_events', 'get_event', 'create_event', 'update_event', 'delete_event'])

export type GoogleClient = { id: string; secret: string }
export const calendarGrant = z.object({ accessToken: z.string(), refreshToken: z.string() })
export type CalendarGrant = z.infer<typeof calendarGrant>
export type IssuedCalendarGrant = { grant: CalendarGrant; expiresAt: number }

export async function authorizeUrl(client: GoogleClient, redirectUri: string, state: string) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)))
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const url = new URL(AUTHORIZE_URL)
  const parameters = {
    response_type: 'code', client_id: client.id, redirect_uri: redirectUri, scope: SCOPES.join(' '), state,
    code_challenge: challenge, code_challenge_method: 'S256',
    // Both are needed for a refresh token each time, so the sync keeps working while the app is closed.
    access_type: 'offline', prompt: 'consent',
  }
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value)
  return { url: url.href, verifier }
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
  expires_in: z.number().positive(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
})

async function post(url: string, form: Record<string, string>): Promise<{ status: number; body: unknown }> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    })
  } catch {
    throw new ConnectorError('network')
  }
  const text = await readText(response, 64_000)
  try {
    return { status: response.status, body: JSON.parse(text) }
  } catch {
    return { status: response.status, body: null }
  }
}

async function requestToken(client: GoogleClient, form: Record<string, string>, refreshToken?: string): Promise<IssuedCalendarGrant> {
  const { status, body } = await post(TOKEN_URL, { ...form, client_id: client.id, client_secret: client.secret })
  if (status === 429) throw new ConnectorError('rate_limited', Date.now() + 60_000)
  if (status >= 500) throw new ConnectorError('server_error')
  if (status >= 400) {
    // A wrong client is a setup mistake. Only a refused grant means the owner must sign in again.
    const reason = z.object({ error: z.string() }).safeParse(body).data?.error
    throw new ConnectorError(reason === 'invalid_client' || reason === 'unauthorized_client' ? 'not_configured' : 'unauthorized')
  }
  const token = tokenResponse.safeParse(body)
  if (!token.success || token.data.token_type.toLowerCase() !== 'bearer') throw new ConnectorError('contract_mismatch')
  // Google lets the owner untick a permission on its page.
  const granted = token.data.scope?.split(' ')
  if (granted && !SCOPES.every((scope) => granted.includes(scope))) throw new ConnectorError('forbidden')
  const refresh = token.data.refresh_token ?? refreshToken
  if (!refresh) throw new ConnectorError('unauthorized')
  return { grant: { accessToken: token.data.access_token, refreshToken: refresh }, expiresAt: Date.now() + token.data.expires_in * 1000 }
}

export function exchangeCode(client: GoogleClient, input: { code: string; verifier: string; redirectUri: string; issuer: string | null }) {
  if (input.issuer !== null && input.issuer !== ISSUER) throw new ConnectorError('forbidden')
  return requestToken(client, { grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier })
}

export const refreshCalendarGrant = (client: GoogleClient, grant: CalendarGrant) =>
  requestToken(client, { grant_type: 'refresh_token', refresh_token: grant.refreshToken }, grant.refreshToken)

/** False when Google could not confirm. Local removal never waits on this. */
export async function revokeCalendarGrant(grant: CalendarGrant): Promise<boolean> {
  try {
    return (await post(REVOKE_URL, { token: grant.refreshToken })).status < 400
  } catch {
    return false
  }
}

// ------------------------------------------------------------------- calendar

const moment = z.object({ date: z.string().optional(), dateTime: z.string().optional() })
const eventSchema = z.object({
  id: z.string().min(1).max(1024),
  summary: z.string().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  htmlLink: z.string().optional(),
  start: moment.optional(),
  end: moment.optional(),
})
const eventPage = z.object({ events: z.array(eventSchema).default([]), nextPageToken: z.string().optional() })
const calendarPage = z.object({
  calendars: z.array(z.object({ id: z.string().min(1).max(1024), summary: z.string().optional() })).default([]),
  nextPageToken: z.string().optional(),
})

export type CalendarEvent = {
  id: string
  title: string
  allDay: boolean
  startsAt: number | null
  endsAt: number | null
  firstDate: string
  lastDate: string
  time: string | null
  url: string | null
  taskId: string | null
}

const isDay = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value)
const pad = (value: number) => String(value).padStart(2, '0')

/** Null for what cannot be placed on a day, and for canceled events. */
export function readEvent(raw: z.infer<typeof eventSchema>, zone: string, tag: string): CalendarEvent | null {
  if (raw.status === 'cancelled' || !raw.start) return null
  const base = {
    id: raw.id,
    title: (raw.summary ?? '').trim().slice(0, 300),
    url: raw.htmlLink?.startsWith('https://') ? raw.htmlLink : null,
    taskId: taskIdIn(raw.description, tag),
  }
  if (isDay(raw.start.date)) {
    // Google's last day of an all-day event is the day after it.
    const last = isDay(raw.end?.date) ? addDays(raw.end.date, -1) : raw.start.date
    return { ...base, allDay: true, startsAt: null, endsAt: null, time: null, firstDate: raw.start.date, lastDate: last < raw.start.date ? raw.start.date : last }
  }
  const startsAt = Date.parse(raw.start.dateTime ?? '')
  if (!Number.isFinite(startsAt)) return null
  const end = Date.parse(raw.end?.dateTime ?? '')
  const endsAt = Number.isFinite(end) && end > startsAt ? end : startsAt
  const { hour, minute, second } = zonedParts(startsAt, zone)
  return {
    ...base, allDay: false, startsAt, endsAt, time: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
    firstDate: localDate(startsAt, zone),
    // An event that ends at midnight belongs to the day before.
    lastDate: localDate(Math.max(startsAt, endsAt - 1), zone),
  }
}

export type CalendarList = { calendars: { id: string; name: string }[]; complete: boolean }

export const asRemote = (event: CalendarEvent): RemoteEvent => ({ id: event.id, title: event.title, date: event.firstDate, time: event.time, taskId: event.taskId })

export class GoogleCalendar {
  readonly #mcp: McpClient
  readonly zone: string
  readonly origin: string
  readonly tag: string
  constructor(token: string, budget: Budget, options: { zone: string; origin: string; tag: string }) {
    this.zone = options.zone
    this.origin = options.origin
    this.tag = options.tag
    this.#mcp = new McpClient({ url: MCP_URL, era: 'session', fetcher: (request) => fetch(request), bearer: token, allowedTools: TOOLS, budget })
  }

  async #call<T>(schema: z.ZodType<T>, tool: string, args: Record<string, unknown>): Promise<T> {
    const parsed = schema.safeParse(await this.#mcp.callTool(tool, args))
    if (!parsed.success) throw new ConnectorError('contract_mismatch')
    return parsed.data
  }

  /** When incomplete, a calendar that is missing here may still exist. */
  async calendars(): Promise<CalendarList> {
    const calendars: CalendarList['calendars'] = []
    let pageToken: string | undefined
    for (let page = 0; page < 3; page += 1) {
      const result = await this.#call(calendarPage, 'list_calendars', { pageSize: 250, ...(pageToken ? { pageToken } : {}) })
      calendars.push(...result.calendars.map(({ id, summary }) => ({ id, name: (summary ?? id).slice(0, 200) })))
      pageToken = result.nextPageToken || undefined
      if (!pageToken) return { calendars, complete: true }
    }
    return { calendars, complete: false }
  }

  /** From the start of one day to the start of another, in the planning zone. */
  async events(calendarId: string, from: string, to: string, maxPages: number): Promise<{ events: CalendarEvent[]; complete: boolean }> {
    const events: CalendarEvent[] = []
    let pageToken: string | undefined
    for (let page = 0; page < maxPages; page += 1) {
      const result = await this.#call(eventPage, 'list_events', {
        calendarId, startTime: from + 'T00:00:00', endTime: to + 'T00:00:00', timeZone: this.zone,
        orderBy: 'startTime', pageSize: 250, ...(pageToken ? { pageToken } : {}),
      })
      for (const raw of result.events) {
        const event = readEvent(raw, this.zone, this.tag)
        if (event) events.push(event)
      }
      pageToken = result.nextPageToken || undefined
      if (!pageToken) return { events, complete: true }
    }
    return { events, complete: false }
  }

  /** Null when the event is gone. */
  async event(calendarId: string, eventId: string): Promise<CalendarEvent | null> {
    try {
      return readEvent(await this.#call(eventSchema, 'get_event', { calendarId, eventId }), this.zone, this.tag)
    } catch (error) {
      if (isGone(error)) return null
      throw error
    }
  }

  async create(calendarId: string, task: { id: string; title: string; date: string }): Promise<string> {
    const { id } = await this.#call(z.object({ id: z.string().min(1) }), 'create_event', {
      calendarId, summary: task.title, allDay: true, ...this.#day(task.date),
      description: 'Planned in Qamra: ' + this.origin + '/?task=' + task.id + '\n' + syncId(task.id, this.tag),
      // A plan for the day, not an appointment: it blocks no time, rings nothing and mails nobody.
      availability: 'AVAILABILITY_FREE', useDefaultReminders: false, notificationLevel: 'NONE',
    })
    return id
  }

  /** An hour the owner gave the event in Google is kept when its day changes. */
  async update(calendarId: string, eventId: string, change: { title?: string; date?: string; time: string | null }): Promise<void> {
    await this.#call(z.unknown(), 'update_event', {
      calendarId, eventId, notificationLevel: 'NONE',
      ...(change.title === undefined ? {} : { summary: change.title }),
      ...(change.date === undefined ? {} : change.time ? { startTime: change.date + 'T' + change.time, timeZone: this.zone } : { allDay: true, ...this.#day(change.date) }),
    })
  }

  async remove(calendarId: string, eventId: string): Promise<void> {
    try {
      await this.#mcp.callTool('delete_event', { calendarId, eventId, notificationLevel: 'NONE' })
    } catch (error) {
      if (isGone(error)) return
      // A deletion may answer with nothing at all, so look before calling it a failure.
      if (error instanceof ConnectorError && error.code === 'contract_mismatch' && (await this.event(calendarId, eventId)) === null) return
      throw error
    }
  }

  close(): Promise<void> {
    return this.#mcp.close()
  }

  #day = (date: string) => ({ startTime: date + 'T00:00:00', endTime: addDays(date, 1) + 'T00:00:00', timeZone: this.zone })
}

export const isGone = (error: unknown) => error instanceof ConnectorError && error.code === 'tool_error' && error.detail === 'not_found'
