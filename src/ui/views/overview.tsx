import type { ConnectionDto, CoverageDto, OverviewDto } from '../../shared/api'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { formatUnits } from '../lib/format'
import { useOverview } from '../lib/queries'

/** "All clear" needs every source, so an inexact count never earns it. */
function emptyKind(coverage: CoverageDto[], connections: ConnectionDto[], exact: boolean) {
  const kind = resolveEmpty(coverage, connections)
  return kind === 'all-clear' && !exact ? 'partial' : kind
}

function OverviewSections({ data }: { data: OverviewDto }) {
  const { attention, running, today, coverage, connections } = data
  if (connections.every((connection) => connection.state === 'disconnected')) {
    return <EmptyState kind="first-connection" />
  }
  const todayCoverage = coverage.filter((scope) => scope.scopeId === 'ega:today')
  const ega = connections.filter((connection) => connection.id === 'ega')
  return (
    <div className="space-y-8">
      <CoverageNote coverage={coverage} />
      <Section title="Needs me" count={attention.count} to="/needs-me" linkLabel="See all">
        {attention.items.length > 0 ? (
          <ItemList items={attention.items} label="Needs me" flat />
        ) : (
          <EmptyState kind={emptyKind(coverage, connections, attention.count.exact)} />
        )}
      </Section>
      <Section title="Running" count={running.count} to="/running" linkLabel="See all">
        {running.count.value > 0 ? (
          <p className="pb-1 text-xs text-ink-soft">{formatUnits(running.count.units)}</p>
        ) : null}
        {running.items.length > 0 ? (
          <ItemList items={running.items} label="Running" />
        ) : (
          <EmptyState
            kind={emptyKind(coverage, connections, running.count.exact)}
            clearTitle="Nothing is running."
          />
        )}
      </Section>
      <Section title="Today" count={today.count} to="/today" linkLabel="See the plan">
        {today.items.length > 0 ? (
          <ItemList items={today.items.map((row) => row.item)} label="Today" flat />
        ) : (
          <EmptyState
            kind={emptyKind(todayCoverage, ega, today.count.exact)}
            only="EGA House"
            clearTitle={
              today.observed ? 'Nothing left in the plan for today.' : 'No plan seen for today.'
            }
          />
        )}
      </Section>
    </div>
  )
}

export function OverviewView() {
  const query = useOverview()
  return (
    <>
      <PageHeader title="Overview" />
      <Loaded query={query} rows={8}>
        {(data) => <OverviewSections data={data} />}
      </Loaded>
    </>
  )
}
