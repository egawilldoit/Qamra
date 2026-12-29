import { addDays, daysBetween, localDate, startOfLocalDay } from './time'

export const WORK_RANGES = ['7d', '30d', '90d', 'ytd', 'all'] as const
export type WorkRange = (typeof WORK_RANGES)[number]

export type DateWindow = {
  startDate: string
  endDate: string
  dayCount: number
  previous: { startDate: string; endDate: string } | null
}

/** Inclusive local-date window for a range, plus the equal-length window just before it. */
export function workWindow(range: WorkRange, today: string, firstDate: string | null): DateWindow {
  let startDate: string
  if (range === '7d') startDate = addDays(today, -6)
  else if (range === '30d') startDate = addDays(today, -29)
  else if (range === '90d') startDate = addDays(today, -89)
  else if (range === 'ytd') startDate = today.slice(0, 4) + '-01-01'
  else startDate = firstDate !== null && firstDate < today ? firstDate : today
  const dayCount = daysBetween(startDate, today) + 1
  const previous =
    range === 'all'
      ? null
      : { startDate: addDays(startDate, -dayCount), endDate: addDays(startDate, -1) }
  return { startDate, endDate: today, dayCount, previous }
}

/** Monday of the week containing the date. */
export function mondayOf(date: string): string {
  const dow = new Date(date + 'T00:00:00Z').getUTCDay()
  return addDays(date, -((dow + 6) % 7))
}

/** 0 = Monday .. 6 = Sunday. */
export function weekdayIndex(date: string): number {
  return (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7
}

export type SessionSpan = {
  startedAt: number
  endedAt: number | null
  durationSeconds: number | null
}

/**
 * Seconds of a session that fall inside [from, to). A running session counts up to `now`.
 * When the stored duration differs from the wall-clock length, the overlap is scaled to it.
 */
export function sessionSecondsWithin(s: SessionSpan, from: number, to: number, now: number): number {
  const end = s.endedAt ?? Math.max(now, s.startedAt)
  const wall = Math.max(0, end - s.startedAt)
  const total = s.durationSeconds ?? Math.round(wall / 1000)
  if (total <= 0) return 0
  const overlap = Math.min(end, to) - Math.max(s.startedAt, from)
  if (overlap <= 0) return 0
  if (wall <= 0 || overlap >= wall) return total
  return Math.round((total * overlap) / wall)
}

/**
 * Adds a session's time to a 7 (Mon..Sun) x 24 hour matrix in `zone`, splitting it at
 * local hour boundaries. Only the part inside [from, to) is counted.
 */
export function addSessionToRhythm(
  matrix: number[][],
  s: SessionSpan,
  zone: string,
  from: number,
  to: number,
  now: number,
): void {
  const end = Math.min(s.endedAt ?? Math.max(now, s.startedAt), to)
  let cursor = Math.max(s.startedAt, from)
  if (end <= cursor) return
  const wall = Math.max(0, (s.endedAt ?? Math.max(now, s.startedAt)) - s.startedAt)
  const total = s.durationSeconds ?? Math.round(wall / 1000)
  const scale = wall > 0 ? (total * 1000) / wall : 1
  let guard = 0
  while (cursor < end && guard++ < 24 * 400) {
    const date = localDate(cursor, zone)
    // Next local midnight, and the next whole hour, whichever comes first.
    const nextMidnight = startOfLocalDay(addDays(date, 1), zone)
    let next = Math.min(end, nextMidnight)
    // Walk to the next local hour change within this day (handles DST shifts).
    const hour = hourOf(cursor, zone)
    let probe = cursor
    while (probe < next && hourOf(probe, zone) === hour) probe += 5 * 60_000
    if (probe < next) {
      let lo = probe - 5 * 60_000
      let hi = probe
      while (hi - lo > 1000) {
        const mid = Math.floor((lo + hi) / 2)
        if (hourOf(mid, zone) === hour) lo = mid
        else hi = mid
      }
      next = hi
    }
    if (next <= cursor) next = Math.min(end, cursor + 60_000)
    const row = matrix[weekdayIndex(date)]
    if (row) row[hour] = (row[hour] ?? 0) + ((next - cursor) * scale) / 1000
    cursor = next
  }
}

function hourOf(instant: number, zone: string): number {
  const text = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(instant)
  return Number(text) % 24
}

export function emptyRhythm(): number[][] {
  return Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
}

/** Percent change, or null when the previous value is zero. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}
