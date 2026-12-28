import { Plus, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type FormEvent, useId, useState } from 'react'
import type { CreateDto } from '../../shared/api'
import { useConnections, useCreate, useProjectLinks } from '../lib/queries'
import { useRequestId } from './actions'
import { Button, Chip, Field, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import { useEgaSync } from './native'
import { ErrorState } from './states'

const KINDS = {
  task: { source: 'ega', link: 'ega_project', operation: 'ega_create_task', name: 'Task', where: 'EGA House', submit: 'Create task' },
  thread: { source: 't3', link: 't3_project', operation: 't3_thread_launch', name: 'Agent thread', where: 'T3 Code', submit: 'Start thread' },
} as const
type Kind = CreateDto['kind']

function CreateForm({ kinds, onDone }: { kinds: Kind[]; onDone: () => void }) {
  const [kind, setKind] = useState<Kind>(kinds[0] ?? 'task')
  const [linkId, setLinkId] = useState('')
  const [text, setText] = useState('')
  const [dueDate, setDueDate] = useState('')
  const id = useId()
  const create = useCreate()
  const announce = useAnnounce()
  const request = useRequestId()
  const { link, where, submit } = KINDS[kind]
  const projects = (useProjectLinks().data?.data ?? []).filter((row) => row.type === link)
  const ready = linkId !== '' && text.trim() !== ''

  const send = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    create.mutate(
      {
        kind,
        linkId,
        text: text.trim(),
        ...(kind === 'task' && dueDate ? { dueDate } : {}),
        requestId: request.get(),
      },
      {
        onSuccess: () => {
          announce(kind === 'task' ? 'Task created' : 'Thread started')
          onDone()
        },
      },
    )
  }
  return (
    <form onSubmit={send} onChange={request.reset} className="space-y-4">
      {kinds.length > 1 ? (
        <div role="group" aria-label="What to create" className="flex flex-wrap gap-2">
          {kinds.map((option) => (
            <Chip
              key={option}
              pressed={kind === option}
              disabled={create.isPending}
              onClick={() => {
                setKind(option)
                setLinkId('')
                request.reset()
                create.reset()
              }}
            >
              {KINDS[option].name}
            </Chip>
          ))}
        </div>
      ) : null}
      <Field
        label={`Project in ${where}`}
        htmlFor={`${id}-project`}
        {...(projects.length === 0 ? { hint: 'No projects have been read yet. They arrive with the next sync.' } : {})}
      >
        <Select
          id={`${id}-project`}
          required
          value={linkId}
          disabled={create.isPending}
          onChange={(event) => setLinkId(event.target.value)}
        >
          <option value="">Choose a project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.label}
            </option>
          ))}
        </Select>
      </Field>
      {kind === 'task' ? (
        <>
          <Field label="Title" htmlFor={`${id}-title`}>
            <TextInput
              id={`${id}-title`}
              required
              maxLength={200}
              value={text}
              disabled={create.isPending}
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label="Due date, optional" htmlFor={`${id}-due`}>
            <TextInput
              id={`${id}-due`}
              type="date"
              value={dueDate}
              disabled={create.isPending}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </Field>
        </>
      ) : (
        <Field
          label="What should the agent do?"
          htmlFor={`${id}-message`}
          hint="It starts at once in the project folder, with your T3 Code defaults."
        >
          <TextArea
            id={`${id}-message`}
            required
            rows={6}
            maxLength={20_000}
            value={text}
            disabled={create.isPending}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
      )}
      <Button type="submit" pending={create.isPending} disabled={!ready}>
        {submit}
      </Button>
      {create.isError ? <ErrorState error={create.error} /> : null}
    </form>
  )
}

/** Shown only for sources that currently allow it. */
export function CreateButton() {
  const [open, setOpen] = useState(false)
  const connections = useConnections().data?.data ?? []
  // With EGA House sync off, tasks are created in Qamra, not in EGA House.
  const egaSync = useEgaSync().data?.egaSyncEnabled ?? true
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => {
    const { source, operation } = KINDS[kind]
    const connection = connections.find((row) => row.id === source)
    return (
      (kind !== 'task' || egaSync) &&
      connection?.state === 'connected' &&
      connection.capabilities.some((entry) => entry.name === operation && entry.status === 'ok')
    )
  })
  if (kinds.length === 0) return null
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="quiet" size="sm" className="border-transparent">
          <Plus aria-hidden="true" className="size-4" />
          New
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60 transition-opacity duration-[160ms] ease-out data-[state=closed]:opacity-0 data-[state=open]:opacity-100" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh_-_2rem)] w-[calc(100vw_-_2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-line bg-surface p-5 text-ink shadow-overlay"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="text-lg font-semibold">New</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X aria-hidden="true" className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          <CreateForm kinds={kinds} onDone={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
