import { useId, useState, type FormEvent } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import {
  NativeProjectPanel,
  PROJECT_STATUS_LABEL,
  formatTracked,
  useNativeProjects,
  type NativeProject,
} from '../components/native'
import { localDate } from '../../domain/time'
import type { ProjectDto } from '../../shared/api'
import { api } from '../lib/api'
import { Button, TextInput } from '../components/button'
import { ItemList } from '../components/item-row'
import { OutcomeRow } from '../components/history'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { CoverageNote, EmptyState, resolveEmpty } from '../components/states'
import { formatUnits, plural } from '../lib/format'
import { useConnections, useProject, useProjects, useSettings } from '../lib/queries'
import { ALL_KINDS, ALL_STATES, ItemsList } from './items'

const settingsLink = (
  <Link to="/settings/projects" className="inline-flex min-h-11 items-center text-sm font-medium">
    Manage projects
  </Link>
)

type UnifiedProject = {
  id: string
  name: string
  native: NativeProject | null
  cached: ProjectDto | null
}

function UnifiedProjectRow({ item, exact }: { item: UnifiedProject; exact: boolean }) {
  const { id, name, native, cached } = item
  const work = cached ? formatUnits(cached.units) : ''
  const attention = cached?.attention ?? 0
  const running = cached?.running ?? 0
  return (
    <li>
      <Link
        to="/projects/$id"
        params={{ id }}
        className="flex min-h-14 min-w-0 flex-col justify-center gap-1 px-3 py-2.5 text-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-surface min-[760px]:px-4"
      >
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="break-words font-medium">{name}</span>
          {native && native.status !== 'active' ? (
            <span className="text-xs text-ink-soft">{PROJECT_STATUS_LABEL[native.status]}</span>
          ) : null}
          {native?.area ? <span className="text-xs text-ink-soft">· {native.area.name}</span> : null}
        </div>
        <span className="flex flex-wrap gap-x-3 text-sm text-ink-soft tabular-nums">
          {native && (native.tasks.open > 0 || native.tasks.done > 0) ? (
            <span>
              {native.tasks.open} open{native.tasks.done > 0 ? ', ' + native.tasks.done + ' done' : ''}
            </span>
          ) : null}
          {native && native.trackedSeconds > 0 ? <span>{formatTracked(native.trackedSeconds)}</span> : null}
          {attention > 0 ? <span className="font-medium text-ink">{attention} need you</span> : null}
          {running > 0 ? <span>{running} running</span> : null}
          {work ? <span>{exact ? work : 'At least ' + work}</span> : null}
          {native && native.links.length > 0 && !work ? <span>{native.links.length} linked</span> : null}
        </span>
      </Link>
    </li>
  )
}

function NewProjectForm({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const inputId = useId()
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: (value: string) => api('/api/native/projects', { method: 'POST', body: { name: value } }),
    onSettled: () => {
      // ['native'] includes ['native', 'analytics'] through prefix matching.
      void client.invalidateQueries({ queryKey: ['native'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['settings'] })
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    create.mutate(trimmed, {
      onSuccess: () => {
        setName('')
        onClose()
      },
    })
  }
  return (
    <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-2 rounded-panel border border-line bg-surface p-3">
      <div className="min-w-0 flex-1 basis-48">
        <label htmlFor={inputId} className="mb-1 block text-sm font-medium">New project name</label>
        <TextInput
          id={inputId}
          value={name}
          maxLength={80}
          disabled={create.isPending}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoFocus
        />
      </div>
      <Button type="submit" pending={create.isPending} disabled={!name.trim()}>Create</Button>
      <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
      {create.isError ? (
        <p role="alert" className="w-full text-sm text-warn">The project was not added. Try again.</p>
      ) : null}
    </form>
  )
}

export function ProjectsView() {
  const [adding, setAdding] = useState(false)
  const query = useProjects()
  const nativeQuery = useNativeProjects()
  // Native projects must render even while the cached-project request is pending or failed.
  const projectsForRender =
    query.data === undefined && nativeQuery.data !== undefined
      ? {
          ...query,
          data: {
            revision: 0,
            data: [],
            exact: false,
            unmapped: { units: {}, attention: 0, running: 0 },
            coverage: [],
          },
          isError: false,
          isPending: false,
          status: 'success',
        } as unknown as typeof query
      : query

  return (
    <>
      <PageHeader title="Projects">
        <div className="flex items-center gap-2">
          <Button variant="quiet" size="sm" onClick={() => setAdding((v) => !v)}>
            <Plus aria-hidden="true" className="size-4" />
            New project
          </Button>
          {settingsLink}
        </div>
      </PageHeader>
      {adding ? <NewProjectForm onClose={() => setAdding(false)} /> : null}
      {nativeQuery.isError ? (
        <p role="alert" className="mb-3 text-sm text-warn">
          Native project counts could not be loaded.{' '}
          <Button variant="quiet" size="sm" onClick={() => void nativeQuery.refetch()}>Try again</Button>
        </p>
      ) : null}
      {query.isError && query.data === undefined && nativeQuery.data !== undefined ? (
        <p role="alert" className="mb-3 text-sm text-warn">
          Cached project activity could not be loaded; showing Qamra projects only.{' '}
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </p>
      ) : null}
      <Loaded query={projectsForRender}>
        {({ data, unmapped, coverage, exact }) => {
          const nativeMap = new Map((nativeQuery.data?.data ?? []).map((p) => [p.id, p]))
          const cachedMap = new Map(data.map((p) => [p.id, p]))
          const allIds = [...new Set([...nativeMap.keys(), ...cachedMap.keys()])]
          const unified: UnifiedProject[] = allIds.map((id) => {
            const native = nativeMap.get(id) ?? null
            const cached = cachedMap.get(id) ?? null
            return { id, name: native?.name ?? cached?.name ?? id, native, cached }
          })

          const isInactiveStatus = (u: UnifiedProject) =>
            u.cached?.archived === true ||
            u.native?.status === 'archived' ||
            u.native?.status === 'done' ||
            u.native?.status === 'paused'

          const hasActivity = (u: UnifiedProject) => {
            if (u.native?.isInbox) return true
            if (u.native && (u.native.tasks.open > 0 || u.native.trackedSeconds > 0)) return true
            if (u.cached && (u.cached.attention > 0 || u.cached.running > 0 || Object.keys(u.cached.units).length > 0)) return true
            return false
          }

          const score = (u: UnifiedProject) => [
            u.native?.isInbox ? 1 : 0,
            u.cached?.attention ?? 0,
            u.cached?.running ?? 0,
            u.native?.tasks.open ?? 0,
            u.native?.trackedSeconds ?? 0,
            u.cached ? Object.values(u.cached.units).reduce((a, b) => a + b, 0) : 0,
          ]

          const activeAll = unified.filter((u) => !isInactiveStatus(u))
          const inactive = unified.filter(isInactiveStatus)
          const busy = activeAll.filter(hasActivity).sort((a, b) => {
            const sa = score(a)
            const sb = score(b)
            for (let i = 0; i < sa.length; i++) {
              if (sa[i] !== sb[i]) return (sb[i] ?? 0) - (sa[i] ?? 0)
            }
            return a.name.localeCompare(b.name)
          })
          const idle = activeAll.filter((u) => !hasActivity(u)).sort((a, b) => a.name.localeCompare(b.name))
          const hasUnmapped = Object.keys(unmapped.units).length > 0

          return (
            <>
              <CoverageNote coverage={coverage} />
              {unified.length === 0 ? (
                <p className="max-w-[65ch] py-4 text-ink-soft">
                  No projects yet. Create one with New project or connect a source.
                </p>
              ) : null}
              <ul className="divide-y divide-line">
                {busy.map((item) => (
                  <UnifiedProjectRow key={item.id} item={item} exact={exact} />
                ))}
                {hasUnmapped ? (
                  <UnifiedProjectRow
                    item={{
                      id: 'unmapped',
                      name: 'Unmapped',
                      native: null,
                      cached: { id: 'unmapped', name: 'Unmapped', archived: false, sortOrder: 0, revision: 1, ...unmapped },
                    }}
                    exact={exact}
                  />
                ) : null}
              </ul>
              {idle.length > 0 ? (
                <details className="mt-4">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-ink-soft">
                    {plural(idle.length, 'idle project', 'idle projects')} (no open tasks or active work)
                  </summary>
                  <ul className="divide-y divide-line">
                    {idle.map((item) => (
                      <UnifiedProjectRow key={item.id} item={item} exact={exact} />
                    ))}
                  </ul>
                </details>
              ) : null}
              {inactive.length > 0 ? (
                <details className="mt-2">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-ink-soft">
                    {plural(inactive.length, 'done, paused or archived project', 'done, paused or archived projects')}
                  </summary>
                  <ul className="divide-y divide-line">
                    {inactive.map((item) => (
                      <UnifiedProjectRow key={item.id} item={item} exact={exact} />
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          )
        }}
      </Loaded>
    </>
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
    clearTitle="No work observed."
  />
)

function MappedProject({ id }: { id: string }) {
  const query = useProject(id)
  const connections = useConnections().data?.data
  const settings = useSettings().data
  const zone = settings?.ownerZone ?? 'UTC'
  const planningZone = settings?.planningZone ?? 'UTC'
  return (
    <Loaded query={query}>
      {({ project, exact, attention, running, today, outcomes, coverage }) => (
        <>
          <PageHeader title={project.name}>{settingsLink}</PageHeader>
          <div className="mb-8">
            <NativeProjectPanel id={id} today={localDate(Date.now(), planningZone)} />
          </div>
          <div className="space-y-8">
            <CoverageNote coverage={coverage} />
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
            {today.length > 0 ? (
              <Section title="Today" count={today.length}>
                <ItemList items={today.map((row) => row.item)} label="Today" showProject={false} flat />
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
            <Section title="All work">{allWork(id)}</Section>
          </div>
        </>
      )}
    </Loaded>
  )
}

export function ProjectView() {
  const { id = '' } = useParams({ strict: false }) as { id?: string }
  if (id !== 'unmapped') return <MappedProject key={id} id={id} />
  return (
    <>
      <PageHeader title="Unmapped">{settingsLink}</PageHeader>
      <p className="max-w-[65ch] pb-3 text-sm text-ink-soft">
        Work whose source project or bot has no Qamra project yet.
      </p>
      {allWork('unmapped')}
    </>
  )
}
