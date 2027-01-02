import { eventTitle } from './calendar'
import { addDays, isPlanDate, localClock } from './time'

/** Tasks as an iCalendar file (RFC 5545). Pure, so the format can be tested. */

/** day is the task's calendar day, start and end its local HH:MM or null for the whole day. updatedAt is epoch milliseconds. */
export type FeedTask = { id: string; title: string; done: boolean; day: string; start?: string | null; end?: string | null; updatedAt: number }

const MAX_TITLE = 300

/** Control characters are not allowed in a value. A title is one line, so each becomes a space. */
const text = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, MAX_TITLE).toWellFormed().replace(/[\\;,]/g, '\\$&')

/**
 * A line may hold 75 bytes and continues on the next one after a space. Cutting by length instead of counting
 * bytes keeps a long list cheap: a UTF-16 unit is at most three bytes. A character is never split.
 */
function fold(line: string): string {
  if (line.length <= 25) return line
  const size = /^[\x20-\x7e]*$/.test(line) ? 74 : 24
  let out = ''
  let at = 0
  while (line.length - at > size) {
    const last = line.charCodeAt(at + size - 1)
    const end = at + size - (last >= 0xd800 && last <= 0xdbff ? 1 : 0)
    out += line.slice(at, end) + '\r\n '
    at = end
  }
  return out + line.slice(at)
}

const date = (day: string) => day.replaceAll('-', '')
const stamp = (at: number) => new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'

const CASABLANCA = 'Africa/Casablanca'
/**
 * Morocco's clock: one hour ahead (outside Ramadan) until 2026-09-20 02:00, and GMT all year since then, Ramadan included (decree
 * 2.26.530, tz database 2026c). Runtimes with older zone data still add an hour, so the rule is written out here.
 */
const CASABLANCA_ZONE = ['BEGIN:VTIMEZONE', 'TZID:' + CASABLANCA,
  'BEGIN:STANDARD', 'DTSTART:20181028T030000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0100', 'TZNAME:+01', 'END:STANDARD',
  'BEGIN:STANDARD', 'DTSTART:20260920T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0000', 'TZNAME:GMT', 'END:STANDARD',
  'END:VTIMEZONE', ''].join('\r\n')

/**
 * The hours as typed, with the name of their zone. 09:00 in Casablanca stays 09:00 whatever offset the reader
 * believes in, because it shows the event in the same zone again. Other zones are written in UTC.
 */
function hours(day: string, start: string, end: string, zone: string, instant: ReturnType<typeof localClock>): string {
  if (zone === CASABLANCA) {
    const at = (clock: string) => ';TZID=' + CASABLANCA + ':' + date(day) + 'T' + clock.replace(':', '') + '00\r\n'
    return 'DTSTART' + at(start) + 'DTEND' + at(end)
  }
  const from = instant(day, start)
  // An hour the clock skips could leave nothing between start and end, which is not a valid event.
  return 'DTSTART:' + stamp(from) + '\r\nDTEND:' + stamp(Math.max(instant(day, end), from + 60_000)) + '\r\n'
}

/**
 * A task with hours is an event at those hours. Any other lasts its whole day, and such a date belongs to no
 * time zone: it is the same day everywhere.
 */
export function calendarFeed(tasks: FeedTask[], zone = CASABLANCA): string {
  const head = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Qamra//Tasks//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Qamra\r\n'
  let out = ''
  let timed = false
  const instant = localClock(zone)
  // Many tasks share a day, so each day is worked out once. Null for a bad imported date, which must not take the calendar down.
  const spans = new Map<string, string | null>()
  for (const task of tasks) {
    let span = spans.get(task.day)
    if (span === undefined) {
      span = isPlanDate(task.day) ? 'DTSTART;VALUE=DATE:' + date(task.day) + '\r\n' : null
      // The end is the first day after the event. Without one it still lasts a day, and a year has only four digits.
      if (span && task.day < '9999-12-31') span += 'DTEND;VALUE=DATE:' + date(addDays(task.day, 1)) + '\r\n'
      spans.set(task.day, span)
    }
    if (span === null) continue
    if (task.start && task.end) {
      span = hours(task.day, task.start, task.end, zone, instant)
      timed = true
    }
    out += 'BEGIN:VEVENT\r\n' + fold('UID:' + task.id + '@qamra') + '\r\nDTSTAMP:' + stamp(task.updatedAt) + '\r\n' + span +
      fold('SUMMARY:' + text(eventTitle(task))) +
      // A plan, not an appointment with anyone: it blocks no time.
      '\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\n'
  }
  return head + (timed && zone === CASABLANCA ? CASABLANCA_ZONE : '') + out + 'END:VCALENDAR\r\n'
}
