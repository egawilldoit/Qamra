import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Link,
  Outlet,
  useNavigate,
} from '@tanstack/react-router'
import { lazy, Suspense, useCallback } from 'react'
import { ErrorState, SkeletonRows } from './components/states'
import { DetailPanel } from './detail-panel'
import { parseSearch, type Search, useAppSearch } from './lib/search'
import { Shell } from './shell'
import { TaskUrlDrawer } from './components/work-tasks'
import { TodayView } from './views/today'

const ItemDetail = lazy(() => import('./views/item').then(module => ({ default: module.ItemDetail })))

/** The list stays mounted under an open item, so its place is never lost. */
function Root() {
  const { item, chat } = useAppSearch()
  const page = chat && !item ? 'min-w-0 flex-1' : 'min-w-0 flex-1'
  const navigate = useNavigate()
  const close = useCallback(() => {
    void navigate({
      to: '.',
      search: ({ item: _closed, ...rest }: Search) => rest,
      replace: true,
      resetScroll: false,
    })
  }, [navigate])
  return (
    <Shell>
      <div className="flex min-w-0 gap-6">
        <div className={item ? 'min-w-0 flex-1 max-[1099px]:hidden' : page}>
          <Outlet />
        </div>
        {item ? (
          <DetailPanel key={item} itemId={item} label="Item detail" onClose={close}>
            <Suspense fallback={<SkeletonRows />}><ItemDetail id={item} /></Suspense>
          </DetailPanel>
        ) : null}
      </div>
      <TaskUrlDrawer />
    </Shell>
  )
}

function NotFound() {
  return (
    <div className="py-6">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-ink-soft">This address does not match a page in Qamra.</p>
      <Link to="/" className="mt-2 inline-flex min-h-11 items-center font-medium">
        Go to Today
      </Link>
    </div>
  )
}

const root = createRootRoute({
  component: Root,
  notFoundComponent: NotFound,
  validateSearch: parseSearch,
})

const page = (path: string, component: Parameters<typeof createRoute>[0]['component']) =>
  createRoute({ getParentRoute: () => root, path, component })

const routes = [
  page('/', TodayView),
  page('/today', TodayView),
  page('/inbox', lazyRouteComponent(() => import('./views/work-list'), 'InboxView')),
  page('/upcoming', lazyRouteComponent(() => import('./views/work-list'), 'UpcomingView')),
  page('/anytime', lazyRouteComponent(() => import('./views/work-list'), 'AnytimeView')),
  page('/someday', lazyRouteComponent(() => import('./views/work-list'), 'SomedayView')),
  page('/blocked', lazyRouteComponent(() => import('./views/work-list'), 'BlockedView')),
  page('/done', lazyRouteComponent(() => import('./views/work-list'), 'DoneView')),
  page('/projects', lazyRouteComponent(() => import('./views/projects'), 'ProjectsView')),
  page('/projects/$id', lazyRouteComponent(() => import('./views/projects'), 'ProjectView')),
  page('/money', lazyRouteComponent(() => import('./views/money'), 'MoneyView')),
  page('/analytics', lazyRouteComponent(() => import('./views/analytics'), 'AnalyticsView')),
  page('/agents', lazyRouteComponent(() => import('./views/agents'), 'AgentsView')),
  page('/needs-me', lazyRouteComponent(() => import('./views/items'), 'NeedsMeView')),
  page('/running', lazyRouteComponent(() => import('./views/items'), 'RunningView')),
  page('/pinned', lazyRouteComponent(() => import('./views/items'), 'PinnedView')),
  page('/bots', lazyRouteComponent(() => import('./views/bots'), 'BotsView')),
  page('/completed', lazyRouteComponent(() => import('./views/completed'), 'CompletedView')),
  page('/activity', lazyRouteComponent(() => import('./views/activity'), 'ActivityView')),
  page('/items/$id', lazyRouteComponent(() => import('./views/item-page'), 'ItemPage')),
  page('/settings', lazyRouteComponent(() => import('./views/settings'), 'SettingsView')),
  page('/settings/connections', lazyRouteComponent(() => import('./views/connections'), 'ConnectionsView')),
  page('/settings/projects', lazyRouteComponent(() => import('./views/project-settings'), 'ProjectSettingsView')),
]

export const router = createRouter({
  routeTree: root.addChildren(routes),
  scrollRestoration: true,
  defaultPreload: 'intent',
  defaultPendingComponent: () => <SkeletonRows />,
  defaultErrorComponent: ({ error, reset }) => <ErrorState error={error} onRetry={reset} />,
})
