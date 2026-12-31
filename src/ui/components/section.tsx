import { useId } from 'react'
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { CountDto } from '../../shared/api'
import { formatCount } from '../lib/format'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Badge } from '@astryxdesign/core/Badge'
import { Stack } from '@astryxdesign/core/Stack'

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
          <Heading level={2} id={titleId} weight="semibold">
            {title}
          </Heading>
          {countText !== null ? (
            <Text color="secondary" hasTabularNumbers>{countText}</Text>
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

export function PageHeader({title, description, icon, count, children}: {
  title: string; description?: string; icon?: ReactNode; count?: number; children?: ReactNode
}) {
  return <header className="flex min-w-0 flex-wrap items-start justify-between gap-3 pb-3">
    <Stack direction="horizontal" gap={2} align="start" className="min-w-0 flex-1">
      {icon}
      <Stack className="min-w-0 flex-1">
        <Stack direction="horizontal" wrap="wrap" gap={2} align="center" className="min-w-0">
          <Heading level={1} weight="semibold" wordBreak="break-word">{title}</Heading>
          {count !== undefined ? <Badge label={String(count)} /> : null}
        </Stack>
        {description ? <Text as="p" color="secondary" textWrap="wrap">{description}</Text> : null}
      </Stack>
    </Stack>
    {children ? <Stack direction="horizontal" wrap="wrap" gap={2} align="center" className="min-w-0 max-[559px]:w-full">{children}</Stack> : null}
  </header>
}
