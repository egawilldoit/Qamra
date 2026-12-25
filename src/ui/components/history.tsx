import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { DELIVERY_LABEL, KIND_LABEL, REASON_LABEL, STATE_LABEL } from '../../domain/labels'
import { localDate } from '../../domain/time'
import type { EventDto, OutcomeDto } from '../../shared/api'
import { formatInstant, formatPlanDate } from '../lib/format'
import type { Search } from '../lib/search'
import { rememberListPosition } from '../detail-panel'
import { SourceMark } from './state-mark'

function HistoryRow({
  row,
  what,
  when,
}: {
  row: Pick<EventDto, 'itemId' | 'title' | 'projectName' | 'source' | 'kind'>
  what: ReactNode
  when: ReactNode
}) {
  return (
    <li>
      <Link
        to="."
        search={(previous: Search) => ({ ...previous, item: row.itemId })}
        resetScroll={false}
        data-item-id={row.itemId}
        onClick={() => rememberListPosition(row.itemId)}
        className="flex min-h-14 min-w-0 flex-col justify-center gap-1 px-3 py-2.5 text-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-surface min-[760px]:px-4"
      >
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          {row.projectName ? (
            <span className="text-xs font-medium text-ink-soft">{row.projectName}</span>
          ) : null}
          <span className="min-w-0 flex-1 truncate font-medium">{row.title}</span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
          {what}
          <SourceMark source={row.source} />
          <span className="text-xs text-ink-soft">{KIND_LABEL[row.kind].one}</span>
          <span className="tabular-nums text-xs text-ink-soft">{when}</span>
        </span>
      </Link>
    </li>
  )
}

const describe = (state: EventDto['after']) =>
  [
    STATE_LABEL[state.state],
    ...(state.delivery ? [`delivery ${DELIVERY_LABEL[state.delivery].toLowerCase()}`] : []),
    ...state.reasons.map((reason) => REASON_LABEL[reason].toLowerCase()),
  ].join(', ')

export function EventRow({ event, zone }: { event: EventDto; zone: string }) {
  return (
    <HistoryRow
      row={event}
      what={
        <span>
          {event.before ? `${describe(event.before)} → ` : 'First seen: '}
          <span className="font-medium">{describe(event.after)}</span>
        </span>
      }
      when={`Observed ${formatInstant(event.observedAt, zone)}`}
    />
  )
}

export function OutcomeRow({ outcome, zone }: { outcome: OutcomeDto; zone: string }) {
  return (
    <HistoryRow
      row={outcome}
      what={
        <>
          <span className={outcome.state === 'failed' ? 'font-medium text-danger' : 'font-medium'}>
            {STATE_LABEL[outcome.state]}
          </span>
          {outcome.delivery ? (
            <span className={outcome.delivery === 'failed' ? 'text-danger' : 'text-ink-soft'}>
              Delivery {DELIVERY_LABEL[outcome.delivery].toLowerCase()}
            </span>
          ) : null}
        </>
      }
      when={
        outcome.completedAt === null
          ? `End time not reported. Observed ${formatInstant(outcome.observedAt, zone)}`
          : formatInstant(outcome.completedAt, zone)
      }
    />
  )
}

/** Outcomes under one heading per day in the owner's zone. */
export function OutcomeDays({ outcomes, zone }: { outcomes: OutcomeDto[]; zone: string }) {
  const days = Map.groupBy(outcomes, (row) => localDate(row.completedAt ?? row.observedAt, zone))
  return (
    <div className="space-y-6">
      {[...days].map(([day, rows]) => (
        <section key={day} aria-label={formatPlanDate(day)}>
          <h2 className="pb-1 text-sm font-semibold text-ink-soft">{formatPlanDate(day)}</h2>
          <ul className="divide-y divide-line">
            {rows.map((outcome) => (
              <OutcomeRow key={outcome.id} outcome={outcome} zone={zone} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
