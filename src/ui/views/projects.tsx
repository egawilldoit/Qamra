import { Link, useParams } from '@tanstack/react-router'
import { NativeProjectPanel, NativeProjectsSection } from '../components/native'
import { localDate } from '../../domain/time'
import type { ProjectDto } from '../../shared/api'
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

function ProjectRow({
  id,
  name,
  units,
  attention,
  running,
  exact,
}: Pick<ProjectDto, 'id' | 'name' | 'units' | 'attention' | 'running'> & { exact: boolean }) {
  const work = formatUnits(units)
  return (
    <li>
      <Link
        to="/projects/$id"
        params={{ id }}
        className="flex min-h-14 min-w-0 flex-col justify-center gap-1 px-3 py-2.5 text-ink no-underline transition-colors duration-[160ms] ease-out hover:bg-surface min-[760px]:px-4"
      >
        <span className="break-words font-medium">{name}</span>
        <span className="flex flex-wrap gap-x-3 text-sm text-ink-soft">
          {exact ? null : <span>At least</span>}
          {attention > 0 ? <span className="font-medium text-ink">{attention} need you</span> : null}
          {running > 0 ? <span>{running} running</span> : null}
          <span>{work || (exact ? 'No work observed' : '0 observed')}</span>
        </span>
      </Link>
    </li>
  )
}

export function ProjectsView() {
  const query = useProjects()
  return (
    <>
      <PageHeader title="Projects">{settingsLink}</PageHeader>
      <div className="mb-8">
        <NativeProjectsSection />
      </div>
      <Loaded query={query}>
        {({ data, unmapped, coverage, exact }) => {
          const active = data.filter((project) => !project.archived)
          const weight = (row: ProjectDto) => [row.attention, row.running, Object.values(row.units).reduce((a, b) => a + b, 0)]
          const busy = active
            .filter((row) => weight(row).some((value) => value > 0))
            .sort((a, b) => {
              const other = weight(b)
              return weight(a).map((value, index) => (other[index] ?? 0) - value).find((difference) => difference !== 0) ?? 0
            })
          const idle = active.filter((row) => !busy.includes(row))
          const hasUnmapped = Object.keys(unmapped.units).length > 0
          return (
            <>
              <CoverageNote coverage={coverage} />
              {data.length > 0 && active.length === 0 ? (
                <p className="py-4 text-ink-soft">Every project is archived. Restore one in Manage projects.</p>
              ) : null}
              {data.length === 0 ? (
                <p className="max-w-[65ch] py-4 text-ink-soft">
                  No projects yet. They appear when EGA House or T3 Code is connected and titles are on.
                </p>
              ) : null}
              <ul className="divide-y divide-line">
                {busy.map((project) => (
                  <ProjectRow key={project.id} {...project} exact={exact} />
                ))}
                {hasUnmapped ? <ProjectRow id="unmapped" name="Unmapped" {...unmapped} exact={exact} /> : null}
              </ul>
              {idle.length > 0 ? (
                <details className="mt-4">
                  <summary className="flex min-h-11 items-center text-sm font-medium">
                    {plural(idle.length, 'project', 'projects')} without current work
                  </summary>
                  <ul className="divide-y divide-line">
                    {idle.map((project) => (
                      <ProjectRow key={project.id} {...project} exact={exact} />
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
