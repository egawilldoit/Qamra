import { Hono } from 'hono'
import type { ErrorDto } from '../shared/api'
import { requireOwner, requireSameOrigin } from './access'
import { completeCalendarCallback, requestCalendarSync, syncCalendar } from './calendar'
import { serveFeed } from './calendar-feed'
import { completeCallback, connectError } from './connections'
import type { Env } from './env'
import { ApiError, notFound } from './errors'
import { type AppEnv, readProvider } from './routes/input'
import { analyticsRoutes } from './routes/analytics'
import { calendarRoutes } from './routes/calendar'
import { moneyRoutes } from './routes/money'
import { nativeRoutes } from './routes/native'
import { searchRoutes } from './routes/search'
import { timerRoutes } from './routes/timer'
import { readRoutes } from './routes/read'
import { writeRoutes } from './routes/write'
import { cleanup } from './sync/cleanup'
import { runPass } from './sync/run'

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  // blob: is for the preview of an image that is not sent yet.
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

function withSecurityHeaders(response: Response, isPrivate: boolean): Response {
  const secured = new Response(response.body, response)
  const { headers } = secured
  headers.set('content-security-policy', CONTENT_SECURITY_POLICY)
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'no-referrer')
  headers.set('cross-origin-opener-policy', 'same-origin')
  headers.set('cross-origin-resource-policy', 'same-origin')
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()')
  headers.set('strict-transport-security', 'max-age=31536000')
  headers.set('x-robots-tag', 'noindex, nofollow')
  if (isPrivate) {
    // An image in a chat never changes, so the owner's browser may keep it for a day.
    const image = response.ok && headers.get('content-type')?.startsWith('image/')
    headers.set('cache-control', image ? 'private, max-age=86400, immutable' : 'private, no-store')
  }
  return secured
}

/** Must match the second trigger in the Wrangler configuration. */
const CALENDAR_CRON = '*/2 * * * *'

const app = new Hono<AppEnv>()

app.onError((error, c) => {
  const requestId = c.get('requestId')
  const known =
    error instanceof ApiError
      ? error
      : new ApiError(503, 'service_unavailable', 'Qamra could not read its own data. Try again.')
  if (known !== error) {
    // The class name only: messages can quote stored values.
    console.error(JSON.stringify({ event: 'request_failed', requestId, class: error.name }))
  }
  const body: ErrorDto = {
    error: {
      code: known.code,
      message: known.message,
      requestId,
      ...(known.retryAt === undefined ? {} : { retryAt: known.retryAt }),
    },
  }
  return withSecurityHeaders(c.json(body, known.status), true)
})

/**
 * The private calendar link is the only address without a sign-in, because Google reads it. Everything below
 * this path ends here, so nothing else becomes reachable through it.
 */
app.all('/calendar-feed/*', async (c) => withSecurityHeaders(await serveFeed(c.req.raw, c.env), true))

/** Nothing else is served before the owner is verified, static files included. */
app.use(async (c, next) => {
  c.set('requestId', crypto.randomUUID())
  const { subject } = await requireOwner(c.req.raw, c.env)
  c.set('subject', subject)
  await next()
})

app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET') requireSameOrigin(c.req.raw, c.env)
  await next()
  c.res = withSecurityHeaders(c.res, true)
})

/** A task or project change reaches Google Calendar on the next calendar tick instead of the next full interval. */
app.use('/api/native/*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.ok && /\/native\/(?:tasks|projects|day-plan)/.test(c.req.path)) c.executionCtx.waitUntil(requestCalendarSync(c.env.DB))
})

app.get('/api/oauth/google/callback', async (c) => {
  let result = 'connected=google'
  try {
    await completeCalendarCallback(c.env, c.get('subject'), new URL(c.req.url).searchParams)
    c.executionCtx.waitUntil(syncCalendar(c.env))
  } catch (error) {
    result = `failed=google&reason=${connectError(error).code}`
  }
  return c.redirect(`/settings/connections?${result}`, 303)
})

app.get('/api/oauth/:provider/callback', async (c) => {
  const provider = readProvider(c, 'provider')
  let result = `connected=${provider}`
  try {
    await completeCallback(c.env, provider, c.get('subject'), new URL(c.req.url).searchParams)
    c.executionCtx.waitUntil(runPass(c.env, provider))
  } catch (error) {
    result = `failed=${provider}&reason=${connectError(error).code}`
  }
  // The redirect drops the code and state from the address bar and history.
  return c.redirect(`/settings/connections?${result}`, 303)
})

app.route('/api', readRoutes)
app.route('/api', writeRoutes)
app.route('/api', nativeRoutes)
app.route('/api', calendarRoutes)
app.route('/api', searchRoutes)
app.route('/api', timerRoutes)
app.route('/api', moneyRoutes)
app.route('/api', analyticsRoutes)
app.all('/api/*', () => {
  throw notFound()
})

app.get('*', async (c) => {
  const response = await c.env.ASSETS.fetch(c.req.raw)
  const hashed = new URL(c.req.url).pathname.startsWith('/assets/')
  const secured = withSecurityHeaders(response, false)
  secured.headers.set(
    'cache-control',
    hashed && response.ok ? 'private, max-age=31536000, immutable' : 'private, no-cache',
  )
  return secured
})

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    // Its own trigger, so the calendar never shares a request or CPU allowance with the other sources.
    if (controller.cron === CALENDAR_CRON) {
      await syncCalendar(env)
      return
    }
    const minute = new Date(controller.scheduledTime).getUTCMinutes()
    if (minute === 17) await cleanup(env.DB)
    else await runPass(env)
  },
} satisfies ExportedHandler<Env>

