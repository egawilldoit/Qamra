import { addDays, localDate, zonedParts } from './time'

/** The hours of a task: local HH:MM on its planned day. They are kept as typed and never shifted between time zones. */

const DAY_MINUTES = 24 * 60
const DEFAULT_LENGTH = 60

export const isClock = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
/** A task ends on the day it starts, so nothing runs past 23:59. */
const clockOf = (minutes: number) => {
  const m = Math.min(minutes, DAY_MINUTES - 1)
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
}

/** What is wrong with a day and its hours, or null. Hours are optional, a lone start or end is not. */
export function timesProblem(day: string | null, start: string | null, end: string | null): string | null {
  if (!start && !end) return null
  if (!start || !end) return 'Give both a start and an end time.'
  if (!day) return 'A time needs a day.'
  return end > start ? null : 'The end must be after the start, on the same day.'
}

export const lengthOf = (start: string | null, end: string | null) => (start && end && end > start ? minutesOf(end) - minutesOf(start) : DEFAULT_LENGTH)

/** length is what the owner last chose, so a start moved late and back again does not shorten the task. */
export type When = { day: string; start: string; end: string; length: number }

export const withStart = (when: When, start: string): When => ({ ...when, start, end: start ? clockOf(minutesOf(start) + when.length) : when.end })
export const withEnd = (when: When, end: string): When => ({ ...when, end, length: when.start && end > when.start ? lengthOf(when.start, end) : when.length })

/**
 * Day and hours for a new task: the next half hour, for an hour. Close to midnight the hour is cut at 23:59,
 * and in the last half hour of the day there is nothing left to plan, so it becomes 09:00 on the next day.
 */
export function suggestWhen(now: number, zone: string, viewed?: string): When {
  const today = localDate(now, zone)
  const { hour, minute } = zonedParts(now, zone)
  const next = (Math.floor((hour * 60 + minute) / 30) + 1) * 30
  const over = next >= DAY_MINUTES
  const day = viewed && viewed !== today ? viewed : over ? addDays(today, 1) : today
  return withStart({ day, start: '', end: '', length: DEFAULT_LENGTH }, over ? '09:00' : clockOf(next))
}

export const formatTimes = (start: string, end: string) => start + '–' + end
