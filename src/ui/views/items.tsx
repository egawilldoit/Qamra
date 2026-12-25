import { useId, useState } from 'react'
import type { ItemDto } from '../../shared/api'
import type { ItemKind, ItemState } from '../../domain/types'
import { TextInput } from '../components/button'
import { Filters, useFilters } from '../components/filters'
import { ItemList } from '../components/item-row'
import { Loaded, LoadMore } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { type ItemFilters, useConnections, useItems } from '../lib/queries'
import type { FilterKey } from '../lib/search'

const FILTERS = ['project', 'source', 'kind', 'state'] as const satisfies readonly FilterKey[]

type Group = { title: string; items: ItemDto[] }

/** Stale rows say what was last seen. They are never shown as running now. */
function runningGroups(items: ItemDto[]): Group[] {
  const fresh = items.filter((item) => item.freshness === 'fresh')
  return [
    { title: 'Active', items: fresh.filter((item) => item.state === 'running') },
    { title: 'Queued', items: fresh.filter((item) => item.state === 'queued') },
    {
      title: 'Waiting',
      items: fresh.filter((item) => item.state !== 'running' && item.state !== 'queued'),
    },
    { title: 'Last known', items: items.filter((item) => item.freshness !== 'fresh') },
  ].filter((group) => group.items.length > 0)
}

/** Sorted by what the owner has to do, so late tasks do not bury a failure. */
function attentionGroups(items: ItemDto[]): Group[] {
  const first = (item: ItemDto) => item.reasons[0]
  const asks = items.filter((item) => first(item) === 'input_requested')
  const blocked = items.filter((item) => first(item) === 'blocked')
  const late = items.filter((item) => first(item) === 'overdue')
  return [
    { title: 'Waiting for your answer', items: asks },
    { title: 'Went wrong', items: items.filter((item) => ![asks, blocked, late].some((group) => group.includes(item))) },
    { title: 'Blocked', items: blocked },
    { title: 'Overdue', items: late },
  ].filter((group) => group.items.length > 0)
}

export function ItemsList({
  view,
  label,
  fixed = {},
  kinds,
  states,
  keys = FILTERS,
  clearTitle,
}: {
  view: NonNullable<ItemFilters['view']>
  label: string
  fixed?: Pick<ItemFilters, 'project'>
  kinds: readonly ItemKind[]
  states: readonly ItemState[]
  keys?: readonly (typeof FILTERS)[number][]
  clearTitle?: string
}) {
  const findId = useId()
  // Titles are private, so this text stays in memory and out of the URL.
  const [find, setFind] = useState('')
  const filters = useFilters(keys)
  const query = useItems({ view, ...filters.values, ...fixed })
  const connections = useConnections()
  return (
    <>
      <Filters keys={keys} kinds={kinds} states={states} />
      <Loaded query={query}>
        {(data) => {
          const coverage = data.pages[0]?.coverage ?? []
          const all = data.pages.flatMap((page) => page.data)
          const wanted = find.trim().toLowerCase()
          const items = wanted ? all.filter((item) => item.title.toLowerCase().includes(wanted)) : all
          const allConnected = connections.data?.data.every((row) => row.state === 'connected') ?? false
          const kind = resolveEmpty(
            coverage,
            connections.data?.data.filter(
              (row) => !filters.values.source || row.id === filters.values.source,
            ),
            filters.active,
          )
          return (
            <>
              <CoverageNote coverage={coverage} />
              {all.length > 5 ? (
                <div className="max-w-xs pb-2">
                  <label htmlFor={findId} className="sr-only">
                    Find in loaded rows
                  </label>
                  <TextInput
                    id={findId}
                    type="text"
                    autoComplete="off"
                    placeholder="Find in loaded rows"
                    value={find}
                    onChange={(event) => setFind(event.target.value)}
                  />
                </div>
              ) : null}
              {all.length === 0 ? (
                <EmptyState
                  kind={kind === 'all-clear' && !allConnected ? 'partial' : kind}
                  onClear={filters.clear}
                  {...(clearTitle ? { clearTitle } : {})}
                />
              ) : items.length === 0 ? (
                <p className="py-6 text-ink-soft">No loaded row has that text.</p>
              ) : view === 'running' || view === 'attention' ? (
                <div className="space-y-6">
                  {(view === 'running' ? runningGroups : attentionGroups)(items).map((group) => (
                    <Section key={group.title} title={group.title}>
                      <ItemList items={group.items} label={group.title} flat={view === 'attention'} />
                    </Section>
                  ))}
                </div>
              ) : (
                <ItemList items={items} label={label} flat={view !== 'all'} showProject={!fixed.project} />
              )}
              <LoadMore query={query} />
            </>
          )
        }}
      </Loaded>
    </>
  )
}

export const ALL_KINDS = ['task', 'thread', 'job', 'bot', 'incident'] as const
export const ALL_STATES = [
  'running', 'queued', 'waiting', 'in_progress', 'todo', 'review', 'blocked', 'completed', 'failed',
  'missed', 'interrupted', 'cancelled', 'scheduled', 'paused', 'online', 'degraded', 'open', 'unknown',
] as const satisfies readonly ItemState[]

export function NeedsMeView() {
  return (
    <>
      <PageHeader title="Needs me" />
      <ItemsList
        view="attention"
        label="Needs me"
        kinds={ALL_KINDS}
        states={['waiting', 'blocked', 'failed', 'missed', 'completed', 'open', 'todo', 'in_progress', 'review']}
      />
    </>
  )
}

export function RunningView() {
  return (
    <>
      <PageHeader title="Running" />
      <ItemsList
        view="running"
        label="Running"
        kinds={['thread', 'job']}
        states={['running', 'queued', 'waiting', 'completed']}
        clearTitle="Nothing is running."
      />
    </>
  )
}

export function PinnedView() {
  return (
    <>
      <PageHeader title="Pinned" />
      <ItemsList
        view="pinned"
        label="Pinned"
        kinds={ALL_KINDS}
        states={ALL_STATES}
        clearTitle="Nothing is pinned."
      />
    </>
  )
}
