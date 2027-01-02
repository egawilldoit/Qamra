import { isOpenTaskState } from './status'
import type { ItemState } from './types'

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string): Intl.DateTimeFormat {
  const cached = formatters.get(zone)
  if (cached) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  formatters.set(zone, formatter)
  return formatter
}

export type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export function zonedParts(instant: number, zone: string): ZonedParts {
  const parts = formatterFor(zone).formatToParts(new Date(instant))
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value)
        break
      case 'minute':
        minute = Number(part.value)
        break
      case 'second':
        second = Number(part.value)
        break
    }
  }
  return { year, month, day, hour, minute, second }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

type PlanDate = { year: number; month: number; day: number }

function parsePlanDate(value: string): PlanDate | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const check = new Date(0)
  check.setUTCHours(0, 0, 0, 0)
  check.setUTCFullYear(year, month - 1, day)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

function planDateToUtc(date: PlanDate): number {
  const value = new Date(0)
  value.setUTCHours(0, 0, 0, 0)
  value.setUTCFullYear(date.year, date.month - 1, date.day)
  return value.getTime()
}

export function isValidZone(zone: string): boolean {
  try {
    formatterFor(zone)
    return true
  } catch {
    return false
  }
}

export function localDate(instant: number, zone: string): string {
  const { year, month, day } = zonedParts(instant, zone)
  return formatYmd(year, month, day)
}

export function isPlanDate(value: string): boolean {
  return parsePlanDate(value) !== null
}

/** Whole days from one plan date to a later one. Negative when it lies before. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export function addDays(date: string, days: number): string {
  const parsed = parsePlanDate(date)
  if (!parsed) throw new RangeError(`Invalid plan date: ${date}`)
  const value = new Date(planDateToUtc(parsed))
  value.setUTCDate(value.getUTCDate() + days)
  return formatYmd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate())
}

export function startOfLocalDay(date: string, zone: string): number {
  const parsed = parsePlanDate(date)
  if (!parsed) throw new RangeError(`Invalid plan date: ${date}`)
  const center = planDateToUtc(parsed)
  const hourMs = 3_600_000
  let low = center - 36 * hourMs
  let high = center + 36 * hourMs
  while (localDate(low, zone) >= date) low -= 24 * hourMs
  while (localDate(high, zone) < date) high += 24 * hourMs
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (localDate(middle, zone) < date) {
      low = middle
    } else {
      high = middle
    }
  }
  return high
}

export function isOverdue(
  dueDate: string | null | undefined,
  state: ItemState,
  now: number,
  zone: string,
): boolean {
  if (dueDate == null) return false
  if (!isPlanDate(dueDate)) return false
  if (!isOpenTaskState(state)) return false
  return localDate(now, zone) > dueDate
}

export function localHour(instant: number, zone: string): number {
  return zonedParts(instant, zone).hour % 24
}

export function isQuietHour(
  instant: number,
  zone: string,
  start: number | null,
  end: number | null,
): boolean {
  if (start === null || end === null || start === end) return false
  const hour = localHour(instant, zone)
  if (start < end) return hour >= start && hour < end
  return hour >= start || hour < end
}


/**
 * Turns a day and HH:MM in the zone into an instant. An hour that happens twice means the first time, and one the
 * clock skips is counted from before the change (RFC 5545, 3.3.5). Zone lookups are slow, so each is made once.
 */
export function localClock(zone: string): (date: string, clock: string) => number {
  const dayMs = 86_400_000
  const known = new Map<number, number>()
  const offsetAt = (at: number): number => {
    let offset = known.get(at)
    if (offset === undefined) {
      const p = zonedParts(at, zone)
      offset = Date.parse(formatYmd(p.year, p.month, p.day) + 'T00:00:00Z') + ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 - at
      known.set(at, offset)
    }
    return offset
  }
  return (date, clock) => {
    const midnight = Date.parse(date + 'T00:00:00Z')
    const wanted = Date.parse(date + 'T' + clock + ':00Z')
    // No zone is a whole day away from UTC, so these two lie on either side of this local day.
    const before = offsetAt(midnight - dayMs)
    const after = offsetAt(midnight + 2 * dayMs)
    if (before === after || offsetAt(wanted - before) === before) return wanted - before
    return offsetAt(wanted - after) === after ? wanted - after : wanted - before
  }
}

/** Local wall-clock hour, correcting any offset transition after midnight. */
export function localHourStart(date:string,hour:number,zone:string):number{
  const start=startOfLocalDay(date,zone)
  let instant=start+hour*3600_000
  for(let i=0;i<2;i++){
    const shown=zonedParts(instant,zone)
    const shownDate=localDate(instant,zone)
    const delta=daysBetween(date,shownDate)*1440+(shown.hour%24)*60+shown.minute-hour*60
    if(delta===0)break
    instant-=delta*60_000
  }
  return instant
}
