import { Link } from '@tanstack/react-router'
import { CircleX } from 'lucide-react'
import type { Provider as ProviderId } from '../../domain/types'
import { ApiRequestError } from '../lib/api'
import { ERROR_TEXT, errorText } from '../lib/format'
import { Button } from './button'
import { SourceMark } from './state-mark'
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { resolveEmpty, type EmptyKind } from '../lib/data-health'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

const primaryLinkClass =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-transparent bg-accent-fill px-4 text-base font-medium text-accent-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-accent-fill-hover active:translate-y-px'

export { resolveEmpty, type EmptyKind }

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
    body: 'The sources checked for this view are up to date.',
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

  const title = kind === 'all-clear' && clearTitle ? clearTitle :
    kind === 'first-connection' && only ? `${only} is not connected.` : copy.title
  return <div className="py-4">
    <AstryxEmptyState title={title} description={copy.body} isCompact actions={<>
      {kind === 'filtered' && onClear ? <Button variant="quiet" size="sm" onClick={onClear}>Clear filters</Button> : null}
      {settingsLink ? <Link to="/settings/connections" className={cx(primaryLinkClass,'mt-1')}>{settingsLabel}</Link> : null}
    </>} />
    {sources?.length ? <div className="flex flex-wrap items-center justify-center gap-2">
      {sources.map(source=>isProvider(source)?<SourceMark key={source} source={source}/>:<span key={source}>{source}</span>)}
    </div> : null}
  </div>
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
            <Skeleton width="40%" height="var(--spacing-4)" index={index} />
            <Skeleton width="25%" height="var(--spacing-3)" index={index} />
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
