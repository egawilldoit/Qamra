import type { Freshness } from '../../domain/types'
import { formatAge, formatInstant, useNow } from '../lib/format'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function MoonPhase({
  freshness,
  size = 14,
}: {
  freshness: Freshness
  size?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      {freshness === 'fresh' ? (
        <circle cx="8" cy="8" r="5.6" fill="currentColor" />
      ) : freshness === 'stale' ? (
        <path
          d="M8 2.4A5.6 5.6 0 0 0 8 13.6A7.5 7.5 0 0 1 8 2.4Z"
          fill="currentColor"
        />
      ) : (
        <circle cx="8" cy="8" r="5.2" stroke="currentColor" strokeWidth="1.3" />
      )}
    </svg>
  )
}

export function Age({
  at,
  freshness,
  prefix,
  zone,
}: {
  at: number | null | undefined
  freshness: Freshness
  prefix?: string
  zone?: string
}) {
  const now = useNow()
  const isNever = at === null || at === undefined || freshness === 'never'
  const isStale = !isNever && freshness === 'stale'
  const tone = isNever || isStale ? 'text-warn' : 'text-ink-soft'
  const ageText = isNever
    ? 'Never synced'
    : isStale
      ? `Stale ${formatAge(at, now)}`
      : formatAge(at, now)
  const label = prefix ? `${prefix} ${ageText}` : ageText

  if (isNever || at === null || at === undefined) {
    return (
      <span
        className={cx('inline-flex min-w-0 items-center gap-1.5 text-xs', tone)}
      >
        <MoonPhase freshness={freshness} />
        <span>{label}</span>
      </span>
    )
  }

  return (
    <span className={cx('inline-flex min-w-0 items-center gap-1.5 text-xs', tone)}>
      <MoonPhase freshness={freshness} />
      <time
        dateTime={new Date(at).toISOString()}
        title={formatInstant(at, zone ?? browserZone())}
        className="tabular-nums"
      >
        {label}
      </time>
    </span>
  )
}
