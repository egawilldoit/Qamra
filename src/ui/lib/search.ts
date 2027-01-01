import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useMemo } from 'react'
import {
  DELIVERY_STATES,
  type DeliveryState,
  ITEM_KINDS,
  ITEM_STATES,
  type ItemKind,
  type ItemState,
  PROVIDERS,
  type Provider,
} from '../../domain/types'
import { isPlanDate } from '../../domain/time'

const TABS = ['work', 'money', 'tasks', 'agents', 'time'] as const
const MONEY_SECTIONS = ['overview', 'movements', 'obligations', 'budget', 'close'] as const

/** Google Calendar signs in like the sources do, but holds no agent work. */
const CONNECTION_SOURCES = [...PROVIDERS, 'google'] as const
type ConnectionSource = (typeof CONNECTION_SOURCES)[number]

export type SearchTab = (typeof TABS)[number]
export type SearchMoneySection = (typeof MONEY_SECTIONS)[number]

/** Everything the URL may hold: identifiers and fixed words, never titles. */
export type Search = {
  item?: string
  /** Open native task in the task detail panel. */
  task?: string
  movement?: string
  period?: string
  /** The chat key of a bot's chat that is open next to its main one. */
  chat?: string
  project?: string
  source?: Provider
  kind?: ItemKind
  state?: ItemState
  delivery?: DeliveryState
  date?: string
  tab?: SearchTab
  section?: SearchMoneySection
  connected?: ConnectionSource
  failed?: ConnectionSource
  reason?: string
}
export type FilterKey = 'project' | 'source' | 'kind' | 'state' | 'delivery' | 'date'

const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  options.find((option) => option === value)
const matching = (pattern: RegExp, value: unknown): string | undefined =>
  typeof value === 'string' && pattern.test(value) ? value : undefined

/** Unknown or malformed values are dropped instead of breaking the page. */
export function parseSearch(raw: Record<string, unknown>): Search {
  const parsed = {
    item: matching(/^[A-Za-z0-9_.-]{1,80}$/, raw.item),
    task: matching(/^[A-Za-z0-9_.-]{1,80}$/, raw.task),
    movement: matching(/^[A-Za-z0-9_.-]{1,80}$/, raw.movement),
    period: matching(/^[A-Za-z0-9_.-]{1,80}$/, raw.period),
    chat: matching(/^[A-Za-z0-9_.-]{1,80}~[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/, raw.chat),
    project: matching(/^[A-Za-z0-9_.-]{1,80}$/, raw.project),
    source: oneOf(PROVIDERS, raw.source),
    kind: oneOf(ITEM_KINDS, raw.kind),
    state: oneOf(ITEM_STATES, raw.state),
    delivery: oneOf(DELIVERY_STATES, raw.delivery),
    date: typeof raw.date === 'string' && isPlanDate(raw.date) ? raw.date : undefined,
    tab: oneOf(TABS, raw.tab),
    section: oneOf(MONEY_SECTIONS, raw.section),
    connected: oneOf(CONNECTION_SOURCES, raw.connected),
    failed: oneOf(CONNECTION_SOURCES, raw.failed),
    reason: matching(/^[a-z_]{1,40}$/, raw.reason),
  }
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)) as Search
}

/** The router keeps keys that validation dropped, so values are parsed again on read. */
export function useAppSearch(): Search {
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  return useMemo(() => parseSearch(raw), [raw])
}

/** Changes part of the URL state and keeps the rest, the open item included. */
export function useSetSearch(): (changes: { [K in keyof Search]?: Search[K] | undefined }) => void {
  const navigate = useNavigate()
  return useCallback(
    (changes) => {
      void navigate({
        to: '.',
        search: (previous: Search) => parseSearch({ ...previous, ...changes }),
        replace: true,
        resetScroll: false,
      })
    },
    [navigate],
  )
}
