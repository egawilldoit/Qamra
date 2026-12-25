import { Filters, useFilters } from '../components/filters'
import { OutcomeDays } from '../components/history'
import { Loaded, LoadMore } from '../components/loader'
import { PageHeader } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { useConnections, useOutcomes, useSettings } from '../lib/queries'

const KEYS = ['project', 'source', 'state', 'delivery', 'date'] as const

export function CompletedView() {
  const filters = useFilters(KEYS)
  const query = useOutcomes(filters.values)
  const connections = useConnections().data?.data
  const zone = useSettings().data?.ownerZone ?? 'UTC'
  return (
    <>
      <PageHeader title="Completed" />
      <p className="max-w-[65ch] pb-3 text-sm text-ink-soft">
        Finished tasks, runs and job executions from the last 30 days. A finished run does not mean its
        work was merged, deployed or accepted.
      </p>
      <Filters
        keys={KEYS}
        blankState="Status: completed"
        states={['failed', 'interrupted', 'cancelled', 'rolled_back']}
      />
      <Loaded query={query}>
        {(data) => {
          const outcomes = data.pages.flatMap((page) => page.data)
          const coverage = data.pages[0]?.coverage ?? []
          return (
            <>
              <CoverageNote coverage={coverage} />
              {outcomes.length > 0 ? (
                <OutcomeDays outcomes={outcomes} zone={zone} />
              ) : (
                <EmptyState
                  kind={resolveEmpty(
                    coverage,
                    connections?.filter((row) => !filters.values.source || row.id === filters.values.source),
                    filters.active,
                  )}
                  onClear={filters.clear}
                  clearTitle="Nothing completed yet."
                />
              )}
              <LoadMore query={query} />
            </>
          )
        }}
      </Loaded>
    </>
  )
}
