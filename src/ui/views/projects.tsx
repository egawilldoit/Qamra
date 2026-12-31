import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Heading } from '@astryxdesign/core/Heading'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { FolderKanban, Plus, Search } from 'lucide-react'
import { type FormEvent, useId, useMemo, useState } from 'react'
import { localDate } from '../../domain/time'
import type { ProjectDto } from '../../shared/api'
import { Button, Chip, TextInput } from '../components/button'
import { OutcomeRow } from '../components/history'
import { ItemList } from '../components/item-row'
import { Loaded } from '../components/loader'
import {
  PROJECT_STATUS_LABEL,
  formatTracked,
  useNativeProject,
  useNativeProjects,
  useNativeProjectCreate,
  type NativeProject,
  type NativeProjectStatus,
  type NativeTask,
} from '../components/native'
import { PageHeader, Section } from '../components/section'
import { EmptyState, resolveEmpty } from '../components/states'
import { ScopedHealthNote } from '../components/data-health'
import { NativeTimerPanel } from '../components/timer'
import { InlineQuickAdd } from '../components/work-tasks'
import { TaskRow } from '../components/work/task-row'
import { formatUnits } from '../lib/format'
import { useConnections, useProject, useProjects, useSettings } from '../lib/queries'
import { useAppSearch, useSetSearch } from '../lib/search'
import { ALL_KINDS, ALL_STATES, ItemsList } from './items'

const settingsLink = (
  <Link to="/settings/projects" className="inline-flex min-h-10 items-center text-sm font-medium no-underline hover:underline">
    Manage projects
  </Link>
)

type UnifiedProject = {
  id: string
  name: string
  native: NativeProject | null
  cached: ProjectDto | null
}

type StatusFilter = 'work' | 'active' | 'planned' | 'paused' | 'done' | 'all'
const PAGE_SIZE = 30

function UnifiedProjectRow({ item, exact }: { item: UnifiedProject; exact: boolean }) {
  const { id, name, native, cached } = item
  const work = cached ? formatUnits(cached.units) : ''
  const attention = cached?.attention ?? 0
  const running = cached?.running ?? 0
  const open = native?.tasks.open ?? 0
  const done = native?.tasks.done ?? 0
  return (
    <li>
      <Link
        to="/projects/$id"
        params={{ id }}
        className="flex min-h-12 min-w-0 items-center gap-4 rounded-control px-2 py-2 text-ink no-underline transition-colors duration-150 hover:bg-bubble/60"
      >
        <Stack as="span" className="min-w-0 flex-1">
          <Stack as="span" direction="horizontal" align="center" gap={3} className="min-w-0">
            <Text as="span" weight="medium" maxLines={1} className="text-base">{name}</Text>
            {native && native.status !== 'active' ? <Text as="span" size="xsm" color="secondary" className="shrink-0">{PROJECT_STATUS_LABEL[native.status]}</Text> : null}
            {native?.area ? <Text as="span" size="xsm" color="secondary" maxLines={1}>{native.area.name}</Text> : null}
          </Stack>
          <Stack as="span" direction="horizontal" wrap="wrap" className="gap-x-3">
            {attention > 0 ? <Text as="span" size="xsm" weight="medium" className="text-warn">{attention} need you</Text> : null}
            {running > 0 ? <Text as="span" size="xsm" className="text-accent">{running} running</Text> : null}
            {native && native.trackedSeconds > 0 ? <Text as="span" size="xsm" color="secondary" hasTabularNumbers>{formatTracked(native.trackedSeconds)}</Text> : null}
            {work ? <Text as="span" size="xsm" color="secondary" hasTabularNumbers>{exact ? work : 'At least ' + work}</Text> : null}
          </Stack>
        </Stack>
        {done + open > 0 ? <Stack as="span" className="hidden w-32 shrink-0 min-[760px]:block">
          <ProgressBar label={done + ' of ' + (done + open) + ' tasks done in ' + name} isLabelHidden value={done} max={done + open} variant="neutral" />
        </Stack> : null}
        <Text as="span" hasTabularNumbers weight={open ? 'medium' : 'normal'} color={open ? 'primary' : 'secondary'} className="w-16 shrink-0 text-end">{open ? open + ' open' : done ? 'Done' : ''}</Text>
      </Link>
    </li>
  )
}

export function ProjectsView() {
  const query = useProjects()
  const nativeQuery = useNativeProjects()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [searchText, setSearchText] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('work')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const inputId = useId()

  const create=useNativeProjectCreate()
  const navigate = useNavigate()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setErr(null)
    create.mutate(name.trim(), {
      // An empty project is not in the default list. Open it, ready for its first task.
      onSuccess: (project) => {
        setName('')
        setAdding(false)
        void navigate({ to: '/projects/$id', params: { id: project.id } })
      },
      onError: (e) => setErr(e instanceof Error ? e.message : 'Could not create project.'),
    })
  }

  const nativeProjects = nativeQuery.data?.data ?? []

  const unifiedAll = useMemo(() => {
    const cachedList = query.data?.data ?? []
    const nativeMap = new Map(nativeProjects.map((p) => [p.id, p]))
    const cachedMap = new Map(cachedList.map((p) => [p.id, p]))
    const allIds = [...new Set([...nativeMap.keys(), ...cachedMap.keys()])]
    return allIds.map((id): UnifiedProject => {
      const native = nativeMap.get(id) ?? null
      const cached = cachedMap.get(id) ?? null
      return { id, name: native?.name ?? cached?.name ?? id, native, cached }
    })
  }, [nativeProjects, query.data?.data])

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    const matchesStatus = (u: UnifiedProject) => {
      if (u.native?.isInbox) return false
      const st: NativeProjectStatus | 'archived' = u.native?.status ?? (u.cached?.archived ? 'archived' : 'active')
      if (statusFilter === 'all' || (statusFilter === 'work' && q)) return st !== 'archived'
      // What is worth opening: anything with open tasks, whatever its status says.
      if (statusFilter === 'work') return st !== 'archived' && ((u.native?.tasks.open ?? 0) > 0 || (u.cached?.attention ?? 0) > 0 || (u.cached?.running ?? 0) > 0)
      return st === statusFilter
    }
    const list = unifiedAll.filter(
      (u) => matchesStatus(u) && (!q || u.name.toLowerCase().includes(q) || (u.native?.area?.name ?? '').toLowerCase().includes(q)),
    )
    return list.sort((a, b) => {
      const aOpen = a.native?.tasks.open ?? 0
      const bOpen = b.native?.tasks.open ?? 0
      if (aOpen !== bOpen) return bOpen - aOpen
      const aTracked = a.native?.trackedSeconds ?? 0
      const bTracked = b.native?.trackedSeconds ?? 0
      if (aTracked !== bTracked) return bTracked - aTracked
      return a.name.localeCompare(b.name)
    })
  }, [unifiedAll, searchText, statusFilter])

  const unmapped = query.data?.unmapped
  const hasUnmapped = Boolean(
    unmapped && (Object.keys(unmapped.units).length > 0 || unmapped.attention > 0 || unmapped.running > 0),
  )
  const shown = filtered.slice(0, visibleCount)
  const hasMore = filtered.length > visibleCount

  return (
    <div className="max-w-[var(--content-list-width)] space-y-5">
      <PageHeader title="Projects">
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={create.isPending} onClick={() => {if(adding){create.resetCreateKey();setName('');setErr(null)}setAdding(v=>!v)}}>
            <Plus aria-hidden="true" className="size-4" />
            New project
          </Button>
          {settingsLink}
        </div>
      </PageHeader>

      {adding ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2 rounded-panel border border-line bg-surface p-3">
          <label htmlFor={inputId} className="sr-only">Project name</label>
          <TextInput
            id={inputId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name…"
            disabled={create.isPending}
            autoFocus
            className="min-w-[12rem] flex-1"
          />
          <Button type="submit" size="sm" disabled={create.isPending || !name.trim()}>
            {create.isPending ? 'Creating…' : 'Create'}
          </Button>
          <Button type="button" size="sm" variant="quiet" disabled={create.isPending} onClick={() => {create.resetCreateKey();setName('');setErr(null);setAdding(false)}}>Cancel</Button>
          {err ? <p role="alert" className="w-full text-xs text-danger">{err}</p> : null}
        </form>
      ) : null}

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-soft" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value)
              setVisibleCount(PAGE_SIZE)
            }}
            placeholder="Search projects"
            aria-label="Search projects"
            className="h-9 w-full rounded-control border border-line bg-surface/80 pr-3 pl-8 text-sm text-ink placeholder:text-ink-soft focus:border-accent focus:bg-surface focus:outline-none"
          />
        </div>
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {(
            [
              ['work', 'With open work'],
              ['active', 'Active'],
              ['planned', 'Planned'],
              ['paused', 'Paused'],
              ['done', 'Done'],
              ['all', 'All'],
            ] as const
          ).map(([key, label]) => (
            <Chip
              key={key}
              pressed={statusFilter === key}
              onClick={() => {
                setStatusFilter(key)
                setVisibleCount(PAGE_SIZE)
              }}
            >
              {label}
            </Chip>
          ))}
        </div>
      </div>

      {nativeQuery.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          <span>Could not load projects.</span>
          <Button variant="quiet" size="sm" onClick={() => void nativeQuery.refetch()}>Try again</Button>
        </div>
      ) : null}
      {nativeQuery.isError && filtered.length === 0 ? null : nativeQuery.isLoading && query.isLoading ? (
        <div className="space-y-2 py-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-control bg-surface/70" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-panel border border-dashed border-line px-5 py-8 text-center">
          <p className="text-sm font-medium text-ink">
            {searchText.trim() ? 'No projects match “' + searchText.trim() + '”.' : statusFilter === 'work' ? 'No project has open work right now.' : 'No projects in this filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <ul aria-label="Projects">
            {shown.map((item) => (
              <UnifiedProjectRow key={item.id} item={item} exact={query.data?.exact ?? true} />
            ))}
          </ul>
          {query.data?.coverage ? <ScopedHealthNote coverage={query.data.coverage} /> : null}
          {hasMore ? (
            <div className="flex justify-center pt-2">
              <Button variant="quiet" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                Show more ({filtered.length - visibleCount} remaining)
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {hasUnmapped && !searchText.trim() && !(nativeQuery.isError && filtered.length === 0) ? (
        <ul className="divide-y divide-line/60">
          <UnmappedRow unmapped={unmapped!} />
        </ul>
      ) : null}
    </div>
  )
}

function UnmappedRow({ unmapped }: { unmapped: { units: Partial<Record<string, number>>; attention: number; running: number } }) {
  const work = formatUnits(unmapped.units as Parameters<typeof formatUnits>[0])
  return (
    <li>
      <Link
        to="/projects/$id"
        params={{ id: 'unmapped' }}
        className="flex min-h-14 min-w-0 items-center justify-between gap-3 rounded-control px-3 py-2.5 text-ink no-underline transition-colors duration-150 hover:bg-surface/90"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <FolderKanban aria-hidden="true" className="size-4 shrink-0 text-ink-soft" strokeWidth={1.8} />
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink">Unmapped</span>
            <span className="block text-xs text-ink-soft">Activity that is not linked to a project{work ? ': ' + work : ''}</span>
          </span>
        </span>
      </Link>
    </li>
  )
}

const allWork = (project: string) => (
  <ItemsList
    view="all"
    label="All work"
    fixed={{ project }}
    keys={['source', 'kind', 'state']}
    kinds={ALL_KINDS}
    states={ALL_STATES}
    clearTitle="No agent work observed for this project."
  />
)

type Stage = 'started' | 'next' | 'blocked' | 'someday'
const stageOf = (t: NativeTask): Stage => t.status === 'blocked' ? 'blocked' : t.someday ? 'someday' : t.status === 'in_progress' || t.status === 'review' ? 'started' : 'next'
const STAGES: { title: string; match: Stage }[] = [
  { title: 'In progress', match: 'started' }, { title: 'To do', match: 'next' }, { title: 'Blocked', match: 'blocked' }, { title: 'Someday', match: 'someday' },
]

type ProjectTab = 'tasks' | 'agents' | 'time'

function MappedProject({ id }: { id: string }) {
  const search = useAppSearch()
  const setSearch = useSetSearch()
  const tab: ProjectTab =
    search.tab === 'agents' || search.tab === 'time' ? search.tab : 'tasks'
  const nativeQuery = useNativeProject(id)
  const cachedQuery = useProject(id)
  const connections = useConnections().data?.data
  const settings = useSettings().data
  const zone = settings?.ownerZone ?? 'UTC'
  const planningZone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), planningZone)

  const projectName = nativeQuery.data?.project.name ?? cachedQuery.data?.project.name ?? 'Project'
  const nativeProject = nativeQuery.data?.project ?? null
  const tasks = nativeQuery.data?.tasks ?? []
  const openTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'canceled')
  const doneTasks = tasks.filter((t) => t.status === 'done')

  return (
    <div className="max-w-[var(--content-list-width)] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/projects" className="inline-flex min-h-11 items-center text-sm text-ink-soft no-underline hover:text-ink min-[760px]:hidden">
            Projects
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Heading level={1} weight="semibold" wordBreak="break-word">{projectName}</Heading>
            {nativeProject && nativeProject.status !== 'active' ? (
              <span className="rounded-chip bg-bubble px-2 py-0.5 text-xs font-medium text-ink-soft">
                {PROJECT_STATUS_LABEL[nativeProject.status]}
              </span>
            ) : null}
          </div>
          {nativeProject ? (
            <p className="text-sm text-ink-soft tabular-nums">
              {nativeProject.tasks.open} open, {nativeProject.tasks.done} done
              {nativeProject.trackedSeconds > 0 ? ', ' + formatTracked(nativeProject.trackedSeconds).toLowerCase() : ''}
            </p>
          ) : null}
        </div>
        {settingsLink}
      </div>

      {/* Project Tabs: Tasks, Agents, Time */}
      <div role="tablist" aria-label="Project sections" className="flex gap-1 border-b border-line">
        {(
          [
            ['tasks', 'Tasks (' + openTasks.length + ')'],
            ['agents', 'Agents'],
            ['time', 'Time'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={'project-tab-' + k}
            aria-selected={tab === k}
            onClick={() => setSearch({ tab: k === 'tasks' ? undefined : k })}
            className={
              'min-h-10 border-b-2 px-3 text-sm font-medium transition-colors ' +
              (tab === k ? 'border-accent text-ink' : 'border-transparent text-ink-soft hover:text-ink')
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'tasks' ? (
        <div className="space-y-4">
          <InlineQuickAdd placeholder={'Add a task to ' + projectName} projectId={id} />
          {nativeQuery.isError ? (
            <div role="alert" className="flex items-center justify-between rounded-panel border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
              <span>Could not load tasks for this project.</span>
              <Button variant="quiet" size="sm" onClick={() => void nativeQuery.refetch()}>Try again</Button>
            </div>
          ) : nativeQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => <div key={i} className="h-11 animate-pulse rounded-control bg-surface/70" />)}
            </div>
          ) : openTasks.length === 0 && doneTasks.length === 0 ? (
            <div className="rounded-panel border border-dashed border-line px-5 py-8 text-center text-sm text-ink-soft">
              No tasks in this project yet. Add one above or press N.
            </div>
          ) : (
            <div className="space-y-6">
              {openTasks.length === 0 ? <p className="text-sm text-ink-soft">All tasks in this project are complete.</p> : null}
              {STAGES.map(({ title, match }) => {
                const rows = openTasks.filter((t) => stageOf(t) === match)
                return rows.length ? <Section key={match} title={title} count={rows.length}>
                  <ul aria-label={title + ' in ' + projectName}>{rows.map((task) => <TaskRow key={task.id} task={task} today={today} showProject={false} />)}</ul>
                </Section> : null
              })}
              {doneTasks.length > 0 ? <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={'Completed (' + doneTasks.length + ')'}>
                <ul aria-label="Completed tasks">{doneTasks.map((task) => <TaskRow key={task.id} task={task} today={today} showProject={false} />)}</ul>
              </Collapsible> : null}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'agents' ? (
        <Loaded query={cachedQuery}>
          {({ project, exact, attention, running, today: todayItems, outcomes, coverage }) => (
            <div className="space-y-6">
              <ScopedHealthNote coverage={coverage} />
              {coverage.length === 0 ? <EmptyState kind={resolveEmpty(coverage, connections)} /> : null}
              {attention.length > 0 ? (
                <Section title="Needs me" count={{ value: project.attention, exact, units: {} }}>
                  <ItemList items={attention} label="Needs me" showProject={false} flat />
                </Section>
              ) : null}
              {running.length > 0 ? (
                <Section title="Running">
                  <ItemList items={running} label="Running" showProject={false} />
                </Section>
              ) : null}
              {todayItems.length > 0 ? (
                <Section title="Today" count={todayItems.length}>
                  <ItemList items={todayItems.map((row) => row.item)} label="Today" showProject={false} flat />
                </Section>
              ) : null}
              {outcomes.length > 0 ? (
                <Section title="Completed lately">
                  <ul className="divide-y divide-line">
                    {outcomes.map((outcome) => (
                      <OutcomeRow key={outcome.id} outcome={{ ...outcome, projectName: null }} zone={zone} />
                    ))}
                  </ul>
                </Section>
              ) : null}
              <Section title="All agent work">{allWork(id)}</Section>
            </div>
          )}
        </Loaded>
      ) : null}

      {tab === 'time' ? (
        <div className="space-y-4">
          <NativeTimerPanel projectId={id} projectName={projectName} availableTasks={openTasks.map((t) => ({ id: t.id, title: t.title, projectName }))} />
          <div className="flex justify-end">
            <Link
              to="/analytics"
              search={{ tab: 'work' }}
              className="text-xs font-medium text-accent no-underline hover:underline"
            >
              Open full Work analytics
            </Link>
          </div>
        </div>
      ) : null}


    </div>
  )
}

export function ProjectView() {
  const { id = '' } = useParams({ strict: false }) as { id?: string }
  if (id !== 'unmapped') return <MappedProject key={id} id={id} />
  return (
    <div className="space-y-4">
      <PageHeader title="Unmapped">{settingsLink}</PageHeader>
      <p className="max-w-[65ch] text-sm text-ink-soft">
        Work whose source project or bot has no Qamra project yet.
      </p>
      {allWork('unmapped')}
    </div>
  )
}
