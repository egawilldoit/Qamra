import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { parseMadToMinor } from '../../domain/money'
import { localDate } from '../../domain/time'
import { api } from '../lib/api'
import { useCreate, useProjectLinks, useSettings } from '../lib/queries'
import { SPACE_CREATE_LABEL, type Space } from '../lib/spaces'
import { useMoneySummary } from '../lib/money-summary'
import { useRequestId } from './actions'
import { Button, Chip, Field, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import { useNativeProjects } from './native'
import { ErrorState } from './states'
import { useWorkTaskMutation } from './work-tasks'

const EXPENSE_CATEGORIES = [
  ['groceries', 'Groceries'],
  ['food', 'Food'],
  ['transport', 'Transport'],
  ['bills', 'Bills'],
  ['health', 'Health'],
  ['subscriptions', 'Subscriptions'],
  ['shopping', 'Shopping'],
  ['fun', 'Fun'],
  ['family', 'Family'],
  ['work', 'Work'],
  ['other', 'Other'],
] as const

function NewTaskForm({
  defaultProjectId,
  defaultPlannedForToday,
  onDone,
}: {
  defaultProjectId?: string
  defaultPlannedForToday: boolean
  onDone: () => void
}) {
  const settings = useSettings().data
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), zone)
  const projects = useNativeProjects().data?.data ?? []
  const inbox = projects.find((p) => p.isInbox)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState(defaultProjectId ?? inbox?.id ?? '')
  const [forToday, setForToday] = useState(defaultPlannedForToday)
  const [plannedDate, setPlannedDate] = useState(defaultPlannedForToday ? today : '')
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')
  const [err, setErr] = useState<string | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const announce = useAnnounce()
  const ids = {
    title: useId(),
    project: useId(),
    planned: useId(),
    due: useId(),
    priority: useId(),
  }

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  const create = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks', { method: 'POST', body }),
  )

  const effectiveProject = projectId || defaultProjectId || inbox?.id || ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) {
      setErr('Give the task a title.')
      titleRef.current?.focus()
      return
    }
    setErr(null)
    const effectivePlanned = forToday ? today : plannedDate || null
    create.mutate(
      {
        title: title.trim(),
        ...(effectiveProject ? { projectId: effectiveProject } : {}),
        plannedForDate: effectivePlanned,
        dueDate: dueDate || null,
        priority,
      },
      {
        onSuccess: () => {
          announce('Task created')
          onDone()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not create task.'),
      },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Task title" htmlFor={ids.title}>
        <TextInput
          ref={titleRef}
          id={ids.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs to get done?"
          autoComplete="off"
        />
      </Field>

      <div className="grid grid-cols-1 gap-3 min-[460px]:grid-cols-2">
        <Field label="Project" htmlFor={ids.project}>
          <Select id={ids.project} value={effectiveProject} onChange={(e) => setProjectId(e.target.value)}>
            {projects.length === 0 ? <option value="">Inbox</option> : null}
            {projects
              .filter((p) => !p.archived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.isInbox ? 'Inbox' : p.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Priority" htmlFor={ids.priority}>
          <Select id={ids.priority} value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Select>
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip
          pressed={forToday}
          onClick={() => {
            const next = !forToday
            setForToday(next)
            setPlannedDate(next ? today : '')
          }}
        >
          Plan for today
        </Chip>
        <span className="text-xs text-ink-soft">Optional schedule below</span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Planned day" htmlFor={ids.planned}>
          <TextInput
            id={ids.planned}
            type="date"
            value={forToday ? today : plannedDate}
            onChange={(e) => {
              setPlannedDate(e.target.value)
              setForToday(e.target.value === today)
            }}
          />
        </Field>
        <Field label="Due date" htmlFor={ids.due}>
          <TextInput id={ids.due} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>

      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-xs text-ink-soft">Press Enter to save</span>
        <div className="flex gap-2">
          <Button type="button" variant="quiet" onClick={onDone}>Cancel</Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create task'}
          </Button>
        </div>
      </div>
    </form>
  )
}

function NewExpenseForm({ onDone }: { onDone: () => void }) {
  const summary = useMoneySummary()
  const client = useQueryClient()
  const announce = useAnnounce()
  const period = summary.data?.hasPeriod ? summary.data.period : null
  const defaultDate = summary.data?.hasPeriod ? summary.data.selectedDate : localDate(Date.now(), 'Africa/Casablanca')

  const [kind, setKind] = useState<'expense' | 'income' | 'savings_transfer'>('expense')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('groceries')
  const [needVsWant, setNeedVsWant] = useState<'' | 'need' | 'want'>('')
  const [date, setDate] = useState(defaultDate)
  const [itemLabel, setItemLabel] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [idemKey] = useState(() => 'ui:' + crypto.randomUUID())
  const amountRef = useRef<HTMLInputElement>(null)
  const ids = { amount: useId(), cat: useId(), date: useId(), label: useId(), note: useId(), nw: useId() }

  useEffect(() => {
    amountRef.current?.focus()
  }, [])

  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/native/money/movements', { method: 'POST', body }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['native', 'money'] })
      void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
      void client.invalidateQueries({ queryKey: ['settings'] })
    },
  })

  if (summary.isLoading) {
    return <p className="text-sm text-ink-soft">Loading Money period…</p>
  }
  if (!period) {
    return (
      <div className="space-y-3 text-sm text-ink-soft">
        <p>Start a Money period first to record spending or income.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="quiet" onClick={onDone}>Close</Button>
          <Link to="/money" onClick={onDone} className="inline-flex min-h-10 items-center rounded-control bg-accent px-3.5 text-sm font-medium text-accent-ink no-underline">
            Open Money
          </Link>
        </div>
      </div>
    )
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const minor = parseMadToMinor(amount)
    if (minor === null || minor <= 0) {
      setErr('Enter a positive MAD amount, e.g. 45 or 45.50.')
      amountRef.current?.focus()
      return
    }
    setErr(null)
    add.mutate(
      {
        periodId: period.id,
        kind,
        amountMinor: minor,
        bookingDate: date,
        category: kind === 'expense' ? category : null,
        ...(kind === 'expense' && needVsWant ? { needVsWant } : {}),
        itemLabel: itemLabel.trim() || null,
        note: note.trim() || null,
        idempotencyKey: idemKey,
      },
      {
        onSuccess: () => {
          announce('Entry saved')
          onDone()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not save entry.'),
      },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div role="group" aria-label="Entry type" className="flex flex-wrap gap-1.5">
        {(
          [
            ['expense', 'Expense'],
            ['income', 'Income'],
            ['savings_transfer', 'Savings'],
          ] as const
        ).map(([k, label]) => (
          <Chip key={k} pressed={kind === k} onClick={() => setKind(k)}>
            {label}
          </Chip>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (MAD)" htmlFor={ids.amount}>
          <TextInput
            ref={amountRef}
            id={ids.amount}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </Field>
        <Field label="Date" htmlFor={ids.date}>
          <TextInput id={ids.date} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>

      {kind === 'expense' ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category" htmlFor={ids.cat}>
            <Select id={ids.cat} value={category} onChange={(e) => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="Need or want" htmlFor={ids.nw}>
            <Select id={ids.nw} value={needVsWant} onChange={(e) => setNeedVsWant(e.target.value as '' | 'need' | 'want')}>
              <option value="">Not set</option>
              <option value="need">Need</option>
              <option value="want">Want</option>
            </Select>
          </Field>
        </div>
      ) : null}

      <Field label="Item or merchant" htmlFor={ids.label}>
        <TextInput id={ids.label} value={itemLabel} onChange={(e) => setItemLabel(e.target.value)} placeholder="Optional label…" />
      </Field>

      <Field label="Note" htmlFor={ids.note}>
        <TextInput id={ids.note} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note…" />
      </Field>

      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="quiet" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={add.isPending}>
          {add.isPending ? 'Saving…' : 'Save entry'}
        </Button>
      </div>
    </form>
  )
}

function NewAgentThreadForm({ onDone }: { onDone: () => void }) {
  const [linkId, setLinkId] = useState('')
  const [text, setText] = useState('')
  const id = useId()
  const create = useCreate()
  const announce = useAnnounce()
  const request = useRequestId()
  const projects = (useProjectLinks().data?.data ?? []).filter((row) => row.type === 't3_project')
  const effectiveLink = linkId || projects[0]?.id || ''
  const ready = effectiveLink !== '' && text.trim() !== ''

  const send = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    create.mutate(
      { kind: 'thread', linkId: effectiveLink, text: text.trim(), requestId: request.get() },
      {
        onSuccess: () => {
          announce('Thread started')
          onDone()
        },
      },
    )
  }

  if (projects.length === 0) {
    return (
      <div className="space-y-3 text-sm text-ink-soft">
        <p>No T3 Code project is connected yet. Connect T3 Code in Connections to launch agent threads, or open a Hermes bot from the Agents sidebar to chat directly.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="quiet" onClick={onDone}>Close</Button>
          <Link to="/settings/connections" onClick={onDone} className="inline-flex min-h-10 items-center rounded-control bg-accent px-3.5 text-sm font-medium text-accent-ink no-underline">
            Connections
          </Link>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={send} onChange={request.reset} className="space-y-4">
      <Field label="Project" htmlFor={id + '-project'}>
        <Select
          id={id + '-project'}
          value={effectiveLink}
          onChange={(e) => setLinkId(e.target.value)}
          disabled={create.isPending}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.label || p.id}</option>
          ))}
        </Select>
      </Field>
      <Field label="First message" htmlFor={id + '-text'}>
        <TextArea
          id={id + '-text'}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What should the agent work on?"
          disabled={create.isPending}
          autoFocus
        />
      </Field>
      {create.isError ? <ErrorState error={create.error} /> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="quiet" onClick={onDone} disabled={create.isPending}>Cancel</Button>
        <Button type="submit" disabled={!ready || create.isPending}>
          {create.isPending ? 'Starting…' : 'Start thread'}
        </Button>
      </div>
    </form>
  )
}

export function QuickCreateDialog({
  open,
  onOpenChange,
  space,
  defaultProjectId,
  defaultPlannedForToday,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  space: Space
  defaultProjectId?: string
  defaultPlannedForToday: boolean
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content className="dialog-in fixed inset-x-3 top-[10vh] z-50 mx-auto max-h-[82dvh] max-w-[460px] overflow-y-auto rounded-panel border border-line bg-surface p-5 text-ink shadow-overlay focus:outline-none">
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="text-base font-semibold text-ink">
              {SPACE_CREATE_LABEL[space]}
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X aria-hidden="true" className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          {space === 'work' ? (
            <NewTaskForm
              defaultProjectId={defaultProjectId}
              defaultPlannedForToday={defaultPlannedForToday}
              onDone={() => onOpenChange(false)}
            />
          ) : space === 'money' ? (
            <NewExpenseForm onDone={() => onOpenChange(false)} />
          ) : (
            <NewAgentThreadForm onDone={() => onOpenChange(false)} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
