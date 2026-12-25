import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Pin } from 'lucide-react'
import { REASON_LABEL, describeState } from '../../domain/labels'
import { daysBetween } from '../../domain/time'
import type { ItemDto } from '../../shared/api'
import { plural } from '../lib/format'
import { useOverview, usePin } from '../lib/queries'
import type { Search } from '../lib/search'
import { rememberListPosition } from '../detail-panel'
import { Age } from './moon-phase'
import { SourceMark, StateText, StateTile } from './state-mark'
import { Face, moodOf } from './face'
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
  const today = useOverview().data?.date
  const primaryReason = item.reasons[0]
  const late = item.dueDate && today ? daysBetween(item.dueDate, today) : 0
  const state =
    primaryReason === 'overdue' && late > 0
      ? `Overdue ${plural(late, 'day', 'days')}`
      : primaryReason
        ? REASON_LABEL[primaryReason]
        : describeState(item)

  return (
    <>
      <li className="group/row">
        <div className="flex min-w-0 items-center rounded-control transition-colors duration-[160ms] ease-out hover:bg-surface">
          <Link
            to="."
            search={(previous: Search) => ({ ...previous, item: item.id })}
            resetScroll={false}
            data-item-id={item.id}
            onClick={() => rememberListPosition(item.id)}
            className="face-host flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-control px-2 py-2.5 text-left text-ink no-underline min-[760px]:px-3"
          >
            {item.kind === 'bot' ? <Face name={item.title} mood={moodOf(item)} size={36} /> : <StateTile item={item} />}
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words text-base font-medium">{item.title}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <StateText item={item}>
                  {state}
                  {item.reasons.length > 1 ? `, and ${item.reasons.length - 1} more` : ''}
                </StateText>
                {showProject && item.projectName ? (
                  <span className="min-w-0 truncate text-sm text-ink-soft">{item.projectName}</span>
                ) : null}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <SourceMark source={item.source} compact />
              <Age at={item.observedAt} freshness={item.freshness} />
            </span>
          </Link>
          <IconButton
            label={item.pinned ? 'Unpin' : 'Pin'}
            pressed={item.pinned}
            onClick={() => pin.mutate({ id: item.id, pinned: !item.pinned })}
            className={
              item.pinned
                ? undefined
                : 'pointer-fine:opacity-0 focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100'
            }
          >
            <Pin aria-hidden="true" className={cx('size-4', item.pinned && 'fill-current')} strokeWidth={1.75} />
          </IconButton>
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
    <ul aria-label={label} className="space-y-0.5">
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
