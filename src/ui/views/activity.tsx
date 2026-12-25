import { useEffect, useRef } from 'react'
import type { ActivityDto } from '../../shared/api'
import { Button } from '../components/button'
import { Filters, useFilters } from '../components/filters'
import { EventRow } from '../components/history'
import { useAnnounce } from '../components/live-region'
import { Loaded, LoadMore } from '../components/loader'
import { PageHeader } from '../components/section'
import { CoverageNote, EmptyState, ErrorState, resolveEmpty } from '../components/states'
import { useActivity, useConnections, useMarkRead, useSettings } from '../lib/queries'
import { useAppSearch } from '../lib/search'

function Feed({ pages, onClear }: { pages: ActivityDto[]; onClear: () => void }) {
  const zone = useSettings().data?.ownerZone ?? 'UTC'
  const connections = useConnections().data?.data
  const { project } = useAppSearch()
  const divider = useRef<HTMLLIElement>(null)
  const events = pages.flatMap((page) => page.data)
  const readSeq = pages[0]?.readSeq ?? 0
  const coverage = pages[0]?.coverage ?? []
  const firstRead = events.findIndex((event) => event.seq <= readSeq)

  // Opens where the owner stopped reading, once that point is loaded. Refreshes never move the page.
  const found = firstRead >= 0
  useEffect(() => {
    divider.current?.scrollIntoView({ block: 'center' })
  }, [found])

  return (
    <>
      <CoverageNote coverage={coverage} />
      {events.length === 0 ? (
        <EmptyState
          kind={resolveEmpty(coverage, connections, project !== undefined)}
          onClear={onClear}
          clearTitle="No changes observed yet."
        />
      ) : (
        <ol className="divide-y divide-line" aria-label="Observed changes, newest first">
          {events.map((event, index) => [
            index === firstRead && index > 0 ? (
              <li
                key="divider"
                ref={divider}
                className="border-accent! py-2 text-center text-xs font-medium text-accent"
              >
                New above. You read everything below.
              </li>
            ) : null,
            <EventRow key={event.seq} event={event} zone={zone} />,
          ])}
        </ol>
      )}
    </>
  )
}

export function ActivityView() {
  const filters = useFilters(['project'])
  const { project } = filters.values
  const query = useActivity(project)
  const markRead = useMarkRead()
  const announce = useAnnounce()
  const first = query.data?.pages[0]
  const newest = first?.data[0]?.seq
  return (
    <>
      <PageHeader title="Activity">
        {first && first.unread > 0 && newest !== undefined ? (
          <>
            <span className="tabular-nums text-sm text-ink-soft">{first.unread} unread</span>
            <Button
              variant="quiet"
              size="sm"
              pending={markRead.isPending}
              onClick={() =>
                markRead.mutate(
                  { feed: first.feed, seq: newest },
                  { onSuccess: () => announce('Marked as read') },
                )
              }
            >
              Mark read
            </Button>
          </>
        ) : null}
      </PageHeader>
      <p className="max-w-[65ch] pb-3 text-sm text-ink-soft">
        Changes Qamra observed in the last 30 days. Short runs between two checks can be missing.
      </p>
      {markRead.isError ? <ErrorState error={markRead.error} /> : null}
      <Filters keys={['project']} />
      <Loaded query={query}>
        {(data) => (
          <>
            <Feed key={project ?? 'all'} pages={data.pages} onClear={filters.clear} />
            <LoadMore query={query} />
          </>
        )}
      </Loaded>
    </>
  )
}
