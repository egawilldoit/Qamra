import { useEffect, useState } from 'react'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ConnectionDto } from '../../shared/api'
import { Button } from '../components/button'
import { CalendarConnection, CalendarFeed } from '../components/calendar'
import { ConfirmDialog } from '../components/confirm'
import { useAnnounce } from '../components/live-region'
import { Loaded } from '../components/loader'
import { Age } from '../components/moon-phase'
import { PageHeader } from '../components/section'
import { ErrorState } from '../components/states'
import { ERROR_TEXT, errorText, formatAge, formatInstant, plural, useNow } from '../lib/format'
import {
  useConnect,
  useConnections,
  useDisconnect,
  usePurge,
  useRefreshConnection,
  useSettings,
} from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'

const STATE_TEXT: Record<ConnectionDto['state'], string> = {
  disconnected: 'Not connected',
  connected: 'Connected',
  expired: 'Access expired',
  revoked: 'Access revoked',
}
const CAPABILITY_TEXT = {
  ok: 'Available',
  missing: 'Not offered by the source',
  incompatible: 'Changed at the source, turned off',
  unchecked: 'Not checked yet',
} as const

/** What to choose on the consent page so that the actions work. */
const ACCESS_HINT: Partial<Record<ConnectionDto['id'], string>> = {
  ega: 'Choose “Workspace management” there, so you can change tasks from Qamra.',
  t3: 'Allow both reading and operating there, so you can act on threads from Qamra.',
}

function Health({ connection, zone }: { connection: ConnectionDto; zone: string }) {
  const now = useNow()
  const { nextAttemptAt, expiresAt, errorCode, consecutiveFailures } = connection
  return (
    <div className="space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-x-2">
        Oldest check
        <Age at={connection.lastSuccessAt} freshness={connection.freshness} zone={zone} />
      </p>
      {errorCode ? (
        <p className="text-danger">
          {errorText(errorCode)}
          {consecutiveFailures > 1 ? ` Failed ${consecutiveFailures} times in a row.` : ''}
        </p>
      ) : null}
      {nextAttemptAt !== null ? (
        <p className="text-ink-soft">
          Next check {nextAttemptAt <= now ? 'within a minute' : `in ${formatAge(now, nextAttemptAt)}`}
        </p>
      ) : null}
      {expiresAt !== null ? (
        <p className="text-ink-soft">Access expires {formatInstant(expiresAt, zone)}</p>
      ) : null}
    </div>
  )
}

function Coverage({ connection, zone }: { connection: ConnectionDto; zone: string }) {
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">What Qamra can do</summary>
      {connection.coverage.length > 0 ? (
        <ul className="divide-y divide-line border-y border-line">
          {connection.coverage.map((scope) => (
            <li key={scope.scopeId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
              <span className="min-w-0 break-words">
                {scope.label}
                {scope.extent === 'partial' ? <span className="text-warn"> · Partial</span> : null}
                {scope.errorCode ? <span className="text-danger"> · Failed</span> : null}
              </span>
              <Age at={scope.lastSuccessAt} freshness={scope.freshness} zone={zone} />
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="space-y-1 py-3 text-sm">
        {connection.capabilities.map((capability) => (
          <li key={capability.name} className="flex flex-wrap justify-between gap-x-4">
            <span>{capability.label}</span>
            <span
              className={
                capability.status === 'missing' || capability.status === 'incompatible'
                  ? 'text-warn'
                  : 'text-ink-soft'
              }
            >
              {CAPABILITY_TEXT[capability.status]}
            </span>
          </li>
        ))}
      </ul>
      <ul className="list-disc space-y-1 pb-2 pl-5 text-sm text-ink-soft">
        {connection.limits.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
    </details>
  )
}

function Connection({ connection, zone }: { connection: ConnectionDto; zone: string }) {
  const [confirming, setConfirming] = useState<'disconnect' | 'purge' | null>(null)
  const announce = useAnnounce()
  const connect = useConnect()
  const refresh = useRefreshConnection()
  const disconnect = useDisconnect()
  const purge = usePurge()
  const { id, label, state } = connection
  const error = connect.error ?? refresh.error ?? disconnect.error ?? purge.error
  const connected = state === 'connected'

  const startConnect = () =>
    connect.mutate(id, {
      onSuccess: ({ authorizeUrl }) => {
        if (authorizeUrl) window.location.assign(authorizeUrl)
        else announce(`${label} connected`)
      },
    })

  return (
    <section aria-labelledby={`connection-${id}`} className="space-y-3 py-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`connection-${id}`} className="text-lg font-semibold">
          {label}
        </h2>
        <span className={state === 'expired' || state === 'revoked' ? 'text-sm font-medium text-warn' : 'text-sm text-ink-soft'}>
          {STATE_TEXT[state]}
        </span>
      </div>

      {connected ? <Health connection={connection} zone={zone} /> : null}
      {!connection.configured ? (
        <p className="text-sm text-ink-soft">
          This deployment has no {connection.method === 'private' ? 'private gateway' : 'endpoint'} for{' '}
          {label} yet. The setup guide in the repository explains how to add it.
        </p>
      ) : !connected ? (
        <p className="text-sm text-ink-soft">
          {connection.method === 'oauth'
            ? `You sign in at ${label}. ${ACCESS_HINT[id] ?? ''}`
            : 'Connects over the private gateway.'}
        </p>
      ) : connection.capabilities.some(({ status }) => status === 'missing') ? (
        <p className="text-sm text-warn">
          Some actions are not allowed yet. {connection.method === 'oauth' ? `Press Renew access. ${ACCESS_HINT[id] ?? ''}` : ''}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {connected ? (
          <Button
            variant="quiet"
            size="sm"
            pending={refresh.isPending}
            onClick={() => refresh.mutate(id, { onSuccess: () => announce(`Checking ${label}`) })}
          >
            Check now
          </Button>
        ) : (
          <Button size="sm" pending={connect.isPending} disabled={!connection.configured} onClick={startConnect}>
            {state === 'disconnected' ? 'Connect' : 'Reconnect'}
          </Button>
        )}
        {connected && connection.method === 'oauth' ? (
          <Button variant="quiet" size="sm" pending={connect.isPending} onClick={startConnect}>
            Renew access
          </Button>
        ) : null}
        {state !== 'disconnected' ? (
          <Button variant="quiet" size="sm" onClick={() => setConfirming('disconnect')}>
            Disconnect
          </Button>
        ) : null}
        {!connected && connection.cachedItems > 0 ? (
          <Button variant="quiet" size="sm" onClick={() => setConfirming('purge')}>
            Delete stored data
          </Button>
        ) : null}
      </div>

      {refresh.isSuccess && connected ? (
        <p role="status" className="text-sm text-ink-soft">
          Checking now. You can ask again after {formatInstant(refresh.data.nextEligibleAt, zone)}.
        </p>
      ) : null}
      {purge.isSuccess ? (
        <p role="status" className="text-sm text-ink-soft">
          {purge.data.remaining === 0
            ? 'Stored data deleted.'
            : `${purge.data.remaining} rows remain. Try again.`}{' '}
          {purge.data.backupNote}
        </p>
      ) : null}
      {error ? <ErrorState error={error} /> : null}

      <Coverage connection={connection} zone={zone} />

      <ConfirmDialog
        open={confirming === 'disconnect'}
        onOpenChange={(open) => setConfirming(open ? 'disconnect' : null)}
        title={`Disconnect ${label}?`}
        description={`Qamra deletes its access and hides everything from ${label}. Stored rows stay until you delete them.${label === 'EGA House' ? ' Tasks, timer history and Money imported into Qamra stay.' : ''} To be sure access is gone, also remove Qamra in ${label}.`}
        confirmLabel="Disconnect"
        onConfirm={() => disconnect.mutate(id, { onSuccess: () => announce(`${label} disconnected`) })}
      />
      <ConfirmDialog
        open={confirming === 'purge'}
        onOpenChange={(open) => setConfirming(open ? 'purge' : null)}
        title={`Delete stored ${label} data?`}
        description={`This removes ${plural(connection.cachedItems, 'item', 'items')} from ${label} with their history, pins and project assignments. Your projects stay.${label === 'EGA House' ? ' Tasks, timer history and Money imported into Qamra stay.' : ''} You cannot undo this.`}
        confirmLabel="Delete data"
        onConfirm={() => purge.mutate(id)}
      />
    </section>
  )
}

const sourceName = (id: ConnectionDto['id'] | 'google') => (id === 'google' ? 'Google Calendar' : SOURCE_LABEL[id])

export function ConnectionsView() {
  const query = useConnections()
  const zone = useSettings().data?.ownerZone ?? 'UTC'
  const { connected, failed, reason } = useAppSearch()
  const setSearch = useSetSearch()
  // Kept in state so the address bar can be cleaned at once.
  const [result] = useState({ connected, failed, reason })
  useEffect(() => {
    if (connected || failed) setSearch({ connected: undefined, failed: undefined, reason: undefined })
  }, [connected, failed, setSearch])
  return (
    <>
      <PageHeader title="Connections" />
      {result.connected ? (
        <p role="status" className="pb-2 font-medium">
          {sourceName(result.connected)} is connected. The first sync starts within a minute.
        </p>
      ) : null}
      {result.failed ? (
        <p role="alert" className="pb-2 text-danger">
          {sourceName(result.failed)} was not connected.{' '}
          {result.reason && ERROR_TEXT[result.reason] ? errorText(result.reason) : 'Start again from Connect.'}
        </p>
      ) : null}
      <CalendarFeed />
      <CalendarConnection />
      <Loaded query={query}>
        {({ data }) => (
          <div className="divide-y divide-line border-t border-line">
            {data.map((connection) => (
              <Connection key={connection.id} connection={connection} zone={zone} />
            ))}
          </div>
        )}
      </Loaded>
    </>
  )
}
