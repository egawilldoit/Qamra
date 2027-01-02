import { Hono } from 'hono'
import { z } from 'zod'
import type { CalendarAccountDto, CalendarEventDto, CalendarEventsDto, CalendarFeedDto } from '../../shared/api'
import { all, readSettings } from '../../db/rows'
import { daysBetween } from '../../domain/time'
import { calendarConfigured, chooseCalendars, connectCalendar, disconnectCalendar, readAccount, storedCalendars, syncCalendar } from '../calendar'
import { createFeed, readFeed, removeFeed } from '../calendar-feed'
import { connectError } from '../connections'
import { ApiError, invalid } from '../errors'
import { type AppEnv, planDate, readBody, readQuery } from './input'

export const calendarRoutes = new Hono<AppEnv>()

const choices = z.strictObject({
  shownIds: z.array(z.string().min(1).max(1024)).max(50).optional(),
  taskCalendarId: z.string().min(1).max(1024).nullable().optional(),
})

calendarRoutes.get('/calendar', async (c) => {
  const [row, tasks] = await Promise.all([
    readAccount(c.env.DB),
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM calendar_task_links WHERE event_id IS NOT NULL AND removed = 0').first<{ n: number }>(),
  ])
  return c.json({
    configured: calendarConfigured(c.env), state: row.state, taskCalendarId: row.task_calendar_id,
    calendars: storedCalendars(row).map(({ id, name, shown }) => ({ id, name, shown })),
    taskCount: tasks?.n ?? 0, lastSuccessAt: row.last_success_at, errorCode: row.error_code,
  } satisfies CalendarAccountDto)
})

calendarRoutes.get('/calendar/events', async (c) => {
  const { from, to } = readQuery(c, z.object({ from: planDate, to: planDate }))
  if (to < from || daysBetween(from, to) > 92) throw invalid('Ask for 1 to 93 days.')
  const db = c.env.DB
  const [settings, account, data] = await Promise.all([
    readSettings(db),
    readAccount(db),
    all<Omit<CalendarEventDto, 'allDay'> & { allDay: number }>(db.prepare(
      `SELECT calendar_id AS calendarId, event_id AS id, title, all_day AS allDay, starts_at AS startsAt, ends_at AS endsAt, first_date AS firstDate, last_date AS lastDate, url, task_id AS taskId
       FROM calendar_events WHERE last_date >= ?1 AND first_date <= ?2 ORDER BY first_date, all_day DESC, starts_at, calendar_id, event_id LIMIT 500`,
    ).bind(from, to)),
  ])
  return c.json({ zone: settings.planning_zone, state: account.state, data: data.map((event) => ({ ...event, allDay: event.allDay === 1 })) } satisfies CalendarEventsDto)
})

calendarRoutes.get('/calendar/feed', async (c) => c.json((await readFeed(c.env)) satisfies CalendarFeedDto))

calendarRoutes.post('/calendar/feed', async (c) => {
  await createFeed(c.env, (await readBody(c, z.strictObject({ replace: z.boolean() }))).replace)
  return c.json((await readFeed(c.env)) satisfies CalendarFeedDto)
})

calendarRoutes.delete('/calendar/feed', async (c) => {
  await removeFeed(c.env)
  return c.json({ on: false, url: null } satisfies CalendarFeedDto)
})

calendarRoutes.post('/calendar/connect', async (c) => {
  try {
    return c.json({ authorizeUrl: await connectCalendar(c.env, c.get('subject')) })
  } catch (error) {
    throw connectError(error)
  }
})

calendarRoutes.post('/calendar/disconnect', async (c) => c.json(await disconnectCalendar(c.env)))

calendarRoutes.post('/calendar/sync', async (c) => {
  const result = await syncCalendar(c.env, { now: true })
  return c.json({ ok: result === 'ok', busy: result === 'idle' })
})

calendarRoutes.patch('/calendar', async (c) => {
  const result = await chooseCalendars(c.env, await readBody(c, choices))
  if (result === 'too_many') throw invalid('Show at most 6 calendars.')
  if (result === 'unknown') throw new ApiError(409, 'revision_conflict', 'That calendar is no longer in your Google account. Sync and try again.')
  c.executionCtx.waitUntil(syncCalendar(c.env))
  return c.json({ ok: true })
})
