import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { readEvent } from '../src/connectors/google/calendar.ts'
import { planSync, syncId, taskIdIn, type RemoteEvent, type SyncTask, type TaskLink } from '../src/domain/calendar.ts'
import { addDays, localDate, zonedParts } from '../src/domain/time.ts'
import { calendarRoutes } from '../src/worker/routes/calendar.ts'
import { completeCalendarCallback, requestCalendarSync, syncCalendar } from '../src/worker/calendar.ts'
import { ApiError } from '../src/worker/errors.ts'

const ORIGIN = 'https://qamra.test'
const ZONE = 'Africa/Casablanca'
const today = localDate(Date.now(), ZONE)
const day = (n: number) => addDays(today, n)

function d1(db: DatabaseSync) {
  const numbered = (sql: string, params: unknown[]) => {
    const values = params.map((v) => (v === undefined ? null : v)) as never[]
    return { statement: db.prepare(sql), values }
  }
  const statement = (sql: string, params: unknown[] = []): any => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => { const q = numbered(sql, params); return q.statement.get(...q.values) ?? null },
    all: async () => { const q = numbered(sql, params); return { results: q.statement.all(...q.values) } },
    run: async () => { const q = numbered(sql, params); return { meta: { changes: Number(q.statement.run(...q.values).changes) } } },
    sql, params,
  })
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (list: { sql: string; params: unknown[] }[]) => {
      db.exec('BEGIN')
      try {
        const out = list.map((s) => { const q = numbered(s.sql, s.params); return { results: q.statement.all(...q.values), meta: {} } })
        db.exec('COMMIT')
        return out
      } catch (error) { db.exec('ROLLBACK'); throw error }
    },
  }
}

type GoogleEvent = { id: string; summary: string; description?: string; status?: string; start: { date?: string; dateTime?: string }; end: { date?: string; dateTime?: string } }

/** Enough of Google's token endpoint and Calendar MCP server to hold a conversation. */
class FakeGoogle {
  calendars = [{ id: 'me@example.com', summary: 'Personal' }, { id: 'qamra@group.calendar.google.com', summary: 'Qamra' }, { id: 'en.ma#holiday@group.v.calendar.google.com', summary: 'Holidays' }]
  events = new Map<string, Map<string, GoogleEvent>>()
  calls: { tool: string; args: any }[] = []
  tokens = new Set(['access-1'])
  refreshWorks = true
  scope = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events'
  loseCreateAnswers = false
  /** Events the list leaves out although they exist. */
  hidden = new Set<string>()
  /** Runs while Google is working on a call, before it answers. */
  during: ((tool: string) => Promise<void>) | null = null
  rejectCreates = false
  calendarPages = 1
  #next = 1
  of(calendar: string) { if (!this.events.has(calendar)) this.events.set(calendar, new Map()); return this.events.get(calendar)! }
  get tasks() { return this.of('qamra@group.calendar.google.com') }
  writes() { return this.calls.filter(({ tool }) => !tool.startsWith('list_') && tool !== 'get_event') }

  fetch = async (input: Request | string | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    if (request.url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(await request.text())
      assert.equal(form.get('client_secret'), 'secret')
      if (form.get('grant_type') === 'refresh_token' && !this.refreshWorks) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      const token = 'access-' + (this.tokens.size + 1)
      this.tokens.add(token)
      return Response.json({ access_token: token, token_type: 'Bearer', expires_in: 3600, scope: this.scope, ...(form.get('code') ? { refresh_token: 'refresh' } : {}) })
    }
    if (request.url === 'https://oauth2.googleapis.com/revoke') return Response.json({})
    assert.equal(request.url, 'https://calendarmcp.googleapis.com/mcp/v1')
    const message = (await request.json()) as any
    if (message.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-11-25', capabilities: {} } })
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (!this.tokens.has(request.headers.get('authorization')!.slice(7))) return new Response('{}', { status: 401 })
    const { name, arguments: args } = message.params
    this.calls.push({ tool: name, args })
    const answer = (structuredContent: unknown) => Response.json({ jsonrpc: '2.0', id: message.id, result: { structuredContent, content: [] } })
    const missing = () => Response.json({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: 'Requested entity was not found. (not found)' }] } })
    const events = this.of(args.calendarId ?? '')
    const span = () => args.allDay
      ? { start: { date: args.startTime.slice(0, 10) }, end: { date: args.endTime.slice(0, 10) } }
      : { start: { dateTime: args.startTime + '+01:00' }, end: { dateTime: args.startTime + '+01:00' } }
    await this.during?.(name)
    switch (name) {
      case 'list_calendars': {
        const size = Math.ceil(this.calendars.length / this.calendarPages), at = Number(args.pageToken ?? 0)
        return answer({ calendars: this.calendars.slice(at * size, (at + 1) * size), ...(at + 1 < this.calendarPages ? { nextPageToken: String(at + 1) } : {}) })
      }
      case 'list_events': {
        const first = (e: GoogleEvent) => e.start.date ?? e.start.dateTime!.slice(0, 10)
        const found = [...events.values()].filter((e) => !this.hidden.has(e.id) && e.status !== 'cancelled' && first(e) >= args.startTime.slice(0, 10) && first(e) < args.endTime.slice(0, 10))
        const at = Number(args.pageToken ?? 0)
        return answer({ events: found.slice(at, at + args.pageSize), ...(found.length > at + args.pageSize ? { nextPageToken: String(at + args.pageSize) } : {}) })
      }
      case 'get_event': { const event = events.get(args.eventId); return event ? answer(event) : missing() }
      case 'create_event': {
        if (this.rejectCreates) return Response.json({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: 'Refused' }] } })
        const id = 'g' + this.#next++
        events.set(id, { id, summary: args.summary, description: args.description, ...span() })
        return this.loseCreateAnswers ? new Response('', { status: 502 }) : answer(events.get(id))
      }
      case 'update_event': {
        const event = events.get(args.eventId)
        if (!event) return missing()
        Object.assign(event, args.summary === undefined ? {} : { summary: args.summary }, args.startTime === undefined ? {} : span())
        return answer(event)
      }
      case 'delete_event': if (!events.delete(args.eventId)) return missing(); return answer({})
      default: throw new Error('unexpected tool ' + name)
    }
  }
}

async function setup(t: { after: (fn: () => void) => void }, options: { connect?: boolean } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  db.exec("UPDATE settings SET title_policy='titles', planning_zone='" + ZONE + "'")
  db.exec("INSERT INTO projects (id,name,sort_order,status,created_at,updated_at) VALUES ('p1','Work',1,'active',1,1)")
  const google = new FakeGoogle()
  const realFetch = globalThis.fetch, realLog = console.log
  globalThis.fetch = google.fetch as typeof fetch
  const logs: string[] = []
  console.log = (line: unknown) => logs.push(String(line))
  t.after(() => { globalThis.fetch = realFetch; console.log = realLog })
  const env: any = { DB: d1(db), APP_ORIGIN: ORIGIN, GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GRANT_KEYS: JSON.stringify({ 1: Buffer.alloc(32, 7).toString('base64') }) }
  const app = new Hono<any>()
  app.use(async (c, next) => { c.set('subject', 'owner'); await next() })
  app.onError((error, c) => { if (error instanceof ApiError) return c.json({ error: { code: error.code } }, error.status); throw error })
  app.route('/api', calendarRoutes)
  const call = async (method: string, path: string, body?: unknown) => {
    const pending: Promise<unknown>[] = []
    const text = body === undefined ? undefined : JSON.stringify(body)
    const response = await app.request(ORIGIN + path, { method, ...(text ? { body: text, headers: { 'content-type': 'application/json', 'content-length': String(text.length) } } : {}) }, env,
      { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as any)
    await Promise.all(pending)
    return { status: response.status, body: (await response.json()) as any }
  }
  const signIn = async () => {
    const { body } = await call('POST', '/api/calendar/connect')
    const url = new URL(body.authorizeUrl)
    const query = new URLSearchParams({ state: url.searchParams.get('state')!, code: 'code', iss: 'https://accounts.google.com' })
    await completeCalendarCallback(env, 'owner', query)
    return { url, query }
  }
  const task = (id: string, changes: Record<string, unknown> = {}) => {
    const row = { id, project_id: 'p1', title: 'Task ' + id, status: 'todo', planned_for_date: day(1), created_at: 1, updated_at: 1, ...changes }
    db.prepare(`INSERT INTO tasks (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...(Object.values(row) as never[]))
  }
  const sync = async () => { await requestCalendarSync(env.DB); return syncCalendar(env) }
  const get = (sql: string, ...params: unknown[]) => db.prepare(sql).get(...(params as never[])) as any
  if (options.connect !== false) await signIn()
  return { db, env, google, call, signIn, task, sync, get, logs }
}

test('sign-in asks for offline access, works once, and picks the calendar named Qamra', async (t) => {
  const { env, signIn, call, get } = await setup(t, { connect: false })
  const { url, query } = await signIn()
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('redirect_uri'), ORIGIN + '/api/oauth/google/callback')
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  await assert.rejects(completeCalendarCallback(env, 'owner', query), { code: 'forbidden' })
  const account = (await call('GET', '/api/calendar')).body
  assert.equal(account.state, 'connected')
  assert.equal(account.taskCalendarId, 'qamra@group.calendar.google.com')
  assert.deepEqual(account.calendars.map((c: any) => c.shown), [true, true, false])
  const stored = JSON.stringify(get('SELECT * FROM calendar_account'))
  assert.ok(!stored.includes('access-') && !stored.includes('"refresh"'), 'tokens are encrypted')
})

test('sign-in refuses another person, an expired state, and an unticked permission', async (t) => {
  const { env, google, call, db } = await setup(t, { connect: false })
  const start = async () => new URL((await call('POST', '/api/calendar/connect')).body.authorizeUrl).searchParams.get('state')!
  const query = (state: string) => new URLSearchParams({ state, code: 'code' })
  await assert.rejects(completeCalendarCallback(env, 'someone', query(await start())), { code: 'forbidden' })
  const late = await start()
  db.exec('UPDATE calendar_account SET pending_expires_at = 1')
  await assert.rejects(completeCalendarCallback(env, 'owner', query(late)), { code: 'forbidden' })
  google.scope = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'
  await assert.rejects(completeCalendarCallback(env, 'owner', query(await start())), { code: 'forbidden' })
  assert.equal((await call('GET', '/api/calendar')).body.state, 'disconnected')
})

test('a dated task becomes one quiet all-day event, and a second pass writes nothing', async (t) => {
  const { google, task, sync } = await setup(t)
  task('a'); task('due', { planned_for_date: null, due_date: day(3) })
  task('late', { planned_for_date: day(-2) }); task('none', { planned_for_date: null }); task('far', { planned_for_date: day(90) })
  task('some', { someday: 1 }); task('gone', { status: 'canceled' }); task('finished', { status: 'done' })
  assert.equal(await sync(), 'ok')
  assert.deepEqual([...google.tasks.values()].map((e) => [e.summary, e.start.date, e.end.date]), [['Task a', day(1), day(2)], ['Task due', day(3), day(4)]])
  const { args } = google.writes()[0]!
  assert.equal(args.availability, 'AVAILABILITY_FREE')
  assert.equal(args.notificationLevel, 'NONE')
  assert.equal(args.useDefaultReminders, false)
  const before = google.writes().length
  await sync()
  assert.equal(google.writes().length, before)
})

test('rename, move, finish and cancel in Qamra reach Google', async (t) => {
  const { db, google, task, sync } = await setup(t)
  task('a'); task('b')
  await sync()
  db.exec(`UPDATE tasks SET title='New name', planned_for_date='${day(5)}' WHERE id='a'`)
  db.exec("UPDATE tasks SET status='canceled' WHERE id='b'")
  await sync()
  assert.deepEqual([...google.tasks.values()].map((e) => [e.summary, e.start.date]), [['New name', day(5)]])
  db.exec("UPDATE tasks SET status='done' WHERE id='a'")
  await sync()
  assert.equal([...google.tasks.values()][0]!.summary, '✓ New name')
  db.exec("UPDATE tasks SET archived_at=1 WHERE id='a'")
  await sync()
  assert.equal(google.tasks.size, 1, 'finished work stays in the calendar')
})

test('moving the event in Google moves the task, and Qamra wins when both moved', async (t) => {
  const { db, google, task, sync, get } = await setup(t)
  task('a', { due_date: day(9), today_pick_date: day(1), today_pick_rank: 1 })
  await sync()
  const event = [...google.tasks.values()][0]!
  event.start = { date: day(4) }; event.end = { date: day(5) }
  await sync()
  assert.deepEqual({ ...get("SELECT planned_for_date p, due_date d, revision r, today_pick_date k FROM tasks WHERE id='a'") }, { p: day(4), d: day(9), r: 2, k: null })
  const writes = google.writes().length
  await sync()
  assert.equal(google.writes().length, writes, 'no echo back to Google')
  event.start = { date: day(6) }; event.end = { date: day(7) }
  db.exec(`UPDATE tasks SET planned_for_date='${day(2)}' WHERE id='a'`)
  await sync()
  assert.equal(event.start.date, day(2))
})

test('an hour given in Google is kept when the day changes, and shows in Qamra', async (t) => {
  const { db, google, task, sync, call } = await setup(t)
  task('a')
  await sync()
  const event = [...google.tasks.values()][0]!
  event.start = { dateTime: day(1) + 'T14:00:00+01:00' }; event.end = { dateTime: day(1) + 'T15:00:00+01:00' }
  await sync()
  const shown = (await call('GET', `/api/calendar/events?from=${day(0)}&to=${day(7)}`)).body.data
  assert.deepEqual(shown.map((e: any) => [e.taskId, e.allDay]), [['a', false]])
  db.exec(`UPDATE tasks SET planned_for_date='${day(3)}' WHERE id='a'`)
  await sync()
  const update = google.writes().at(-1)!.args
  assert.equal(update.allDay, undefined)
  const { hour } = zonedParts(Date.parse(day(1) + 'T14:00:00+01:00'), ZONE)
  assert.equal(update.startTime, day(3) + 'T' + String(hour).padStart(2, '0') + ':00:00')
})

test('an event deleted in Google stays deleted until the task gets another day', async (t) => {
  const { db, google, task, sync, get } = await setup(t)
  task('a')
  await sync()
  google.tasks.clear()
  await sync(); await sync()
  assert.equal(google.tasks.size, 0)
  assert.equal(get("SELECT planned_for_date p FROM tasks WHERE id='a'").p, day(1), 'the task itself is untouched')
  db.exec("UPDATE tasks SET status='done' WHERE id='a'"); await sync()
  db.exec("UPDATE tasks SET status='todo' WHERE id='a'"); await sync()
  assert.equal(google.tasks.size, 0, 'finishing and reopening does not bring it back')
  db.exec(`UPDATE tasks SET planned_for_date='${day(2)}' WHERE id='a'`)
  await sync()
  assert.equal(google.tasks.size, 1)
})

test('an event missing from the list is looked up before anything changes', async (t) => {
  const { google, task, sync, get, db } = await setup(t)
  task('a', { planned_for_date: null, due_date: day(3) })
  await sync()
  const event = [...google.tasks.values()][0]!
  google.hidden.add(event.id)
  await sync()
  const row = () => get("SELECT planned_for_date, due_date, revision FROM tasks WHERE id = 'a'")
  assert.deepEqual({ ...row() }, { planned_for_date: null, due_date: day(3), revision: 1 }, 'still on its day, so the task is left alone')
  event.start = { date: day(200) }; event.end = { date: day(201) }
  await sync()
  assert.equal(row().planned_for_date, day(200), 'moved far away in Google')
  db.exec("UPDATE calendar_task_links SET event_date = '" + day(3) + "'")
  db.exec("UPDATE tasks SET planned_for_date = '" + day(5) + "', revision = revision + 1")
  await sync()
  assert.equal(event.start.date, day(5), 'Qamra wins when both moved')
  assert.equal(row().planned_for_date, day(5))
})

test('a lost answer or a new sign-in never makes a second event', async (t) => {
  const { google, task, sync, call, signIn, get, db } = await setup(t)
  task('a')
  google.loseCreateAnswers = true
  assert.equal(await sync(), 'failed')
  assert.equal(get('SELECT error_code e FROM calendar_account').e, 'server_error')
  google.loseCreateAnswers = false
  db.exec('UPDATE calendar_account SET next_attempt_at = 0')
  await sync()
  assert.equal(google.tasks.size, 1)
  assert.equal(get('SELECT event_id e FROM calendar_task_links').e, 'g1')
  await call('POST', '/api/calendar/disconnect')
  assert.equal(google.tasks.size, 1, 'disconnecting leaves Google alone')
  assert.equal(get('SELECT COUNT(*) n FROM calendar_task_links').n, 0)
  await signIn(); await sync(); await sync()
  assert.equal(google.tasks.size, 1)
})

test('a link to a task does not make the owner’s event Qamra’s', async (t) => {
  const { google, task, sync, db } = await setup(t)
  google.tasks.set('own', { id: 'own', summary: 'External appointment', description: 'See ' + ORIGIN + '/?task=a', start: { date: day(1) }, end: { date: day(2) } })
  task('a')
  await sync(); await sync()
  db.exec("UPDATE tasks SET status='canceled' WHERE id='a'")
  await sync()
  assert.deepEqual([...google.tasks.values()].map((e) => e.summary), ['External appointment'])
})

test('a choice or policy change during a create makes no second event and hides titles', async (t) => {
  const { google, task, sync, call, env, db, get } = await setup(t)
  google.of('me@example.com').set('m1', { id: 'm1', summary: 'Dentist', start: { date: day(1) }, end: { date: day(2) } })
  task('a')
  google.during = async (tool) => {
    if (tool !== 'create_event') return
    google.during = null
    db.exec("UPDATE settings SET title_policy='alias'")
    assert.equal((await call('PATCH', '/api/calendar', { shownIds: ['me@example.com'] })).status, 200)
    assert.equal(await syncCalendar(env, { now: true }), 'idle', 'one writer at a time')
  }
  await sync()
  assert.equal(get('SELECT COUNT(*) n FROM calendar_events WHERE title IS NOT NULL').n, 0)
  assert.equal(get('SELECT event_id e FROM calendar_task_links').e, 'g1')
  await syncCalendar(env); await syncCalendar(env)
  assert.equal(google.tasks.size, 1)
  assert.deepEqual({ ...get('SELECT COUNT(*) n, COUNT(title) titles FROM calendar_events') }, { n: 1, titles: 0 })
})

test('a lost create is cleaned up when another calendar is chosen', async (t) => {
  const { google, task, sync, call, db } = await setup(t)
  task('a')
  google.loseCreateAnswers = true
  await sync()
  google.loseCreateAnswers = false
  assert.equal(google.tasks.size, 1)
  await call('PATCH', '/api/calendar', { taskCalendarId: 'me@example.com' })
  db.exec('UPDATE calendar_account SET next_attempt_at = 0')
  await sync(); await sync()
  assert.equal(google.tasks.size, 0)
  assert.equal(google.of('me@example.com').size, 1)
})

test('Disconnect wins over a sign-in that Google is still answering', async (t) => {
  const { google, call, signIn, get } = await setup(t, { connect: false })
  google.during = async () => { google.during = null; await call('POST', '/api/calendar/disconnect') }
  await assert.rejects(signIn(), { code: 'forbidden' })
  assert.deepEqual({ ...get('SELECT state, ciphertext FROM calendar_account') }, { state: 'disconnected', ciphertext: null })
})

test('calendars on later pages are found, and a new one named Qamra is used after Sync now', async (t) => {
  const { google, task, sync, call, signIn } = await setup(t, { connect: false })
  const made = google.calendars.splice(1, 1)[0]!
  await signIn()
  task('a')
  await sync()
  assert.equal(google.tasks.size, 0)
  google.calendars.push(made)
  google.calendarPages = 3
  assert.deepEqual((await call('POST', '/api/calendar/sync')).body, { ok: true, busy: false })
  assert.equal((await call('GET', '/api/calendar')).body.taskCalendarId, made.id)
  assert.equal(google.tasks.size, 1)
  google.calendarPages = 4; google.calendars.unshift({ id: 'x', summary: 'X' })
  await call('POST', '/api/calendar/sync')
  assert.equal((await call('GET', '/api/calendar')).body.taskCalendarId, made.id, 'a cut-short list proves nothing')
  assert.equal(google.tasks.size, 1)
  await call('PATCH', '/api/calendar', { taskCalendarId: null })
  await call('POST', '/api/calendar/sync')
  assert.equal((await call('GET', '/api/calendar')).body.taskCalendarId, null, 'Nowhere stays chosen')
})

test('refused writes and an overfull calendar are reported', async (t) => {
  const { google, task, call } = await setup(t)
  task('a')
  google.rejectCreates = true
  assert.deepEqual((await call('POST', '/api/calendar/sync')).body, { ok: false, busy: false })
  assert.equal((await call('GET', '/api/calendar')).body.errorCode, 'tool_error')
  google.rejectCreates = false
  for (let i = 0; i < 1251; i += 1) google.tasks.set('x' + i, { id: 'x' + i, summary: 'X', start: { date: day(2) }, end: { date: day(3) } })
  await call('POST', '/api/calendar/sync')
  assert.equal((await call('GET', '/api/calendar')).body.errorCode, 'too_many_events')
})

test('a task finished after its event moved far away is still marked', async (t) => {
  const { google, task, sync, db } = await setup(t)
  task('a')
  await sync()
  const event = [...google.tasks.values()][0]!
  event.start = { date: day(200) }; event.end = { date: day(201) }
  db.exec("UPDATE tasks SET status='done' WHERE id='a'")
  await sync()
  assert.deepEqual([event.summary, event.start.date], ['✓ Task a', day(200)])
  const calls = google.calls.filter(({ tool }) => tool === 'get_event').length
  await sync()
  assert.equal(google.calls.filter(({ tool }) => tool === 'get_event').length, calls, 'looked up once')
})

test('the owner’s own events are shown and never written', async (t) => {
  const { google, sync, call, db, task } = await setup(t)
  const mine = google.of('me@example.com')
  mine.set('m1', { id: 'm1', summary: 'Dentist', start: { dateTime: day(1) + 'T10:00:00+01:00' }, end: { dateTime: day(1) + 'T11:00:00+01:00' } })
  mine.set('m2', { id: 'm2', summary: 'Trip', start: { date: day(2) }, end: { date: day(5) } })
  google.tasks.set('own', { id: 'own', summary: 'Made by hand', start: { date: day(1) }, end: { date: day(2) } })
  task('a')
  await sync(); await sync()
  const list = async () => (await call('GET', `/api/calendar/events?from=${day(0)}&to=${day(7)}`)).body.data
  assert.deepEqual((await list()).map((e: any) => [e.title, e.firstDate, e.lastDate]), [['Made by hand', day(1), day(1)], ['Dentist', day(1), day(1)], ['Trip', day(2), day(4)]])
  assert.ok(google.writes().every(({ args }) => args.calendarId === 'qamra@group.calendar.google.com' && args.eventId !== 'own'))
  mine.delete('m1')
  db.exec("UPDATE settings SET title_policy='alias'")
  await sync()
  assert.deepEqual((await list()).map((e: any) => e.title), [null, null])
})

test('choosing another calendar moves the tasks, and none removes them', async (t) => {
  const { google, task, sync, call } = await setup(t)
  task('a')
  await sync()
  assert.equal((await call('PATCH', '/api/calendar', { taskCalendarId: 'me@example.com' })).status, 200)
  await sync(); await sync()
  assert.equal(google.tasks.size, 0)
  assert.equal(google.of('me@example.com').size, 1)
  await call('PATCH', '/api/calendar', { taskCalendarId: null, shownIds: [] })
  await sync()
  assert.equal(google.of('me@example.com').size, 0)
  assert.equal((await call('PATCH', '/api/calendar', { taskCalendarId: 'nope' })).status, 409)
})

test('an access token that ends early is renewed, and a refused renewal asks for a new sign-in', async (t) => {
  const { google, sync, call, env, db } = await setup(t)
  await sync()
  google.tokens.clear()
  assert.equal(await sync(), 'failed')
  assert.equal((await call('GET', '/api/calendar')).body.state, 'connected')
  assert.equal(await syncCalendar(env, { now: true }), 'ok')
  google.tokens.clear(); google.refreshWorks = false
  db.exec('UPDATE calendar_account SET expires_at = 1')
  assert.equal(await sync(), 'failed')
  assert.equal((await call('GET', '/api/calendar')).body.state, 'expired')
})

test('a calendar deleted in Google stops being used instead of failing forever', async (t) => {
  const { google, sync, call, db, task } = await setup(t)
  task('a')
  await sync()
  google.calendars = google.calendars.filter(({ summary }) => summary !== 'Qamra')
  google.events.delete('qamra@group.calendar.google.com')
  db.exec('UPDATE calendar_account SET calendars_at = 0')
  await sync()
  const account = (await call('GET', '/api/calendar')).body
  assert.equal(account.taskCalendarId, null)
  assert.equal(account.errorCode, null)
})

test('a large first sync is spread over passes and logs no titles', async (t) => {
  const { google, task, sync, env, logs } = await setup(t)
  for (let i = 0; i < 30; i += 1) task('t' + i)
  await sync()
  assert.equal(google.tasks.size, 12)
  await syncCalendar(env); await syncCalendar(env)
  assert.equal(google.tasks.size, 30)
  assert.ok(!logs.join('\n').includes('Task t'))
})

test('planning rules: incomplete lists prove nothing, and copies are ignored', () => {
  const task: SyncTask = { id: 'a', title: 'A', revision: 1, done: false, day: day(1), live: true }
  const link: TaskLink = { taskId: 'a', calendarId: 'c', eventId: 'e', eventDate: day(1), eventTitle: 'A', removed: false }
  const event: RemoteEvent = { id: 'e', title: 'A', date: day(1), time: null, taskId: 'a' }
  const plan = (input: Partial<Parameters<typeof planSync>[0]>) => planSync({ today, calendarId: 'c', tasks: [task], links: [link], remote: [event], complete: true, ...input }).map(({ kind }) => kind)
  assert.deepEqual(plan({}), [])
  assert.deepEqual(plan({ remote: [] }), ['check'])
  assert.deepEqual(plan({ remote: [], complete: false }), [])
  assert.deepEqual(plan({ remote: [], links: [], complete: false }), [])
  const deleted = { ...link, removed: true, eventDate: day(2) }
  assert.deepEqual(plan({ remote: [], links: [deleted] }), ['create'])
  assert.deepEqual(plan({ remote: [], links: [deleted], complete: false }), [])
  assert.deepEqual(plan({ remote: [event, { ...event, id: 'copy', date: day(4) }] }), [])
  assert.deepEqual(plan({ remote: [{ ...event, title: 'My name for it' }] }), [], 'a name given in Google stays')
  assert.deepEqual(plan({ tasks: [] }), ['delete'])
})

test('events are placed on days in the planning zone', () => {
  const at = (start: object, end: object) => readEvent({ id: 'e', start, end }, ZONE, ORIGIN)!
  const midnight = at({ dateTime: '2027-01-05T22:00:00+01:00' }, { dateTime: '2027-01-06T00:00:00+01:00' })
  assert.equal(midnight.firstDate, midnight.lastDate)
  assert.equal(readEvent({ id: 'e', status: 'cancelled', start: { date: '2027-01-05' } }, ZONE, ORIGIN), null)
  const tag = '0123456789abcdef'
  assert.equal(taskIdIn('Planned in Qamra<br>' + syncId('t_1-2.b', tag) + '</p>', tag), 't_1-2.b')
  assert.equal(taskIdIn(ORIGIN + '/?task=t_1', tag), null)
  assert.equal(taskIdIn(syncId('t_1', 'fedcba9876543210'), tag), null)
})
