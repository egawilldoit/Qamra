import { Link } from '@tanstack/react-router'
import { ChevronRight, CircleX, TriangleExclamationPoint } from 'lucide-react'
import type { ConnectionDto, CoverageDto } from '../../shared/api'
import type { Provider as ProviderId } from '../../domain/types'
import { ApiRequestError } from '../lib/api'
import { ERROR_TEXT, errorText } from '../lib/format'
import { Button } from './button'
import { SourceMark } from './state-mark'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

const primaryLinkClass =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-transparent bg-accent px-4 text-base font-medium text-accent-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-accent/90 active:translate-y-px'

export type EmptyKind =
  | 'first-connection'
  | 'first-sync'
  | 'empty'
  | 'filtered'
  | 'partial'
  | 'expired'
  | 'unavailable'
  | 'all-clear'

export function resolveEmpty(
  coverage: readonly CoverageDto[],
  connections?: readonly ConnectionDto[],
  filtered = false,
): EmptyKind {
  const conns = connections ?? []
  if (connections && connections.length === 0) return 'first-connection'

  const authExpired = conns.some(
    (connection) => connection.state === 'expired' || connection.state === 'revoked',
  )
  const scopeAuthExpired = coverage.some(
    (scope) => scope.errorCode === 'unauthorized' || scope.errorCode === 'forbidden',
  )
  if (authExpired || scopeAuthExpired) return 'expired'

  if (coverage.length === 0) {
    if (connections) {
      const connected = conns.filter((connection) => connection.state === 'connected')
      return connected.length === 0 ? 'first-connection' : 'first-sync'
    }
    return filtered ? 'filtered' : 'empty'
  }

  if (coverage.every((scope) => scope.freshness === 'never' && scope.lastSuccessAt === null)) {
    return 'first-sync'
  }

  const anyFreshComplete = coverage.some(
    (scope) =>
      scope.freshness === 'fresh' &&
      scope.extent === 'complete' &&
      scope.errorCode === null,
  )
  const anyFailed = coverage.some(
    (scope) => scope.errorCode !== null && scope.freshness !== 'fresh',
  )
  if (anyFailed && !anyFreshComplete) return 'unavailable'
  if (filtered) return 'filtered'

  const allFreshComplete = coverage.every(
    (scope) =>
      scope.freshness === 'fresh' &&
      scope.extent === 'complete' &&
      scope.errorCode === null,
  )
  const connectionsHealthy = conns.every(
    (connection) =>
      connection.state !== 'connected' ||
      (connection.freshness === 'fresh' && connection.errorCode === null),
  )
  if (allFreshComplete && connectionsHealthy) return 'all-clear'
  return 'partial'
}

const EMPTY_COPY: Record<EmptyKind, { title: string; body: string }> = {
  'first-connection': {
    title: 'No sources connected.',
    body: 'Connect a source to read its work here.',
  },
  'first-sync': {
    title: 'No sync yet.',
    body: 'Connected sources have not finished a sync. Data appears after the first one.',
  },
  empty: {
    title: 'Nothing here.',
    body: 'Nothing has been recorded in this view.',
  },
  filtered: {
    title: 'No matches.',
    body: 'No items match the current filters.',
  },
  partial: {
    title: 'Data is incomplete.',
    body: 'Some sources are stale, partial or not connected, so this may be missing items.',
  },
  expired: {
    title: 'Sign-in expired.',
    body: 'Reconnect the source to resume reading.',
  },
  unavailable: {
    title: 'Source unavailable.',
    body: 'A source could not be read. Last known data may be out of date.',
  },
  'all-clear': {
    title: 'All clear.',
    body: 'Every connected source is fresh and complete.',
  },
}

function isProvider(value: string): value is ProviderId {
  return value === 'ega' || value === 't3' || value === 'hermes'
}

export type EmptyStateProps = {
  kind: EmptyKind
  sources?: readonly string[]
  onClear?: () => void
  /** Replaces "All clear" where nothing listed is not the same as good news. */
  clearTitle?: string
  /** Set where only one source matters, so the text names it. */
  only?: string
}

export function EmptyState({ kind, sources, onClear, clearTitle, only }: EmptyStateProps) {
  const copy = EMPTY_COPY[kind]
  const settingsLink =
    kind === 'first-connection' ||
    kind === 'first-sync' ||
    kind === 'partial' ||
    kind === 'expired' ||
    kind === 'unavailable'
  const settingsLabel =
    kind === 'first-connection'
      ? 'Connect a source'
      : kind === 'expired'
        ? 'Reconnect'
        : 'Connections'

  return (
    <div className="flex max-w-[65ch] flex-col items-start gap-2 py-6">
      <p className="text-base font-medium text-ink">{kind === 'all-clear' && clearTitle
          ? clearTitle
          : kind === 'first-connection' && only
            ? `${only} is not connected.`
            : copy.title}</p>
      <p className="text-sm text-ink-soft">{copy.body}</p>
      {sources && sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {sources.map((source) =>
            isProvider(source) ? (
              <SourceMark key={source} source={source} />
            ) : (
              <span key={source} className="text-xs text-ink-soft">
                {source}
              </span>
            ),
          )}
        </div>
      ) : null}
      {kind === 'filtered' && onClear ? (
        <Button variant="quiet" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      ) : null}
      {settingsLink ? (
        <Link to="/settings/connections" className={cx(primaryLinkClass, 'mt-1')}>
          {settingsLabel}
        </Link>
      ) : null}
    </div>
  )
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading">
      <span className="sr-only">Loading</span>
      <ul aria-hidden="true" className="divide-y divide-line">
        {Array.from({ length: Math.max(0, rows) }, (_, index) => (
          <li
            key={index}
            className="flex min-h-14 flex-col justify-center gap-2 px-3 py-2.5 min-[760px]:px-4"
          >
            <div className="h-3.5 w-2/5 rounded-chip bg-line motion-safe:animate-pulse" />
            <div className="h-3 w-1/4 rounded-chip bg-line motion-safe:animate-pulse" />
          </li>
        ))}
      </ul>
    </div>
  )
}

export function describeError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'session_expired') {
      return 'Your session ended. Sign in again.'
    }
    if (ERROR_TEXT[error.code]) return errorText(error.code)
    return error.message || 'The request failed. Try again.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'Something went wrong. Try again.'
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 py-6">
      <p className="flex items-start gap-2 text-sm text-danger">
        <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.8} />
        <span>{describeError(error)}</span>
      </p>
      {onRetry ? (
        <Button variant="quiet" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  )
}

export function CoverageNote({ coverage }: { coverage: readonly CoverageDto[] }) {
  const issues = coverage
    .map((scope) => {
      const flags: string[] = []
      if (scope.freshness === 'stale') flags.push('Stale')
      else if (scope.freshness === 'never') flags.push('Never synced')
      if (scope.extent === 'partial') flags.push('Partial')
      if (scope.errorCode !== null) flags.push('Failed')
      return { scope, flags }
    })
    .filter((entry) => entry.flags.length > 0)

  if (issues.length === 0) return null

  const staleCount = issues.filter(
    (entry) => entry.scope.freshness === 'stale' || entry.scope.freshness === 'never',
  ).length
  const partialCount = issues.filter(
    (entry) => entry.scope.extent === 'partial',
  ).length
  const failedCount = issues.filter((entry) => entry.scope.errorCode !== null).length
  const summaryParts: string[] = []
  if (staleCount > 0) summaryParts.push(`Stale ${staleCount}`)
  if (partialCount > 0) summaryParts.push(`Partial ${partialCount}`)
  if (failedCount > 0) summaryParts.push(`Failed ${failedCount}`)

  return (
    <details className="group text-xs text-ink-soft">
      <summary className="flex min-h-11 cursor-pointer select-none flex-wrap items-center gap-1.5">
        <TriangleExclamationPoint
          aria-hidden="true"
          className="size-3.5 shrink-0 text-warn"
          strokeWidth={1.8}
        />
        <span>Data may be incomplete:</span>
        <span className="text-ink">{summaryParts.join(' · ')}</span>
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform duration-[160ms] ease-out group-open:rotate-90"
        />
      </summary>
      <ul className="mt-1 space-y-1.5 pb-2 pl-5">
        {issues.map(({ scope, flags }) => (
          <li
            key={`${scope.connectionId}:${scope.scopeId}`}
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
          >
            <SourceMark source={scope.connectionId} />
            <span className="min-w-0 break-words text-ink">{scope.label}</span>
            <span>· {flags.join(', ')}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
