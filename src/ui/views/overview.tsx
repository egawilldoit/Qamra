import type { ConnectionDto, CoverageDto, OverviewDto } from '../../shared/api'
import { localDate } from '../../domain/time'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import { NativeTaskRow, useEgaSync, useNativeToday } from '../components/native'
import { Button } from '../components/button'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { formatUnits } from '../lib/format'
import { useOverview, useSettings } from '../lib/queries'
import { MoneySummaryCard } from '../components/money-card'

/** "All clear" needs every source, so an inexact count never earns it. */
function emptyKind(coverage: CoverageDto[], connections: ConnectionDto[], exact: boolean) {
  const kind = resolveEmpty(coverage, connections)
  return kind === 'all-clear' && !exact ? 'partial' : kind
}

function OverviewSections({ data }: { data: OverviewDto }) {
  const { attention, running, today, coverage, connections } = data
  const nativeToday = useNativeToday()
  const egaSyncEnabled = useEgaSync().data?.egaSyncEnabled ?? true
  const settings = useSettings().data
  const planningToday = settings ? localDate(Date.now(), settings.planningZone) : (nativeToday.data?.date ?? data.date)

  const nativeTasks = nativeToday.data?.tasks ?? []
  const visibleConnections = connections.filter((c) => c.id !== 'ega' || egaSyncEnabled)
  const todayCoverage = egaSyncEnabled ? coverage.filter((scope) => scope.scopeId === 'ega:today') : []
  const ega = egaSyncEnabled ? connections.filter((connection) => connection.id === 'ega') : []

  const totalTodayCount = nativeTasks.length + (egaSyncEnabled ? today.count.value : 0)

  return (
    <div className="space-y-8">
      <CoverageNote coverage={coverage} />
      <MoneySummaryCard />
      <Section title="Needs me" count={attention.count} to="/needs-me" linkLabel="See all">
        {attention.items.length > 0 ? (
          <ItemList items={attention.items} label="Needs me" flat />
        ) : (
          <EmptyState kind={emptyKind(coverage, visibleConnections, attention.count.exact)} />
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
            kind={emptyKind(coverage, visibleConnections, running.count.exact)}
            clearTitle="Nothing is running."
          />
        )}
      </Section>
      <Section title="Today" count={totalTodayCount} to="/today" linkLabel="See the plan">
        {nativeToday.isError ? (
          <p role="alert" className="py-2 text-sm text-warn">
            Qamra tasks could not be loaded.{' '}
            <Button variant="quiet" size="sm" onClick={() => void nativeToday.refetch()}>Try again</Button>
          </p>
        ) : nativeToday.isPending ? (
          <p className="py-2 text-sm text-ink-soft">Loading Qamra tasks…</p>
        ) : null}
        {nativeTasks.length > 0 ? (
          <ul className="divide-y divide-line">
            {nativeTasks.slice(0, 6).map((task) => (
              <NativeTaskRow
                key={task.id}
                task={task}
                today={planningToday}
                planningToday={planningToday}
                showProject
              />
            ))}
          </ul>
        ) : null}
        {egaSyncEnabled && today.items.length > 0 ? (
          <ItemList items={today.items.map((row) => row.item)} label="Today" flat />
        ) : null}
        {totalTodayCount === 0 && !nativeToday.isError && !nativeToday.isPending ? (
          egaSyncEnabled ? (
            <EmptyState
              kind={emptyKind(todayCoverage, ega, today.count.exact)}
              only="EGA House"
              clearTitle={
                today.observed ? 'Nothing left in the plan for today.' : 'No plan seen for today.'
              }
            />
          ) : (
            <p className="py-2 text-sm text-ink-soft">Nothing planned for today yet.</p>
          )
        ) : null}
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
