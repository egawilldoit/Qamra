import { ItemList } from '../components/item-row'
import { Loaded, LoadMore } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { useConnections, useItems } from '../lib/queries'

const GROUPS = [
  { title: 'Bots', kind: 'bot' },
  { title: 'Jobs', kind: 'job' },
  { title: 'Incidents', kind: 'incident' },
] as const

/** Every Hermes bot and its jobs, also when nothing is running or wrong. */
export function BotsView() {
  const query = useItems({ view: 'all', source: 'hermes' })
  const hermes = useConnections().data?.data.filter((row) => row.id === 'hermes')
  return (
    <>
      <PageHeader title="Bots" />
      <Loaded query={query}>
        {(data) => {
          const coverage = data.pages[0]?.coverage ?? []
          const items = data.pages.flatMap((page) => page.data)
          return (
            <div className="space-y-6">
              <CoverageNote coverage={coverage} />
              {items.length === 0 ? (
                <EmptyState kind={resolveEmpty(coverage, hermes)} only="Hermes" clearTitle="No bots seen." />
              ) : null}
              {GROUPS.map(({ title, kind }) => {
                const rows = items.filter((item) => item.kind === kind)
                return rows.length > 0 ? (
                  <Section key={kind} title={title}>
                    <ItemList items={rows} label={title} flat />
                  </Section>
                ) : null
              })}
              <LoadMore query={query} />
            </div>
          )
        }}
      </Loaded>
    </>
  )
}
