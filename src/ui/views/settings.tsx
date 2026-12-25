import { Link } from '@tanstack/react-router'
import { type FormEvent, useId, useState } from 'react'
import { isValidZone } from '../../domain/time'
import type { SettingsDto } from '../../shared/api'
import { Button, Field, Select, TextInput } from '../components/button'
import { ConfirmDialog } from '../components/confirm'
import { useAnnounce } from '../components/live-region'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { ErrorState } from '../components/states'
import { useSettings, useUpdateSettings } from '../lib/queries'

type Save = (changes: Partial<Omit<SettingsDto, 'revision'>>) => void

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
        hint="Used for times and for the day in Completed."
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
        hint="Titles stay out of the database until you allow them. Prompts, messages and logs are never stored."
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

export function SettingsView() {
  const query = useSettings()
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
      </div>
    </>
  )
}
