import { useId } from 'react'
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { CountDto } from '../../shared/api'
import { formatCount } from '../lib/format'

export type SectionProps = {
  title: string
  count?: CountDto | number | string
  to?: string
  linkLabel?: string
  children: ReactNode
}

export function Section({ title, count, to, linkLabel, children }: SectionProps) {
  const titleId = useId()
  const countText =
    count === undefined
      ? null
      : typeof count === 'object'
        ? formatCount(count)
        : String(count)

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <div className="mb-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 id={titleId} className="text-lg font-semibold text-ink">
            {title}
          </h2>
          {countText !== null ? (
            <span className="tabular-nums text-sm text-ink-soft">{countText}</span>
          ) : null}
        </div>
        {to && linkLabel ? (
          <Link
            to={to}
            search={true}
            className="inline-flex min-h-11 items-center text-sm font-medium"
          >
            {linkLabel}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3 pb-3">
      <h1 className="min-w-0 break-words text-xl font-semibold text-ink">{title}</h1>
      {children ? (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </header>
  )
}
