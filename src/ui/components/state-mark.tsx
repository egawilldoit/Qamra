import {
  Ban,
  Bot,
  Building,
  CalendarClock,
  CalendarX,
  Circle,
  CircleCheck,
  CircleDot,
  CirclePause,
  CircleQuestionMark,
  CircleSlash,
  CircleX,
  Clock,
  Eye,
  Hourglass,
  LoaderCircle,
  MessageCircleQuestionMark,
  Pause,
  SendHorizontal,
  Siren,
  SquareTerminal,
  TriangleExclamationPoint,
  Undo2,
  Wifi,
} from 'lucide-react'
import type { ItemDto } from '../../shared/api'
import type { Provider, Reason } from '../../domain/types'
import { REASON_LABEL, SOURCE_LABEL, describeState } from '../../domain/labels'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export type StateMarkItem = Pick<
  ItemDto,
  'state' | 'nativeState' | 'evidence' | 'delivery' | 'freshness'
>

type Tone = 'danger' | 'warn' | 'neutral'

function toneClass(tone: Tone): string {
  if (tone === 'danger') return 'text-danger'
  if (tone === 'warn') return 'text-warn'
  return 'text-ink-soft'
}

function stateTone(item: StateMarkItem): Tone {
  if (
    item.delivery === 'failed' ||
    item.state === 'failed' ||
    item.state === 'missed' ||
    item.state === 'interrupted' ||
    item.state === 'rolled_back' ||
    item.state === 'open'
  ) {
    return 'danger'
  }
  if (
    item.freshness !== 'fresh' ||
    (item.state === 'waiting' && item.evidence.waitKind === 'input')
  ) {
    return 'warn'
  }
  return 'neutral'
}

function stateIcon(item: StateMarkItem) {
  if (item.delivery === 'failed') return CircleX
  if (item.state === 'waiting') {
    return item.evidence.waitKind === 'input'
      ? MessageCircleQuestionMark
      : Hourglass
  }
  switch (item.state) {
    case 'running':
      return LoaderCircle
    case 'queued':
      return Clock
    case 'blocked':
      return Ban
    case 'review':
      return Eye
    case 'todo':
      return Circle
    case 'in_progress':
      return CircleDot
    case 'completed':
      return CircleCheck
    case 'failed':
      return CircleX
    case 'missed':
      return CalendarX
    case 'interrupted':
      return CirclePause
    case 'cancelled':
      return CircleSlash
    case 'rolled_back':
      return Undo2
    case 'scheduled':
      return CalendarClock
    case 'paused':
      return Pause
    case 'online':
      return Wifi
    case 'degraded':
      return TriangleExclamationPoint
    case 'open':
      return Siren
    case 'resolved':
      return CircleCheck
    case 'unknown':
      return CircleQuestionMark
  }
  return CircleQuestionMark
}

export function StateMark({ item }: { item: StateMarkItem }) {
  const Icon = stateIcon(item)
  const tone = stateTone(item)
  return (
    <span
      className={cx(
        'inline-flex min-w-0 items-center gap-1.5 text-sm font-medium',
        toneClass(tone),
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.8} />
      <span>{describeState(item)}</span>
    </span>
  )
}

function reasonTone(reason: Reason): Tone {
  if (reason === 'input_requested') return 'warn'
  if (
    reason === 'run_failed' ||
    reason === 'execution_failed' ||
    reason === 'execution_missed' ||
    reason === 'delivery_failed' ||
    reason === 'incident_open'
  ) {
    return 'danger'
  }
  return 'neutral'
}

function reasonIcon(reason: Reason) {
  switch (reason) {
    case 'input_requested':
      return MessageCircleQuestionMark
    case 'run_failed':
      return CircleX
    case 'execution_failed':
      return CircleX
    case 'execution_missed':
      return CalendarX
    case 'delivery_failed':
      return SendHorizontal
    case 'incident_open':
      return Siren
    case 'blocked':
      return Ban
    case 'overdue':
      return Clock
  }
  return CircleQuestionMark
}

export function ReasonMark({ reason }: { reason: Reason }) {
  const Icon = reasonIcon(reason)
  return (
    <span
      className={cx(
        'inline-flex min-w-0 items-center gap-1.5 text-sm font-medium',
        toneClass(reasonTone(reason)),
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.8} />
      <span>{REASON_LABEL[reason]}</span>
    </span>
  )
}

export function SourceMark({ source }: { source: Provider }) {
  const Icon =
    source === 'ega' ? Building : source === 't3' ? SquareTerminal : Bot
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-soft">
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
      <span>{SOURCE_LABEL[source]}</span>
    </span>
  )
}
