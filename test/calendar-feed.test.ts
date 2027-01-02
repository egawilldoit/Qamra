import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { calendarFeed } from '../src/domain/calendar-feed.ts'
import worker from '../src/worker/index.ts'

const ORIGIN = 'https://qamra.test'
const LOCAL = 'http://127.0.0.1:8787'

function d1(db: DatabaseSync) {
  const statement = (sql: string, params: unknown[] = []): any => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => db.prepare(sql).get(...(params as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(params as never[])).changes) } }),
  })
  return { prepare: (sql: string) => statement(sql) }
}

function setup(t: { after: (fn: () => void) => void }) {
  const db = new DatabaseSync(':memory:')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  db.exec("UPDATE settings SET planning_zone='Africa/Casablanca'")
  db.exec("INSERT INTO projects (id,name,sort_order,status,created_at,updated_at) VALUES ('p1','Secret project',1,'active',1,1)")
  db.exec("INSERT INTO projects (id,name,sort_order,status,archived,created_at,updated_at) VALUES ('old','Old',2,'archived',1,1,1)")
  const shared = { DB: d1(db), ASSETS: { fetch: async () => new Response('<html>app</html>') }, GRANT_KEYS: JSON.stringify({ 1: Buffer.alloc(32, 7).toString('base64') }) }
  const live: any = { ...shared, APP_ORIGIN: ORIGIN, ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: 'aud', OWNER_EMAIL: 'owner@example.invalid' }
  const local: any = { ...shared, APP_ORIGIN: LOCAL, QAMRA_LOCAL_E2E: '1' }
  const context: any = { waitUntil() {}, passThroughOnException() {}, props: {} }
  const logs: string[] = []
  const real = { log: console.log, error: console.error }
  console.log = console.error = (...parts: unknown[]) => { logs.push(parts.join(' ')) }
  t.after(() => { Object.assign(console, real) })
  /** As the internet sees a deployment: no Access token. */
  const outside = async (path: string, init?: RequestInit) => worker.fetch(new Request(ORIGIN + path, init) as any, live, context)
  /** As the signed-in owner, through the loopback test mode. */
  const owner = async (method: string, path: string, body?: unknown) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const response = await worker.fetch(new Request(LOCAL + path, {
      method, ...(text ? { body: text } : {}),
      headers: { origin: LOCAL, 'x-qamra-request': '1', ...(text ? { 'content-type': 'application/json', 'content-length': String(text.length) } : {}) },
    }) as any, local, context)
    return { status: response.status, body: (await response.json()) as any }
  }
  const pathOf = (url: string) => new URL(url).pathname
  const task = (id: string, changes: Record<string, unknown> = {}) => {
    const row = { id, project_id: 'p1', title: 'Task ' + id, status: 'todo', created_at: 1, updated_at: Date.UTC(2027, 0, 2, 10, 20, 30), ...changes }
    db.prepare(`INSERT INTO tasks (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...(Object.values(row) as never[]))
  }
  return { db, live, local, outside, owner, pathOf, task, logs, context }
}

/** Undoes folding and reads each event into its fields. */
const events = (ics: string) => ics.replaceAll('\r\n ', '').split('BEGIN:VEVENT\r\n').slice(1).map((block) =>
  Object.fromEntries(block.split('\r\n').filter((line) => line.includes(':')).map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)])))

test('the file follows RFC 5545: line ends, folding, escaping and a stable UID', () => {
  const title = 'Pay rent; call Ali, \\ ask\r\nBEGIN:VALARM ' + 'قمرة 🌙 '.repeat(20)
  const ics = calendarFeed([{ id: 't-1', title, done: false, day: '2027-01-05', updatedAt: Date.UTC(2027, 0, 2, 10, 20, 30) }])
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:') && ics.endsWith('\r\nEND:VCALENDAR\r\n'))
  assert.equal(ics.replaceAll('\r\n', '').match(/[\r\n]/), null)
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line)
  assert.ok(!ics.includes('\uFFFD'))
  const [event] = events(ics)
  assert.equal(event!.UID, 't-1@qamra')
  assert.equal(event!.DTSTAMP, '20270102T102030Z')
  // A line break in a title cannot start a property of its own.
  assert.equal(event!.SUMMARY, 'Pay rent\\; call Ali\\, \\\\ ask BEGIN:VALARM ' + 'قمرة 🌙 '.repeat(20).trim())
  assert.equal(events(calendarFeed([{ id: 't-1', title: 'Renamed', done: true, day: '2027-02-01', updatedAt: 0 }]))[0]!.UID, 't-1@qamra')
})

test('a day stays the same day when the year, February or the Ramadan clock changes', () => {
  const span = (day: string) => { const [e] = events(calendarFeed([{ id: 'a', title: 'A', done: false, day, updatedAt: 0 }])); return [e!['DTSTART;VALUE=DATE'], e!['DTEND;VALUE=DATE']] }
  assert.deepEqual(span('2027-12-31'), ['20271231', '20280101'])
  assert.deepEqual(span('2028-02-28'), ['20280228', '20280229'])
  assert.deepEqual(span('9999-12-30'), ['99991230', '99991231'])
  assert.deepEqual(span('9999-12-31'), ['99991231', undefined])
  // Morocco turned its clocks on these Sundays.
  assert.deepEqual(span('2026-02-15'), ['20260215', '20260216'])
  assert.deepEqual(span('2026-03-22'), ['20260322', '20260323'])
  // No time and no zone anywhere, so no reader can shift the day.
  assert.ok(!/TZID|DTSTART:|DTEND:/.test(calendarFeed([{ id: 'a', title: 'A', done: false, day: '2026-03-22', updatedAt: 0 }])))
  assert.deepEqual(events(calendarFeed([{ id: 'a', title: 'A', done: false, day: '2027-02-31', updatedAt: 0 }, { id: 'b', title: 'B', done: false, day: '2027-03-01', updatedAt: 0 }])).map((e) => e.UID), ['b@qamra'])
})

test('the feed holds every live task with a date, and only its title and day', async (t) => {
  const { owner, outside, pathOf, task } = setup(t)
  task('planned', { planned_for_date: '2027-03-01', due_date: '2027-03-09', description: 'private note', blocked_reason: 'private reason', estimate_minutes: 45 })
  task('due', { due_date: '2030-06-01', start_date: '2030-05-01' })
  task('start', { start_date: '2027-04-01' })
  task('late', { planned_for_date: '2026-01-01', status: 'blocked' })
  task('done', { planned_for_date: '2027-01-01', status: 'done' })
  task('nodate')
  task('canceled', { planned_for_date: '2027-03-01', status: 'canceled' })
  task('someday', { planned_for_date: '2027-03-01', someday: 1 })
  task('archived', { planned_for_date: '2027-03-01', archived_at: 1 })
  task('oldproject', { planned_for_date: '2027-03-01', project_id: 'old' })
  const { body } = await owner('POST', '/api/calendar/feed', { replace: false })
  const response = await outside(pathOf(body.url))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(response.headers.get('x-robots-tag')!, /noindex/)
  const ics = await response.text()
  assert.deepEqual(events(ics).map((e) => [e.UID, e['DTSTART;VALUE=DATE'], e.SUMMARY]), [
    ['due@qamra', '20300601', 'Task due'],
    ['start@qamra', '20270401', 'Task start'],
    ['planned@qamra', '20270301', 'Task planned'],
    ['late@qamra', '20260101', 'Task late'],
    ['done@qamra', '20270101', '✓ Task done'],
  ])
  assert.ok(!/private|secret|estimate|DESCRIPTION|URL|CATEGORIES/i.test(ics))
  const head = await outside(pathOf(body.url), { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('a wrong, replaced or turned-off link is a plain 404, and the token is stored encrypted and never logged', async (t) => {
  const { db, owner, outside, pathOf, logs, live, context } = setup(t)
  assert.deepEqual((await owner('GET', '/api/calendar/feed')).body, { on: false, url: null })
  const first = (await owner('POST', '/api/calendar/feed', { replace: false })).body.url as string
  assert.match(pathOf(first), /^\/calendar-feed\/[A-Za-z0-9_-]{43}\.ics$/)
  // Pressing the button again, or in an old tab, keeps the link that Google already has.
  assert.equal((await owner('POST', '/api/calendar/feed', { replace: false })).body.url, first)
  assert.equal((await owner('GET', '/api/calendar/feed')).body.url, first)
  const gone = async (path: string, init?: RequestInit) => {
    const response = await outside(path, init)
    assert.deepEqual([response.status, response.headers.get('content-type'), await response.text()], [404, 'text/plain; charset=utf-8', 'Not found'], path)
  }
  const token = pathOf(first).slice('/calendar-feed/'.length, -4)
  const stored = JSON.stringify(db.prepare('SELECT * FROM calendar_feed').all())
  assert.ok(!stored.includes(token))
  for (const path of ['/calendar-feed/', '/calendar-feed/x.ics', '/calendar-feed/' + 'A'.repeat(43) + '.ics', pathOf(first) + '/x', '/calendar-feed/' + token]) await gone(path)
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) await gone(pathOf(first), { method })
  // Another address of the same Worker does not serve it.
  assert.equal((await worker.fetch(new Request('https://qamra.other.test' + pathOf(first)) as any, live, context)).status, 404)

  const second = (await owner('POST', '/api/calendar/feed', { replace: true })).body.url as string
  assert.notEqual(second, first)
  await gone(pathOf(first))
  assert.equal((await outside(pathOf(second))).status, 200)
  assert.deepEqual((await owner('DELETE', '/api/calendar/feed')).body, { on: false, url: null })
  await gone(pathOf(second))

  const third = pathOf((await owner('POST', '/api/calendar/feed', { replace: false })).body.url)
  db.exec('ALTER TABLE tasks RENAME TO tasks_away')
  assert.equal((await outside(third)).status, 503)
  assert.equal(logs.length, 1)
  assert.ok(!logs[0]!.includes(third.slice(15, 58)))
})

test('the link stays on when its stored copy cannot be read, and is refused without a key', async (t) => {
  const { db, local, owner, outside, pathOf } = setup(t)
  const { url } = (await owner('POST', '/api/calendar/feed', { replace: false })).body
  db.exec("UPDATE calendar_feed SET key_version = 9")
  assert.deepEqual((await owner('GET', '/api/calendar/feed')).body, { on: true, url: null })
  assert.equal((await outside(pathOf(url))).status, 200)
  delete local.GRANT_KEYS
  const refused = await owner('POST', '/api/calendar/feed', { replace: true })
  assert.deepEqual([refused.status, refused.body.error.code], [503, 'not_configured'])
  assert.equal((await outside(pathOf(url))).status, 200)
})

test('without a sign-in nothing but the feed answers, also with a valid link', async (t) => {
  const { owner, outside, pathOf } = setup(t)
  const feed = pathOf((await owner('POST', '/api/calendar/feed', { replace: false })).body.url)
  const paths = [
    '/', '/index.html', '/assets/app.js', '/sw.js', '/settings/connections', '/calendar-feedx', '/Calendar-Feed/x.ics', '//calendar-feed/x',
    '/api/calendar', '/api/calendar/feed', '/api/calendar/events?from=2027-01-01&to=2027-01-02', '/api/native/today', '/api/native/tasks', '/api/native/money/summary',
    '/api/settings', '/api/connections', '/api/search?q=task', '/api/oauth/google/callback?state=x&code=y', '/api/oauth/t3/callback', '/api' + feed,
    '/calendar-feed/../api/settings', '/calendar-feed/%2e%2e/api/settings', feed + '/../../api/settings', '/?feed=' + feed,
  ]
  for (const path of paths) assert.equal((await outside(path)).status, 401, path)
  for (const method of ['POST', 'DELETE']) assert.equal((await outside('/api/calendar/feed', { method, headers: { origin: ORIGIN, 'x-qamra-request': '1' } })).status, 401)
  // An encoded slash stays inside the feed path and finds nothing there.
  assert.equal((await outside('/calendar-feed/..%2Fapi%2Fsettings')).status, 404)
})

test('a large list stays bounded, and open tasks are kept before finished ones', async (t) => {
  const { owner, outside, pathOf, task } = setup(t)
  for (let i = 0; i < 600; i += 1) task('d' + i, { planned_for_date: '2027-05-01', status: 'done' })
  for (let i = 0; i < 50; i += 1) task('o' + i, { planned_for_date: '2026-01-01' })
  const found = events(await (await outside(pathOf((await owner('POST', '/api/calendar/feed', { replace: false })).body.url))).text())
  assert.equal(found.length, 500)
  assert.equal(found.filter((e) => e.UID!.startsWith('o')).length, 50)
})

test('a task with hours is an event at those hours, and one without stays all-day under the same UID', async (t) => {
  const { owner, outside, pathOf, task, db } = setup(t)
  task('timed', { planned_for_date: '2027-01-05', start_time: '09:00', end_time: '10:30' })
  task('plain', { planned_for_date: '2027-01-05' })
  task('due', { due_date: '2027-01-05' })
  // Left behind by the release before this one: the day is gone, so the hours mean nothing.
  task('orphan', { due_date: '2027-01-06', start_time: '09:00', end_time: '10:30' })
  const path = pathOf((await owner('POST', '/api/calendar/feed', { replace: false })).body.url)
  const read = async () => { const ics = await (await outside(path)).text(); return { ics, byId: new Map(events(ics).map((e) => [e.UID, e])) } }
  const { ics, byId } = await read()
  assert.equal(byId.get('timed@qamra')!['DTSTART;TZID=Africa/Casablanca'], '20270105T090000')
  assert.equal(byId.get('timed@qamra')!['DTEND;TZID=Africa/Casablanca'], '20270105T103000')
  for (const id of ['plain', 'due']) assert.equal(byId.get(id + '@qamra')!['DTSTART;VALUE=DATE'], '20270105', id)
  assert.equal(byId.get('orphan@qamra')!['DTSTART;VALUE=DATE'], '20270106')
  // The zone comes once and before the events that name it.
  assert.equal(ics.split('BEGIN:VTIMEZONE').length, 2)
  assert.ok(ics.indexOf('END:VTIMEZONE') < ics.indexOf('BEGIN:VEVENT'))
  db.exec("UPDATE tasks SET start_time=NULL,end_time=NULL WHERE id='timed'")
  const after = await read()
  assert.equal(after.byId.get('timed@qamra')!['DTSTART;VALUE=DATE'], '20270105')
  assert.ok(!after.ics.includes('VTIMEZONE'))
  // Another planning zone is written in UTC, which needs no zone rules.
  db.exec("UPDATE tasks SET start_time='09:00',end_time='10:30' WHERE id='timed'")
  db.exec("UPDATE settings SET planning_zone='Europe/Paris'")
  const paris = await read()
  assert.deepEqual([paris.byId.get('timed@qamra')!.DTSTART, paris.byId.get('timed@qamra')!.DTEND], ['20270105T080000Z', '20270105T093000Z'])
})

test('the hours are the same in winter, in summer and during Ramadan, whatever zone data this runtime has', (t) => {
  // Ramadan 2027 runs from about 8 February to 9 March. Node may still believe the clock changes then.
  const days = ['2027-01-02', '2027-02-07', '2027-02-08', '2027-02-20', '2027-03-09', '2027-03-14', '2027-07-01', '2028-02-10', '2030-01-10']
  const ics = () => calendarFeed(days.map((day) => ({ id: day, title: 'A', done: false, day, start: '09:00', end: '23:59', updatedAt: 0 })))
  const written = ics()
  assert.deepEqual(events(written).map((e) => e['DTSTART;TZID=Africa/Casablanca']), days.map((day) => day.replaceAll('-', '') + 'T090000'))
  // The last rule says GMT and has no end, and no rule mentions summer time.
  const rules = written.slice(written.indexOf('BEGIN:VTIMEZONE'), written.indexOf('END:VTIMEZONE'))
  assert.match(rules, /DTSTART:20260920T020000\r\nTZOFFSETFROM:\+0100\r\nTZOFFSETTO:\+0000\r\n[^]*$/)
  assert.ok(!/RRULE|DAYLIGHT/.test(rules))
  // No zone lookup happens at all.
  const real = Intl.DateTimeFormat
  t.after(() => { Intl.DateTimeFormat = real })
  Intl.DateTimeFormat = (() => { throw new Error('zone data was used') }) as any
  assert.equal(ics(), written)
})
