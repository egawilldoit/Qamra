import { type FormEvent, useId, useState } from 'react'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ProjectDto, ProjectLinkDto } from '../../shared/api'
import { Button, Field, Select, TextInput } from '../components/button'
import { useAnnounce } from '../components/live-region'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { ErrorState } from '../components/states'
import {
  useAssignLink,
  useCreateProject,
  useProjectLinks,
  useProjects,
  useUpdateProject,
} from '../lib/queries'

const TYPE_LABEL: Record<ProjectLinkDto['type'], string> = {
  ega_project: 'Project',
  t3_project: 'Project',
  hermes_bot: 'Bot',
  hermes_job: 'Job',
}

function CreateProject() {
  const id = useId()
  const [name, setName] = useState('')
  const create = useCreateProject()
  const announce = useAnnounce()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    create.mutate(
      { name: name.trim() },
      {
        onSuccess: () => {
          setName('')
          announce('Project created')
        },
      },
    )
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Field label="New project" htmlFor={id} className="min-w-0 flex-1 basis-52">
        <TextInput
          id={id}
          value={name}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Button type="submit" pending={create.isPending} disabled={!name.trim()}>
        Create
      </Button>
      {create.isError ? <ErrorState error={create.error} /> : null}
    </form>
  )
}

function ProjectEditor({ project }: { project: ProjectDto }) {
  const id = useId()
  // Null until the owner types, so a refresh never replaces unsaved text.
  const [draft, setDraft] = useState<string | null>(null)
  const name = draft ?? project.name
  const update = useUpdateProject()
  const changed = name.trim() !== '' && name.trim() !== project.name
  return (
    <li className="py-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!changed) return
          update.mutate(
            { id: project.id, name: name.trim(), revision: project.revision },
            { onSuccess: () => setDraft(null) },
          )
        }}
      >
        <label htmlFor={id} className="sr-only">
          Project name
        </label>
        <TextInput
          id={id}
          value={name}
          maxLength={80}
          autoComplete="off"
          className="min-w-0 flex-1 basis-52"
          onChange={(event) => setDraft(event.target.value)}
        />
        {changed ? (
          <Button type="submit" size="sm" pending={update.isPending}>
            Rename
          </Button>
        ) : null}
        <Button
          variant="quiet"
          size="sm"
          disabled={update.isPending}
          onClick={() =>
            update.mutate({ id: project.id, archived: !project.archived, revision: project.revision })
          }
        >
          {project.archived ? 'Restore' : 'Archive'}
        </Button>
      </form>
      {update.isError ? <ErrorState error={update.error} /> : null}
    </li>
  )
}

function LinkRow({ link, projects }: { link: ProjectLinkDto; projects: ProjectDto[] }) {
  const id = useId()
  const assign = useAssignLink()
  const announce = useAnnounce()
  // Held until the next change so one choice can always be reversed.
  const [previous, setPrevious] = useState<string | null | undefined>(undefined)
  const suggestion = projects.find((project) => project.id === link.suggestedProjectId)
  const choose = (projectId: string | null, isUndo = false) => {
    const before = link.projectId
    assign.mutate(
      { id: link.id, projectId, revision: link.revision },
      {
        onSuccess: () => {
          setPrevious(isUndo ? undefined : before)
          announce(isUndo ? 'Assignment undone' : 'Assignment saved')
        },
      },
    )
  }
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <label htmlFor={id} className="min-w-0 flex-1 basis-48 break-words">
        <span className="font-medium">{link.label}</span>
        <span className="block text-xs text-ink-soft">{TYPE_LABEL[link.type]}</span>
      </label>
      <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2">
        <Select
          id={id}
          value={link.projectId ?? ''}
          disabled={assign.isPending}
          onChange={(event) => choose(event.target.value || null)}
        >
          <option value="">{link.type === 'hermes_job' ? 'Same as its bot' : 'Unmapped'}</option>
          {projects
            .filter((project) => !project.archived || project.id === link.projectId)
            .map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
        </Select>
        {suggestion && !link.projectId ? (
          <Button variant="quiet" size="sm" disabled={assign.isPending} onClick={() => choose(suggestion.id)}>
            Use {suggestion.name}
          </Button>
        ) : null}
        {previous !== undefined ? (
          <Button variant="quiet" size="sm" disabled={assign.isPending} onClick={() => choose(previous, true)}>
            Undo
          </Button>
        ) : null}
      </div>
      {assign.isError ? <ErrorState error={assign.error} /> : null}
    </li>
  )
}

export function ProjectSettingsView() {
  const projectsQuery = useProjects()
  const linksQuery = useProjectLinks()
  const projects = projectsQuery.data?.data ?? []
  return (
    <>
      <PageHeader title="Project settings" />
      <div className="space-y-8">
        <CreateProject />
        <Section title="Projects">
          <Loaded query={projectsQuery} rows={3}>
            {({ data }) =>
              data.length > 0 ? (
                <ul className="divide-y divide-line">
                  {data.map((project) => (
                    <ProjectEditor key={project.id} project={project} />
                  ))}
                </ul>
              ) : (
                <p className="text-ink-soft">No projects yet.</p>
              )
            }
          </Loaded>
        </Section>
        <Section title="Assign sources">
          <p className="max-w-[65ch] pb-2 text-sm text-ink-soft">
            Assign a Hermes bot only if it works for one project. A job can have its own project. History
            keeps the project it was recorded under.
          </p>
          <Loaded query={linksQuery} rows={4}>
            {({ data }) =>
              data.length > 0 ? (
                <div className="space-y-6">
                  {[...Map.groupBy(data, (link) => link.connectionId)].map(([source, links]) => (
                    <section key={source} aria-label={SOURCE_LABEL[source]}>
                      <h3 className="text-sm font-semibold text-ink-soft">{SOURCE_LABEL[source]}</h3>
                      <ul className="divide-y divide-line">
                        {links.map((link) => (
                          <LinkRow key={link.id} link={link} projects={projects} />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <p className="text-ink-soft">Nothing to assign yet. Projects and bots appear after the first sync.</p>
              )
            }
          </Loaded>
        </Section>
      </div>
    </>
  )
}
