import { Link } from '@tanstack/react-router'
import { EgaSyncSetting } from '../components/native'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { isValidZone } from '../../domain/time'
import type { PushConfigDto, SettingsDto } from '../../shared/api'
import { Button, Field, Select, TextInput } from '../components/button'
import { ConfirmDialog } from '../components/confirm'
import { useAnnounce } from '../components/live-region'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { ErrorState } from '../components/states'
import { formatAge, useNow } from '../lib/format'
import {
  type BrowserPushState,
  getBrowserPushState,
  getCurrentPushSubscription,
  subscribeDevicePush,
  unsubscribeDevicePush,
} from '../lib/pwa'
import {
  usePushConfig,
  useRemovePushSubscription,
  useSettings,
  useSubscribePush,
  useTestPush,
  useUnsubscribePush,
  useUpdateSettings,
} from '../lib/queries'

type Save = (changes: Partial<Omit<SettingsDto, 'revision'>>) => void

const HOURS = Array.from({ length: 24 }, (_, hour) => ({
  value: hour,
  label: `${String(hour).padStart(2, '0')}:00`,
}))

function ZoneField({
  label,
  hint,
  value,
  pending,
  onSave,
}: {
  label: string
  hint: string
  value: string
  pending: boolean
  onSave: (zone: string) => void
}) {
  const id = useId()
  const [zone, setZone] = useState(value)
  const changed = zone.trim() !== value
  const invalid = zone.trim() === '' || !isValidZone(zone.trim())
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (changed && !invalid) onSave(zone.trim())
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Field
        label={label}
        htmlFor={id}
        hint={hint}
        className="min-w-0 flex-1 basis-64"
        {...(changed && invalid ? { error: 'Use a name such as Europe/Paris.' } : {})}
      >
        <TextInput
          id={id}
          list="time-zones"
          value={zone}
          aria-invalid={changed && invalid}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setZone(event.target.value)}
        />
      </Field>
      {changed ? (
        <Button type="submit" size="sm" pending={pending} disabled={invalid}>
          Save
        </Button>
      ) : null}
    </form>
  )
}

function Preferences({ settings }: { settings: SettingsDto }) {
  const themeId = useId()
  const titlesId = useId()
  const [confirming, setConfirming] = useState(false)
  const update = useUpdateSettings()
  const announce = useAnnounce()
  const save: Save = (changes) =>
    update.mutate({ ...changes, revision: settings.revision }, { onSuccess: () => announce('Saved') })
  return (
    <div className="max-w-xl space-y-6">
      <datalist id="time-zones">
        {Intl.supportedValuesOf('timeZone').map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      <ZoneField
        key={`owner:${settings.ownerZone}`}
        label="Your time zone"
        hint="Used for times, quiet hours and the day in Completed."
        value={settings.ownerZone}
        pending={update.isPending}
        onSave={(ownerZone) => save({ ownerZone })}
      />
      <ZoneField
        key={`planning:${settings.planningZone}`}
        label="Planning time zone"
        hint="Set this to the zone EGA House uses. It decides which plan is today and what is overdue."
        value={settings.planningZone}
        pending={update.isPending}
        onSave={(planningZone) => save({ planningZone })}
      />
      <Field label="Theme" htmlFor={themeId}>
        <Select
          id={themeId}
          value={settings.theme}
          disabled={update.isPending}
          onChange={(event) => save({ theme: event.target.value as SettingsDto['theme'] })}
        >
          <option value="system">Match the device</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </Select>
      </Field>
      <Field
        label="Titles"
        htmlFor={titlesId}
        hint="Off replaces every title with an alias. Descriptions, messages and logs are never stored."
      >
        <Select
          id={titlesId}
          value={settings.titlePolicy}
          disabled={update.isPending}
          onChange={(event) =>
            event.target.value === 'titles' ? save({ titlePolicy: 'titles' }) : setConfirming(true)
          }
        >
          <option value="alias">Show aliases only</option>
          <option value="titles">Store and show titles</option>
        </Select>
      </Field>
      {update.isSuccess ? (
        <p role="status" className="text-sm text-ink-soft">
          Saved.
        </p>
      ) : null}
      {update.isError ? <ErrorState error={update.error} /> : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete stored titles?"
        description="Qamra removes every stored title and shows aliases. Your own project names stay. You can allow titles again later."
        confirmLabel="Delete titles"
        onConfirm={() => save({ titlePolicy: 'alias' })}
      />
    </div>
  )
}

function QuietHoursControls({ settings }: { settings: SettingsDto }) {
  const modeId = useId()
  const startId = useId()
  const endId = useId()
  const update = useUpdateSettings()
  const announce = useAnnounce()

  const enabled = settings.quietHoursStart !== null && settings.quietHoursEnd !== null
  const start = settings.quietHoursStart ?? 18
  const end = settings.quietHoursEnd ?? 8

  const saveHours = (quietHoursStart: number | null, quietHoursEnd: number | null) => {
    update.mutate(
      { quietHoursStart, quietHoursEnd, revision: settings.revision },
      { onSuccess: () => announce('Quiet hours saved') },
    )
  }

  return (
    <div className="space-y-3 border-t border-line pt-5">
      <Field
        label="Quiet hours"
        htmlFor={modeId}
        hint={`Pause push alerts during these hours in ${settings.ownerZone}.`}
      >
        <Select
          id={modeId}
          value={enabled ? 'on' : 'off'}
          disabled={update.isPending}
          onChange={(event) => {
            if (event.target.value === 'off') saveHours(null, null)
            else saveHours(18, 8)
          }}
        >
          <option value="off">Off</option>
          <option value="on">On</option>
        </Select>
      </Field>
      {enabled ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start" htmlFor={startId}>
            <Select
              id={startId}
              value={String(start)}
              disabled={update.isPending}
              onChange={(event) => {
                const nextStart = Number(event.target.value)
                const nextEnd = nextStart === end ? (nextStart + 8) % 24 : end
                saveHours(nextStart, nextEnd)
              }}
            >
              {HOURS.map((hour) => (
                <option key={hour.value} value={hour.value}>
                  {hour.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="End" htmlFor={endId}>
            <Select
              id={endId}
              value={String(end)}
              disabled={update.isPending}
              onChange={(event) => {
                const nextEnd = Number(event.target.value)
                const nextStart = nextEnd === start ? (nextEnd + 16) % 24 : start
                saveHours(nextStart, nextEnd)
              }}
            >
              {HOURS.map((hour) => (
                <option key={hour.value} value={hour.value}>
                  {hour.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}
      {update.isError ? <ErrorState error={update.error} /> : null}
    </div>
  )
}

function NotificationsPanel({
  push,
  settings,
}: {
  push: PushConfigDto
  settings: SettingsDto
}) {
  const announce = useAnnounce()
  const now = useNow(60_000)
  const [browserState, setBrowserState] = useState<BrowserPushState>(() => getBrowserPushState())
  const [localEndpoint, setLocalEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const subscribeMutation = useSubscribePush()
  const unsubscribeMutation = useUnsubscribePush()
  const removeMutation = useRemovePushSubscription()
  const testMutation = useTestPush()

  useEffect(() => {
    let active = true
    void getCurrentPushSubscription().then((sub) => {
      if (!active) return
      setLocalEndpoint(sub?.endpoint ?? null)
      setBrowserState(getBrowserPushState())
    })
    return () => {
      active = false
    }
  }, [push.subscriptions])

  const thisDevice = localEndpoint
    ? push.subscriptions.find((sub) => sub.endpoint === localEndpoint) ?? null
    : null

  const statusText = !push.configured
    ? 'Not configured on the server.'
    : browserState === 'unsupported'
      ? 'This browser does not support push notifications.'
      : browserState === 'denied'
        ? 'Permission denied in this browser. Allow notifications in site settings.'
        : thisDevice
          ? 'Active on this device.'
          : 'Off on this device.'

  const handleEnable = async () => {
    if (!push.publicKey) return
    setBusy(true)
    setLocalError(null)
    setStatusMessage(null)
    try {
      const sub = await subscribeDevicePush(push.publicKey)
      await subscribeMutation.mutateAsync(sub)
      setLocalEndpoint(sub.endpoint)
      setBrowserState(getBrowserPushState())
      setStatusMessage('Notifications turned on for this device.')
      announce('Notifications turned on')
    } catch (error) {
      setBrowserState(getBrowserPushState())
      setLocalError(error instanceof Error ? error.message : 'Could not enable notifications.')
    } finally {
      setBusy(false)
    }
  }

  const handleDisable = async () => {
    setBusy(true)
    setLocalError(null)
    setStatusMessage(null)
    try {
      const endpoint = (await unsubscribeDevicePush()) ?? localEndpoint
      if (endpoint) {
        await unsubscribeMutation.mutateAsync(endpoint)
      }
      setLocalEndpoint(null)
      setStatusMessage('Notifications turned off on this device.')
      announce('Notifications turned off')
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Could not disable notifications.')
    } finally {
      setBusy(false)
    }
  }

  const handleTest = async () => {
    setLocalError(null)
    setStatusMessage(null)
    try {
      const result = await testMutation.mutateAsync(thisDevice?.id)
      if (result.sent > 0) {
        const message =
          result.failed > 0
            ? `Test sent to ${result.sent}. ${result.failed} failed.`
            : 'Test notification sent.'
        setStatusMessage(message)
        announce(message)
      } else {
        setLocalError(
          result.removed > 0
            ? 'The saved subscription expired and was removed. Turn notifications on again.'
            : 'The push service did not accept the test notification.',
        )
      }
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Could not send test notification.')
    }
  }

  const canEnable =
    push.configured &&
    browserState !== 'unsupported' &&
    browserState !== 'denied' &&
    !thisDevice

  return (
    <div className="max-w-xl space-y-5">
      <div className="space-y-2">
        <p className="text-base text-ink">{statusText}</p>
        <p className="text-sm text-ink-soft">
          Qamra checks for new items in Needs me on its 1-minute schedule and sends a push alert when an item newly needs you.
        </p>
      </div>

      {push.configured ? (
        <div className="flex flex-wrap gap-2">
          {thisDevice ? (
            <Button
              type="button"
              variant="quiet"
              pending={busy || unsubscribeMutation.isPending}
              onClick={() => void handleDisable()}
            >
              Turn off on this device
            </Button>
          ) : (
            <Button
              type="button"
              pending={busy || subscribeMutation.isPending}
              disabled={!canEnable}
              onClick={() => void handleEnable()}
            >
              Turn on notifications
            </Button>
          )}
          {push.subscriptions.length > 0 ? (
            <Button
              type="button"
              variant="quiet"
              pending={testMutation.isPending}
              onClick={() => void handleTest()}
            >
              Send test notification
            </Button>
          ) : null}
        </div>
      ) : null}

      {statusMessage ? (
        <p role="status" className="text-sm text-ink-soft">
          {statusMessage}
        </p>
      ) : null}
      {localError ? (
        <p role="alert" className="rounded-panel bg-danger-soft px-3 py-2 text-sm text-danger">
          {localError}
        </p>
      ) : null}

      {push.subscriptions.length > 0 ? (
        <div className="space-y-2 border-t border-line pt-5">
          <h3 className="text-sm font-semibold text-ink">Subscribed devices</h3>
          <ul className="divide-y divide-line border-y border-line">
            {push.subscriptions.map((sub) => {
              const isCurrent = sub.endpoint === localEndpoint
              return (
                <li key={sub.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">
                      {sub.label}
                      {isCurrent ? <span className="ml-1.5 text-xs font-normal text-ink-soft">(this device)</span> : null}
                    </p>
                    <p className="tabular-nums text-xs text-ink-soft">
                      {sub.lastSentAt ? `Last sent ${formatAge(sub.lastSentAt, now)}` : 'Never sent'}
                      {sub.lastError ? ` · Error: ${sub.lastError}` : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="quiet"
                    pending={removeMutation.isPending && removeMutation.variables === sub.id}
                    onClick={() => {
                      if (isCurrent) {
                        void handleDisable()
                      } else {
                        removeMutation.mutate(sub.id, {
                          onSuccess: () => announce('Device removed'),
                        })
                      }
                    }}
                  >
                    Remove
                  </Button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      <QuietHoursControls settings={settings} />
    </div>
  )
}

export function SettingsView() {
  const query = useSettings()
  const pushQuery = usePushConfig()
  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-8">
        <nav aria-label="Settings pages">
          <ul className="divide-y divide-line border-y border-line">
            <li>
              <Link to="/settings/connections" className="flex min-h-14 flex-col justify-center py-2 text-ink no-underline hover:text-accent">
                <span className="font-medium">Connections</span>
                <span className="text-sm text-ink-soft">Connect sources, check their health, delete stored data</span>
              </Link>
            </li>
            <li>
              <Link to="/settings/projects" className="flex min-h-14 flex-col justify-center py-2 text-ink no-underline hover:text-accent">
                <span className="font-medium">Projects</span>
                <span className="text-sm text-ink-soft">Create projects and assign work to them</span>
              </Link>
            </li>
          </ul>
        </nav>
        <Section title="Preferences">
          <Loaded query={query} rows={4}>
            {(settings) => <Preferences settings={settings} />}
          </Loaded>
        </Section>
        <Section title="Notifications">
          <Loaded query={query} rows={3}>
            {(settings) => (
              <Loaded query={pushQuery} rows={3}>
                {(push) => <NotificationsPanel push={push} settings={settings} />}
              </Loaded>
            )}
          </Loaded>
        </Section>
        <EgaSyncSetting />
      </div>
    </>
  )
}
