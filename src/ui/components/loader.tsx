import type { UseInfiniteQueryResult, UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Button } from './button'
import { ErrorState, SkeletonRows } from './states'

/** Loading, failure and data for one query. A failed refresh keeps the last data visible. */
export function Loaded<T>({
  query,
  rows,
  children,
}: {
  query: UseQueryResult<T> | UseInfiniteQueryResult<T>
  rows?: number
  children: (data: T) => ReactNode
}) {
  const retry = () => void query.refetch()
  if (query.data === undefined) {
    return query.isError ? (
      <ErrorState error={query.error} onRetry={retry} />
    ) : (
      <SkeletonRows {...(rows === undefined ? {} : { rows })} />
    )
  }
  return (
    <>
      {query.isError ? <ErrorState error={query.error} onRetry={retry} /> : null}
      {children(query.data)}
    </>
  )
}

export function LoadMore({
  query,
}: {
  query: Pick<UseInfiniteQueryResult<unknown>, 'hasNextPage' | 'isFetchingNextPage' | 'fetchNextPage'>
}) {
  if (!query.hasNextPage) return null
  return (
    <div className="pt-3">
      <Button
        variant="quiet"
        size="sm"
        pending={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
      >
        Load more
      </Button>
    </div>
  )
}
