import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Pin } from 'lucide-react'
import type { ItemDto } from '../../shared/api'
import { plural } from '../lib/format'
import { usePin } from '../lib/queries'
import type { Search } from '../lib/search'
import { rememberListPosition } from '../detail-panel'
import { Age } from './moon-phase'
import { ReasonMark, SourceMark, StateMark } from './state-mark'
import { IconButton } from './button'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export type ItemRowProps = {
  item: ItemDto
  showProject?: boolean
  /** Listed work that belongs to this row. Collapsed at first. */
  nested?: readonly ItemDto[]
}

export function ItemRow({
  item,
  showProject = true,
  nested = [],
}: ItemRowProps) {
  const pin = usePin()
  const [expanded, setExpanded] = useState(false)
  const canExpand = nested.length > 0
  const primaryReason = item.reasons[0]

  return (
    <>
      <li className="min-h-14">
        <div className="flex min-w-0 items-start">
          <Link
            to="."
            search={(previous: Search) => ({ ...previous, item: item.id })}
            resetScroll={false}
            data-item-id={item.id}
            onClick={() => rememberListPosition(item.id)}
            className="flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-2.5 text-left text-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-surface min-[760px]:px-4"
          >
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {showProject && item.projectName ? (
                <span className="max-w-full shrink-0 break-words text-xs font-medium text-ink-soft">
                  {item.projectName}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate text-base font-medium text-ink">
                {item.title}
              </span>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {primaryReason ? (
                <ReasonMark reason={primaryReason} />
              ) : (
                <StateMark item={item} />
              )}
              {item.reasons.length > 1 ? (
                <span className="text-xs text-ink-soft">
                  +{item.reasons.length - 1}
                </span>
              ) : null}
              <SourceMark source={item.source} />
              <Age at={item.observedAt} freshness={item.freshness} />
            </div>
          </Link>
          <div className="shrink-0 pr-1 pt-1">
            <IconButton
              label={item.pinned ? 'Unpin' : 'Pin'}
              pressed={item.pinned}
              onClick={() => pin.mutate({ id: item.id, pinned: !item.pinned })}
            >
              <Pin
                aria-hidden="true"
                className={cx('size-4', item.pinned && 'fill-current')}
                strokeWidth={1.75}
              />
            </IconButton>
          </div>
        </div>
        {canExpand ? (
          <div className="-mt-1 px-3 pb-1 min-[760px]:px-4">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-ink-soft transition-colors duration-[160ms] ease-out hover:text-ink"
            >
              <ChevronRight
                aria-hidden="true"
                className={cx(
                  'size-3.5 shrink-0 transition-transform duration-[160ms] ease-out',
                  expanded && 'rotate-90',
                )}
              />
              {plural(nested.length, 'related row', 'related rows')}
            </button>
          </div>
        ) : null}
      </li>
      {canExpand && expanded ? (
        <li className="bg-surface/50">
          <div className="py-1 pl-4 pr-3 min-[760px]:pl-6 min-[760px]:pr-4">
            <ItemList items={nested} label={`Related to ${item.title}`} showProject={showProject} />
          </div>
        </li>
      ) : null}
    </>
  )
}

export function ItemList({
  items,
  label,
  showProject = true,
  flat = false,
}: {
  items: readonly ItemDto[]
  label: string
  showProject?: boolean
  /** Keeps every row visible where hiding one would hide something urgent. */
  flat?: boolean
}) {
  const listed = new Set(flat ? [] : items.map((item) => item.id))
  const nested = Map.groupBy(
    items.filter((item) => item.parentId !== null && listed.has(item.parentId)),
    (item) => item.parentId,
  )
  const top = items.filter((item) => item.parentId === null || !listed.has(item.parentId))
  return (
    <ul aria-label={label} className="divide-y divide-line">
      {top.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          showProject={showProject}
          nested={nested.get(item.id) ?? []}
        />
      ))}
    </ul>
  )
}
