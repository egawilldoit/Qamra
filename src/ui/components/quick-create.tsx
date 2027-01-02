import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Flag, Inbox, Signal, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Stack } from '@astryxdesign/core/Stack'
import { useToast } from '@astryxdesign/core/Toast'
import { type FormEvent, lazy, type ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react'
import { MONEY_CATEGORIES, moneyCategoryLabel, parseMadToMinor } from '../../domain/money'
import { formatTimes, suggestWhen, timesProblem, type When } from '../../domain/task-times'
import { addDays, localDate } from '../../domain/time'
import { api } from '../lib/api'
import { formatShortDate, formatWeekdayDate } from '../lib/format'
import { useCreate, useProjectLinks, useSettings } from '../lib/queries'
import { SPACE_CREATE_LABEL, type Space } from '../lib/spaces'
import { useMoneySummary } from '../lib/money-summary'
import { useIdempotencyKey } from '../lib/idempotency'
import { useRequestId } from './actions'
import { Button, Chip, Field, IconButton, Select, TextArea, TextInput } from './button'
import { useAnnounce } from './live-region'
import { useNativeProjects } from './native'
import { ErrorState } from './states'
import { useWorkTaskMutation } from './work-tasks'

// The date picker is large, so it is fetched when a task is made and not with every page.
const TaskWhen = lazy(() => import('./task-when').then((m) => ({ default: m.TaskWhen })))

function PickerChip({
  icon,
  label,
  active,
  open,
  onClick,
  ariaLabel,
}: {
  icon: ReactNode
  label: string
  active?: boolean
  open: boolean
  onClick: () => void
  ariaLabel: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-expanded={open}
      className={
        'inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-chip border px-3 text-sm font-medium transition-colors pointer-coarse:min-h-11 max-[479px]:first:col-span-2 ' +
        (open
          ? 'border-accent bg-accent-soft text-ink'
          : active
            ? 'border-line-strong bg-surface text-ink hover:bg-bubble/60'
            : 'border-line text-ink-soft hover:border-line-strong hover:text-ink')
      }
    >
      <span aria-hidden="true" className="flex shrink-0 items-center [&>svg]:size-3.5">{icon}</span>
      <span className="grow truncate text-start">{label}</span>
      <ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
    </button>
  )
}

const PRIORITIES = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['urgent', 'Urgent'],
] as const

type Priority = (typeof PRIORITIES)[number][0]

function NewTaskForm({
  defaultProjectId,
  viewedDay,
  onDone,
}: {
  defaultProjectId?: string
  viewedDay?: string
  onDone: () => void
}) {
  const settingsQuery = useSettings()
  const settings = settingsQuery.data
  const zoneReady = Boolean(settings?.planningZone)
  const zone = settings?.planningZone ?? 'Africa/Casablanca'
  const today = localDate(Date.now(), zone)
  const projects = useNativeProjects().data?.data ?? []
  const inbox = projects.find((p) => p.isInbox)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState(defaultProjectId ?? inbox?.id ?? '')
  const [when, setWhen] = useState<When>(() => suggestWhen(Date.now(), zone, viewedDay))
  // Until the planning zone is known, the day and hour are a guess. Follow the real zone once settings load,
  // unless the user already chose.
  const whenTouched = useRef(false)
  const [unreadable, setUnreadable] = useState(false)
  const [tried, setTried] = useState(false)
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [panel, setPanel] = useState<null | 'project' | 'due' | 'priority'>(null)
  const [projectQuery, setProjectQuery] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const announce = useAnnounce()
  const toast = useToast()
  const ids = { title: useId(), titleError: useId(), projectSearch: useId(), due: useId() }

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  useEffect(() => {
    if (zoneReady && !whenTouched.current) setWhen(suggestWhen(Date.now(), zone, viewedDay))
  }, [zoneReady, zone, viewedDay])

  const taskKeys=useIdempotencyKey()
  const create = useWorkTaskMutation((body: Record<string, unknown>) =>
    api('/api/native/tasks', { method: 'POST', body:{...body,idempotencyKey:taskKeys.keyFor(body)} }).then(x=>{taskKeys.reset();return x}),
  )

  const requestedProject=projectId || defaultProjectId || inbox?.id || ''
  const effectiveProject=projects.some(p=>p.id===requestedProject&&!p.archived)?requestedProject:''
  const projectName = (p: { isInbox: boolean; name: string }) => (p.isInbox ? 'Inbox' : p.name)
  const selectedProject = projects.find((p) => p.id === effectiveProject)
  const selectable = projects.filter((p) => !p.archived)
  const q = projectQuery.trim().toLowerCase()
  const matches = q ? selectable.filter((p) => projectName(p).toLowerCase().includes(q)) : selectable

  const toggle = (next: 'project' | 'due' | 'priority') => {
    setPanel((current) => (current === next ? null : next))
    setProjectQuery('')
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!zoneReady) {
      setErr('Loading your planning time zone. Try again in a moment.')
      return
    }
    if (requestedProject&&!effectiveProject) {setErr('That project is no longer available. Choose an active project.');setPanel('project');return}
    setTried(true)
    setErr(null)
    if (!title.trim()) {
      titleRef.current?.focus()
      return
    }
    // Each field already says what is wrong with it.
    if (unreadable || !when.day || !when.start || !when.end || timesProblem(when.day, when.start, when.end)) return
    create.mutate(
      {
        title: title.trim(),
        ...(effectiveProject ? { projectId: effectiveProject } : {}),
        plannedForDate: when.day,
        startTime: when.start,
        endTime: when.end,
        dueDate: dueDate || null,
        priority,
      },
      {
        onSuccess: () => {
          // The list behind the popup may be Inbox or Someday, where a task with a day does not show up.
          const text = 'Task added: ' + (when.day === today ? 'today' : when.day === addDays(today, 1) ? 'tomorrow' : formatWeekdayDate(when.day)) + ', ' + formatTimes(when.start, when.end)
          announce(text)
          toast({ body: text, uniqueID: 'task-action' })
          onDone()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not create task.'),
      },
    )
  }

  const optionClass = (selected: boolean) =>
    'flex min-h-9 w-full items-center justify-between gap-2 rounded-control px-2.5 text-left text-sm transition-colors ' +
    (selected ? 'bg-accent-soft text-ink' : 'text-ink hover:bg-bubble/60')

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <label htmlFor={ids.title} className="sr-only">Task title</label>
      <input
        ref={titleRef}
        id={ids.title}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What needs to get done?"
        autoComplete="off"
        aria-required="true"
        aria-invalid={tried && !title.trim()}
        aria-describedby={tried && !title.trim() ? ids.titleError : undefined}
        className="w-full border-0 bg-transparent px-0 py-1 text-lg font-medium text-ink placeholder:font-normal placeholder:text-ink-soft focus:outline-none"
      />
      {tried && !title.trim() ? <p id={ids.titleError} role="alert" className="text-sm text-danger">Give the task a title.</p> : null}

      <Suspense fallback={<Stack gap={4} aria-hidden="true"><Skeleton width="100%" height="var(--spacing-16)" /><Skeleton width="100%" height="var(--spacing-16)" /></Stack>}>
        <TaskWhen when={when} today={today} showErrors={tried} onUnreadable={setUnreadable} onChange={(next) => { whenTouched.current = true; setWhen(next) }} />
      </Suspense>

      <div className="grid grid-cols-2 gap-1.5 min-[480px]:flex min-[480px]:flex-wrap">
        <PickerChip
          icon={<Inbox />}
          label={selectedProject ? projectName(selectedProject) : requestedProject?'Choose project':'Inbox'}
          active
          open={panel === 'project'}
          onClick={() => toggle('project')}
          ariaLabel={'Project: ' + (selectedProject ? projectName(selectedProject) : requestedProject?'Choose project':'Inbox')}
        />
        <PickerChip
          icon={<Flag />}
          label={dueDate ? 'Due ' + formatShortDate(dueDate, today) : 'Due date'}
          active={Boolean(dueDate)}
          open={panel === 'due'}
          onClick={() => toggle('due')}
          ariaLabel={dueDate ? 'Due ' + formatShortDate(dueDate, today) : 'Due date'}
        />
        <PickerChip
          icon={<Signal />}
          label={PRIORITIES.find(([v]) => v === priority)?.[1] ?? 'Medium'}
          active={priority !== 'medium'}
          open={panel === 'priority'}
          onClick={() => toggle('priority')}
          ariaLabel={'Priority: ' + priority}
        />
      </div>

      {panel === 'project' ? (
        <div className="space-y-1.5 rounded-panel border border-line bg-ground/40 p-2">
          <label htmlFor={ids.projectSearch} className="sr-only">Search projects</label>
          <TextInput
            id={ids.projectSearch}
            value={projectQuery}
            onChange={(e) => setProjectQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                const first = matches[0]
                if (first) {
                  setProjectId(first.id)
                  setPanel(null)
                  setProjectQuery('')
                  titleRef.current?.focus()
                }
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                setPanel(null)
              }
            }}
            placeholder={selectable.length > 0 ? 'Search ' + selectable.length + ' projects…' : 'Search projects…'}
            autoComplete="off"
            autoFocus
            className="w-full"
          />
          <ul role="listbox" aria-label="Projects" className="max-h-52 overflow-y-auto">
            {matches.length === 0 ? (
              <li className="px-2.5 py-2 text-sm text-ink-soft">No projects match.</li>
            ) : (
              matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={p.id === effectiveProject}
                    onClick={() => {
                      setProjectId(p.id)
                      setPanel(null)
                      setProjectQuery('')
                      titleRef.current?.focus()
                    }}
                    className={optionClass(p.id === effectiveProject)}
                  >
                    <span className="truncate">{projectName(p)}</span>
                    {p.id === effectiveProject ? <Check aria-hidden="true" className="size-3.5 shrink-0 text-accent" /> : null}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}

      {panel === 'due' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-panel border border-line bg-ground/40 p-2">
          <label htmlFor={ids.due} className="text-xs text-ink-soft">Due</label>
          <TextInput id={ids.due} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          {dueDate ? (
            <Button type="button" size="sm" variant="quiet" onClick={() => { setDueDate(''); setPanel(null) }}>
              Clear
            </Button>
          ) : null}
        </div>
      ) : null}

      {panel === 'priority' ? (
        <div role="listbox" aria-label="Priority" className="grid grid-cols-2 gap-1 rounded-panel border border-line bg-ground/40 p-2 min-[420px]:grid-cols-4">
          {PRIORITIES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="option"
              aria-selected={priority === value}
              onClick={() => {
                setPriority(value)
                setPanel(null)
              }}
              className={optionClass(priority === value) + ' justify-center'}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        <span className="text-xs text-ink-soft">Press Enter to save</span>
        <div className="flex gap-2">
          <Button type="button" variant="quiet" onClick={onDone}>Cancel</Button>
          <Button type="submit" disabled={create.isPending || !zoneReady}>
            {create.isPending ? 'Creating…' : 'Add task'}
          </Button>
        </div>
      </div>
    </form>
  )
}

function NewExpenseForm({ onDone }: { onDone: () => void }) {
  const summary = useMoneySummary()
  if (summary.isLoading) {
    return <p className="text-sm text-ink-soft">Loading Money period…</p>
  }
  if (!summary.data?.hasPeriod) {
    return (
      <div className="space-y-3 text-sm text-ink-soft">
        <p>Start a Money period first to record spending or income.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="quiet" onClick={onDone}>Close</Button>
          <Link to="/money" onClick={onDone} className="inline-flex min-h-10 items-center rounded-control bg-accent-fill px-3.5 text-sm font-medium text-accent-ink no-underline">
            Open Money
          </Link>
        </div>
      </div>
    )
  }
  return <ExpenseFields periodId={summary.data.period.id} defaultDate={summary.data.selectedDate} onDone={onDone} />
}

function ExpenseFields({ periodId, defaultDate, onDone }: { periodId: string; defaultDate: string; onDone: () => void }) {
  const client = useQueryClient()
  const announce = useAnnounce()

  const [kind, setKind] = useState<'expense' | 'income' | 'savings_transfer'>('expense')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('groceries')
  const [needVsWant, setNeedVsWant] = useState<'' | 'need' | 'want'>('')
  const [date, setDate] = useState(defaultDate)
  const [itemLabel, setItemLabel] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const idem = useIdempotencyKey()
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

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const minor = parseMadToMinor(amount)
    if (minor === null || minor <= 0) {
      setErr('Enter a positive MAD amount, e.g. 45 or 45.50.')
      amountRef.current?.focus()
      return
    }
    setErr(null)
    const payload = {
        periodId,
        kind,
        amountMinor: minor,
        bookingDate: date,
        category: kind === 'expense' ? category : null,
        ...(kind === 'expense' && needVsWant ? { needVsWant } : {}),
        itemLabel: itemLabel.trim() || null,
        note: note.trim() || null,
    }
    add.mutate(
      { ...payload, idempotencyKey: idem.keyFor(payload) },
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
              {MONEY_CATEGORIES.map((c) => (
                <option key={c} value={c}>{moneyCategoryLabel(c)}</option>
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
          <Link to="/settings/connections" onClick={onDone} className="inline-flex min-h-10 items-center rounded-control bg-accent-fill px-3.5 text-sm font-medium text-accent-ink no-underline">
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
  viewedDay,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  space: Space
  defaultProjectId?: string
  /** The day on screen, when the page shows one. */
  viewedDay?: string
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content onEscapeKeyDown={(event) => {
          // Escape closes an open calendar first. A second one closes the popup.
          const calendar = document.querySelector<HTMLElement>('[role="dialog"] :popover-open:has([role="grid"])')
          if (!calendar) return
          event.preventDefault()
          calendar.hidePopover()
        }} className="dialog-in fixed inset-x-3 top-[10vh] z-50 mx-auto max-h-[82dvh] max-w-[500px] overflow-y-auto rounded-panel border border-line bg-surface p-5 text-ink shadow-overlay focus:outline-none">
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
              viewedDay={viewedDay}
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
