import { addDays, daysBetween, zonedParts, type ZonedParts } from './time'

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

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
const mod = (n: number, m: number) => ((n % m) + m) % m

function offsetOf(instant: number, p: ZonedParts): number {
  const local = new Date(0)
  local.setUTCFullYear(p.year, p.month - 1, p.day)
  local.setUTCHours(p.hour % 24, p.minute, p.second, 0)
  return local.getTime() - (instant - mod(instant, 1000))
}

function offsetAt(instant: number, zone: string): number {
  return offsetOf(instant, zonedParts(instant, zone))
}

/** End of an interval with a constant UTC offset, cut short at a clock change such as DST. */
function stableEnd(cursor: number, end: number, offset: number, zone: string): number {
  // Clock changes are weeks or months apart; limit each check to four weeks.
  const limit = Math.min(end, cursor + 4 * WEEK_MS)
  if (limit - 1 <= cursor || offsetAt(limit - 1, zone) === offset) return limit
  let lo = cursor
  let hi = limit - 1
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (offsetAt(mid, zone) === offset) lo = mid
    else hi = mid
  }
  return hi
}

function walkStableHours(
  start: number,
  end: number,
  offset: number,
  matrix: number[][],
  scale: number,
  days: Map<number, number> | null,
  repeat = 1,
): void {
  let cursor = start
  while (cursor < end) {
    const local = cursor + offset
    const next = Math.min(end, cursor + HOUR_MS - mod(local, HOUR_MS))
    const ms = next - cursor
    const day = Math.floor(local / DAY_MS)
    const hour = Math.floor(mod(local, DAY_MS) / HOUR_MS)
    // 1970-01-01 was a Thursday.
    const row = matrix[mod(day + 3, 7)]
    if (row) row[hour] = (row[hour] ?? 0) + ms * scale * repeat
    if (days) days.set(day, (days.get(day) ?? 0) + ms)
    cursor = next
  }
}

function distribute(
  matrix: number[][],
  s: SessionSpan,
  zone: string,
  from: number,
  to: number,
  now: number,
  days: Map<number, number> | null,
): void {
  const sessionEnd = s.endedAt ?? Math.max(now, s.startedAt)
  const end = Math.min(sessionEnd, to)
  let cursor = Math.max(s.startedAt, from)
  if (end <= cursor) return
  const wall = Math.max(0, sessionEnd - s.startedAt)
  const total = s.durationSeconds ?? Math.round(wall / 1000)
  // Seconds counted per millisecond of wall time.
  const scale = wall > 0 ? total / wall : 0

  while (cursor < end) {
    const offset = offsetAt(cursor, zone)
    const limit = stableEnd(cursor, end, offset, zone)
    const weeks = Math.floor((limit - cursor) / WEEK_MS)
    if (weeks >= 2) {
      // With a constant offset, every full week repeats the same weekdays and hours.
      const weekDays = days ? new Map<number, number>() : null
      walkStableHours(cursor, cursor + WEEK_MS, offset, matrix, scale, weekDays, weeks)
      if (days && weekDays) {
        for (let w = 0; w < weeks; w++) {
          for (const [day, ms] of weekDays) {
            const key = day + w * 7
            days.set(key, (days.get(key) ?? 0) + ms)
          }
        }
      }
      cursor += weeks * WEEK_MS
    }
    walkStableHours(cursor, limit, offset, matrix, scale, days)
    cursor = limit
  }
}

/**
 * Adds a session's time to a 7 (Mon..Sun) x 24 hour matrix in zone, splitting it at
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
  distribute(matrix, s, zone, from, to, now, null)
}

/**
 * Adds the session to the rhythm matrix and splits its counted seconds across local days.
 * The daily parts sum exactly to seconds.
 */
export function distributeSession(
  matrix: number[][],
  s: SessionSpan,
  zone: string,
  from: number,
  to: number,
  now: number,
  seconds: number,
): Map<string, number> {
  const raw = new Map<number, number>()
  distribute(matrix, s, zone, from, to, now, raw)
  const result = new Map<string, number>()
  const entries = [...raw].sort((a, b) => a[0] - b[0])
  const date = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10)
  if (entries.length === 1) {
    result.set(date(entries[0]![0]), seconds)
    return result
  }
  const span = entries.reduce((sum, [, ms]) => sum + ms, 0)
  let seen = 0
  let assigned = 0
  entries.forEach(([day, ms], i) => {
    seen += ms
    const upTo = i === entries.length - 1 ? seconds : Math.round((seconds * seen) / span)
    result.set(date(day), upTo - assigned)
    assigned = upTo
  })
  return result
}

export function emptyRhythm(): number[][] {
  return Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
}

/** Percent change, or null when the previous value is zero. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}
