import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useId, useState } from 'react'
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import type { CalendarAccountDto, CalendarEventDto, CalendarEventsDto } from '../../shared/api'
import { api } from '../lib/api'
import { errorText, formatAge, formatClock, plural, useNow } from '../lib/format'
import { useSetSearch } from '../lib/search'
import { Button, Field, Select } from './button'
import { ConfirmDialog } from './confirm'
import { useAnnounce } from './live-region'
import { Loaded } from './loader'
import { Section } from './section'
import { ErrorState } from './states'

const KEY = ['calendar'] as const

/** Events come from Qamra's own copy, so a page never waits for Google. */
export function useCalendarEvents(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'events', from, to],
    queryFn: ({ signal }) => api<CalendarEventsDto>(`/api/calendar/events?from=${from}&to=${to}`, { signal }),
    enabled, staleTime: 60_000, refetchOnWindowFocus: true,
  })
}

// --------------------------------------------------------------------- events

const ROW = 'flex min-h-9 w-full min-w-0 items-center gap-3 rounded-control px-2 py-1.5 text-start text-ink no-underline transition-colors duration-150 hover:bg-bubble/60 pointer-coarse:min-h-11'

function when(event: CalendarEventDto, day: string, zone: string): string {
  if (event.allDay || event.startsAt === null || event.endsAt === null) return 'All day'
  if (event.firstDate < day) return event.lastDate > day ? 'All day' : 'Until ' + formatClock(event.endsAt, zone)
  if (event.lastDate > day || event.endsAt === event.startsAt) return 'From ' + formatClock(event.startsAt, zone)
  return formatClock(event.startsAt, zone) + ' – ' + formatClock(event.endsAt, zone)
}

export function EventList({ events, day, zone, label }: { events: CalendarEventDto[]; day: string; zone: string; label: string }) {
  const setSearch = useSetSearch()
  const now = useNow(60_000)
  return <ul aria-label={label}>{events.map((event) => {
    const over = event.endsAt !== null && event.endsAt < now
    const running = event.startsAt !== null && event.startsAt <= now && !over && !event.allDay
    const body = <>
      <Text as="span" size="sm" color={running ? 'accent' : 'secondary'} hasTabularNumbers className="w-24 shrink-0">{running ? 'Now' : when(event, day, zone)}</Text>
      <Text as="span" color={over ? 'secondary' : 'primary'} maxLines={2} className="min-w-0 flex-1">{event.title || 'Busy'}</Text>
    </>
    return <li key={JSON.stringify([event.calendarId, event.id])}>
      {event.taskId ? <button type="button" className={ROW} onClick={() => setSearch({ task: event.taskId ?? undefined })}>{body}</button>
        : event.url ? <a href={event.url} target="_blank" rel="noreferrer" className={ROW}>{body}<ExternalLink aria-label="Opens Google Calendar" className="size-3.5 shrink-0 text-ink-soft" /></a>
          : <Stack as="span" direction="horizontal" className={ROW}>{body}</Stack>}
    </li>
  })}</ul>
}

/** What already has a time today. It stays out of the way when there is nothing. */
export function DayAgenda({ day }: { day: string }) {
  const { data, error, refetch } = useCalendarEvents(day, day)
  if (!data && error) return <Section title="Calendar"><ErrorState error={error} onRetry={() => void refetch()} /></Section>
  if (!data || data.data.length === 0) return null
  return <Section title="Calendar"><EventList events={data.data} day={day} zone={data.zone} label="Calendar events" /></Section>
}

// ----------------------------------------------------------------- connection

const STATE_TEXT = { disconnected: 'Not connected', connected: 'Connected', expired: 'Sign in again' } as const

function useCalendarAction<T>(path: string, method: 'POST' | 'PATCH') {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body?: T) => api<{ authorizeUrl?: string; ok?: boolean; busy?: boolean }>('/api/calendar' + path, { method, ...(body === undefined ? {} : { body }) }),
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  })
}

function Choices({ account }: { account: CalendarAccountDto }) {
  const taskId = useId()
  const save = useCalendarAction<{ shownIds?: string[]; taskCalendarId?: string | null }>('', 'PATCH')
  const shown = account.calendars.filter((calendar) => calendar.shown).map(({ id }) => id)
  return <Stack gap={4} className="max-w-xl">
    <Field label="Put my tasks in" htmlFor={taskId}
      hint={account.taskCalendarId
        ? 'Open tasks with a day in the next 60 days go here. Move one to another day on either side and the other follows.'
        : 'Your tasks are not sent to Google yet. Choose a calendar, or create one named Qamra in Google Calendar and press Sync now.'}>
      <Select id={taskId} value={account.taskCalendarId ?? ''} disabled={save.isPending} onChange={(event) => save.mutate({ taskCalendarId: event.target.value || null })}>
        <option value="">Nowhere</option>
        {account.calendars.filter(({ id }) => !id.endsWith('@group.v.calendar.google.com')).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </Select>
    </Field>
    <CheckboxList label="Show in Qamra" description="Up to 6 calendars. Qamra never changes these events." value={shown} isDisabled={save.isPending} onChange={(shownIds) => save.mutate({ shownIds })}>
      {account.calendars.map(({ id, name }) => <CheckboxListItem key={id} value={id} label={name} />)}
    </CheckboxList>
    {save.isError ? <ErrorState error={save.error} /> : null}
  </Stack>
}

function Account({ account }: { account: CalendarAccountDto }) {
  const [confirming, setConfirming] = useState(false)
  const now = useNow()
  const announce = useAnnounce()
  const connect = useCalendarAction('/connect', 'POST')
  const sync = useCalendarAction('/sync', 'POST')
  const disconnect = useCalendarAction('/disconnect', 'POST')
  const connected = account.state === 'connected'
  const error = connect.error ?? sync.error ?? disconnect.error
  return <Stack gap={3}>
    <Stack direction="horizontal" justify="between" align="center" gap={2}>
      <Heading level={2} id="connection-google" weight="semibold">Google Calendar</Heading>
      <Text size="sm" weight={account.state === 'expired' ? 'medium' : 'normal'} color="secondary" className={account.state === 'expired' ? 'text-warn' : undefined}>{STATE_TEXT[account.state]}</Text>
    </Stack>
    {!account.configured ? <Text as="p" size="sm" color="secondary">This deployment has no Google client yet. The setup guide in the repository explains how to add it.</Text>
      : connected ? <Stack gap={1}>
        <Text as="p" size="sm" color="secondary">
          {account.lastSuccessAt === null ? 'The first sync is running.' : `Synced ${formatAge(account.lastSuccessAt, now)} ago. ${plural(account.taskCount, 'task', 'tasks')} in Google.`}
        </Text>
        {account.errorCode ? <Text as="p" size="sm" className="text-danger">{errorText(account.errorCode)}</Text> : null}
      </Stack>
        : <Text as="p" size="sm" color="secondary">{account.state === 'expired' ? 'Google ended Qamra’s access. Connect again to go on. Nothing was lost.' : 'See your events next to your tasks, and your tasks in Google Calendar. Leave both permissions ticked on Google’s page.'}</Text>}
    {connected ? <Choices account={account} /> : null}
    <Stack direction="horizontal" wrap="wrap" gap={2}>
      {connected
        ? <Button variant="quiet" size="sm" pending={sync.isPending} onClick={() => sync.mutate(undefined, { onSuccess: ({ ok, busy }) => announce(busy ? 'A sync is already running' : ok ? 'Google Calendar synced' : 'The sync did not finish') })}>Sync now</Button>
        : <Button size="sm" pending={connect.isPending} disabled={!account.configured} onClick={() => connect.mutate(undefined, { onSuccess: ({ authorizeUrl }) => { if (authorizeUrl) window.location.assign(authorizeUrl) } })}>{account.state === 'expired' ? 'Connect again' : 'Connect'}</Button>}
      {account.state !== 'disconnected' ? <Button variant="quiet" size="sm" onClick={() => setConfirming(true)}>Disconnect</Button> : null}
    </Stack>
    {error ? <ErrorState error={error} /> : null}
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Disconnect Google Calendar?" confirmLabel="Disconnect"
      description="Qamra deletes its access and its copy of your events. Your tasks stay in Qamra, and what is already in Google Calendar stays there."
      onConfirm={() => disconnect.mutate(undefined, { onSuccess: () => announce('Google Calendar disconnected') })} />
  </Stack>
}

export function CalendarConnection() {
  const query = useQuery({
    queryKey: [...KEY, 'account'],
    queryFn: ({ signal }) => api<CalendarAccountDto>('/api/calendar', { signal }),
    staleTime: 10_000,
  })
  return <section aria-labelledby="connection-google" className="py-6"><Loaded query={query}>{(account) => <Account account={account} />}</Loaded></section>
}
