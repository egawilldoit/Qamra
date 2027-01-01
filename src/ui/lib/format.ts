import { useEffect, useState } from 'react'
import type { CountDto } from '../../shared/api'
import { KIND_LABEL } from '../../domain/labels'
import { localDate } from '../../domain/time'
import { ITEM_KINDS, type ItemKind } from '../../domain/types'

export function formatAge(
  from: number | null | undefined,
  now: number = Date.now(),
): string {
  if (from === null || from === undefined || !Number.isFinite(from)) return 'Never'
  const seconds = Math.floor(Math.max(0, now - from) / 1000)
  if (seconds < 60) return `${seconds} sec`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hr`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

const instantFormatters = new Map<string, Intl.DateTimeFormat>()

function instantFormatter(zone: string): Intl.DateTimeFormat {
  const key = zone || 'UTC'
  const cached = instantFormatters.get(key)
  if (cached) return cached
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: key,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    })
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    })
  }
  instantFormatters.set(key, formatter)
  return formatter
}

export function formatInstant(ms: number, zone: string): string {
  if (!Number.isFinite(ms)) return 'Unknown time'
  return instantFormatter(zone).format(new Date(ms))
}

const planDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
})

export function formatPlanDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return date
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(0)
  parsed.setUTCHours(0, 0, 0, 0)
  parsed.setUTCFullYear(year, month - 1, day)
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return date
  }
  return planDateFormatter.format(parsed)
}

const weekdayDateFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

function parseIsoDay(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null
  return parsed
}

/** "Tue, Dec 29". */
export function formatWeekdayDate(date: string): string {
  const parsed = parseIsoDay(date)
  return parsed ? weekdayDateFormatter.format(parsed) : date
}

/** "Dec 29", with the year added when leaving it out could mislead. */
export function formatShortDate(date: string, today?: string): string {
  const parsed = parseIsoDay(date)
  if (!parsed) return date
  // Across New Year a near date is still clear. Half a year away it is not.
  const now = today ? parseIsoDay(today) : null
  if (now && date.slice(0, 4) !== today!.slice(0, 4) && Math.abs(parsed.getTime() - now.getTime()) > 180 * 86_400_000) return formatPlanDate(date)
  return shortDateFormatter.format(parsed)
}

/** "Dec 1, 2026 – Dec 31, 2026". */
export function formatDateRange(start: string, end: string): string {
  return formatPlanDate(start) + ' – ' + formatPlanDate(end)
}

export function formatDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  if (hours > 0) return `${hours}:${mm}:${ss}`
  return `${minutes}:${ss}`
}

/** Compact, for narrow columns: 40s, 36m, 2h 5m, 3d. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`
}

export function useNow(intervalMs = 15000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const tick = () => setNow(Date.now())
    const start = () => {
      if (timer === null) timer = setInterval(tick, intervalMs)
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick()
        start()
      } else {
        stop()
      }
    }
    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [intervalMs])
  return now
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

export function formatUnits(units: Partial<Record<ItemKind, number>>): string {
  const parts: string[] = []
  for (const kind of ITEM_KINDS) {
    const count = units[kind] ?? 0
    if (count <= 0) continue
    const label = KIND_LABEL[kind]
    parts.push(plural(count, label.one.toLowerCase(), label.many.toLowerCase()))
  }
  return parts.join(' · ')
}

export function formatCount(count: CountDto): string {
  return count.exact ? `${count.value}` : `At least ${count.value}`
}

export const ERROR_TEXT: Record<string, string> = {
  timeout: 'The source did not respond in time. Try again later.',
  network: 'Could not reach the source. Check the connection and try again.',
  server_error: 'The source returned an error. Try again later.',
  rate_limited: 'The source is rate limiting requests. Wait before trying again.',
  unauthorized: 'The source rejected the sign-in. Reconnect the source.',
  forbidden: 'The source denied access. Check the account permissions and reconnect.',
  contract_mismatch:
    'The source response did not match the expected format. The connector may need an update.',
  too_many_events: 'The calendar for your tasks holds too many events, so new tasks are not added. Choose one that only Qamra uses.',
  tool_error: 'A source tool failed. Try again later.',
  response_too_large:
    'The source response was too large. Reduce what it returns or try again later.',
  budget_exhausted: 'The sync budget is used up. Wait for the next window.',
  not_configured: 'This source is not configured for this deployment.',
  grant_busy: 'Another sync is using this connection. Wait for it to finish.',
  lease_lost: 'The sync was interrupted. It will retry on the next schedule.',
  internal: 'Qamra hit an internal error. Try again; if it persists, check the server.',
}

export function errorText(code: string): string {
  return (
    ERROR_TEXT[code] ?? 'The source reported an error. Try again or check the connection.'
  )
}

/** The hour and minute, for a message under its day. */
export function formatClock(ms: number, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(ms)
}

export function formatDay(ms: number, zone: string, now: number): string {
  const day = localDate(ms, zone)
  if (day === localDate(now, zone)) return 'Today'
  if (day === localDate(now - 86_400_000, zone)) return 'Yesterday'
  const sameYear = day.slice(0, 4) === localDate(now, zone).slice(0, 4)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(ms)
}
