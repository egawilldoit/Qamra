import { useNavigate } from '@tanstack/react-router'
import { Plus, Search as SearchIcon } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { KIND_LABEL } from '../../domain/labels'
import { useItems, useProjects } from '../lib/queries'
import { useNativeProjects } from './native'

type Hit = {
  key: string
  label: string
  what: string
  to?: string
  search?: Record<string, string>
  id?: string
  action?: () => void
}

const PAGES: Hit[] = [
  { key: '/', label: 'Today', what: 'Work', to: '/' },
  { key: '/inbox', label: 'Inbox', what: 'Work', to: '/inbox' },
  { key: '/upcoming', label: 'Upcoming', what: 'Work', to: '/upcoming' },
  { key: '/anytime', label: 'Anytime', what: 'Work', to: '/anytime' },
  { key: '/blocked', label: 'Blocked', what: 'Work', to: '/blocked' },
  { key: '/done', label: 'Done', what: 'Work', to: '/done' },
  { key: '/projects', label: 'Projects', what: 'Work', to: '/projects' },
  { key: '/analytics:work', label: 'Work analytics', what: 'Work', to: '/analytics', search: { tab: 'work' } },
  { key: '/money', label: 'Money overview', what: 'Money', to: '/money' },
  { key: '/money:movements', label: 'Spending', what: 'Money', to: '/money', search: { section: 'movements' } },
  { key: '/money:obligations', label: 'Bills', what: 'Money', to: '/money', search: { section: 'obligations' } },
  { key: '/money:budget', label: 'Budget', what: 'Money', to: '/money', search: { section: 'budget' } },
  { key: '/money:close', label: 'Close month', what: 'Money', to: '/money', search: { section: 'close' } },
  { key: '/analytics:money', label: 'Money analytics', what: 'Money', to: '/analytics', search: { tab: 'money' } },
  { key: '/agents', label: 'Agents', what: 'Agents', to: '/agents' },
  { key: '/needs-me', label: 'Needs me', what: 'Agents', to: '/needs-me' },
  { key: '/running', label: 'Working', what: 'Agents', to: '/running' },
  { key: '/pinned', label: 'Pinned', what: 'Agents', to: '/pinned' },
  { key: '/bots', label: 'Bots & jobs', what: 'Agents', to: '/bots' },
  { key: '/completed', label: 'Completed runs', what: 'Agents', to: '/completed' },
  { key: '/activity', label: 'Activity', what: 'System', to: '/activity' },
  { key: '/settings', label: 'Settings', what: 'System', to: '/settings' },
  { key: '/settings/connections', label: 'Connections', what: 'System', to: '/settings/connections' },
]

const MAX_HITS = 14

/** Titles are matched in this page, so what is typed never leaves the browser. */
function Finder({ onDone, onQuickCreate }: { onDone: () => void; onQuickCreate?: () => void }) {
  const id = useId()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const nativeProjects = useNativeProjects().data?.data ?? []
  const projectsQuery = useProjects().data
  const cachedProjects = projectsQuery?.data ?? []
  const unmapped = projectsQuery?.unmapped
  const hasUnmapped = Boolean(
    unmapped && (Object.keys(unmapped.units).length > 0 || unmapped.attention > 0 || unmapped.running > 0),
  )
  const work = useItems({ view: 'all', limit: 100 })
  const { hasNextPage, isFetchingNextPage, fetchNextPage, data } = work
  const pages = data?.pages.length ?? 0
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && pages < 6) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages])

  const projectMap = new Map<string, { id: string; name: string }>()
  for (const p of nativeProjects) {
    if (!p.archived && !p.isInbox) projectMap.set(p.id, { id: p.id, name: p.name })
  }
  for (const p of cachedProjects) {
    if (!p.archived && !projectMap.has(p.id)) projectMap.set(p.id, { id: p.id, name: p.name })
  }

  const actions: Hit[] = onQuickCreate
    ? [
        {
          key: 'action:create',
          label: 'Create new (task, expense, or thread)',
          what: 'Action · N',
          action: () => {
            onDone()
            onQuickCreate()
          },
        },
      ]
    : []

  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const all: Hit[] = [
    ...actions,
    ...PAGES,
    ...[...projectMap.values()].map((project) => ({
      key: 'proj:' + project.id,
      label: project.name,
      what: 'Project',
      to: '/projects/$id',
      id: project.id,
    })),
    ...(hasUnmapped
      ? [{ key: 'proj:unmapped', label: 'Unmapped', what: 'Project', to: '/projects/$id', id: 'unmapped' } satisfies Hit]
      : []),
    ...(data?.pages.flatMap((page) => page.data) ?? []).map((item) => ({
      key: 'item:' + item.id,
      label: item.title,
      what: [KIND_LABEL[item.kind].one, item.projectName].filter(Boolean).join(', '),
      to: '/items/$id',
      id: item.id,
    })),
  ]

  const hits = all
    .filter(({ label, what }) => words.every((word) => (label + ' ' + what).toLowerCase().includes(word)))
    .slice(0, MAX_HITS)
  const current = Math.min(at, Math.max(hits.length - 1, 0))

  // Keep the keyboard selection visible while focus stays in the input.
  useEffect(() => {
    document.getElementById(id + '-' + current)?.scrollIntoView({ block: 'nearest' })
  }, [current, id, hits.length])

  const go = (hit: Hit) => {
    if (hit.action) {
      hit.action()
      return
    }
    onDone()
    if (hit.id && hit.to) {
      void navigate({ to: hit.to, params: { id: hit.id } })
    } else if (hit.to) {
      void navigate({ to: hit.to, ...(hit.search ? { search: hit.search } : {}) })
    }
  }

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setAt((i) => Math.min(i + 1, Math.max(hits.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setAt((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing && hits[current]) {
      event.preventDefault()
      go(hits[current])
    }
  }

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5">
        <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-ink-soft" />
        <input
          type="search"
          autoFocus
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setAt(0)
          }}
          onKeyDown={onKey}
          placeholder="Jump to a page, project, or session…"
          aria-label="Search pages, projects, and sessions"
          aria-controls={id}
          aria-activedescendant={hits[current] ? id + '-' + current : undefined}
          className="min-h-8 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-soft focus:outline-none"
        />
        <kbd className="rounded bg-bubble px-1.5 py-0.5 text-[10px] font-medium text-ink-soft">ESC</kbd>
      </div>
      <ul id={id} role="listbox" className="max-h-[60dvh] overflow-y-auto p-1.5">
        {hits.map((hit, i) => (
          <li
            key={hit.key}
            id={id + '-' + i}
            role="option"
            aria-selected={i === current}
            onMouseEnter={() => setAt(i)}
            onClick={() => go(hit)}
            className={
              'flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-control px-3 py-1.5 text-sm transition-colors ' +
              (i === current ? 'bg-accent-soft/80 text-ink' : 'text-ink hover:bg-bubble/60')
            }
          >
            <span className="flex min-w-0 items-center gap-2 truncate font-medium">
              {hit.action ? <Plus aria-hidden="true" className="size-3.5 shrink-0 text-accent" /> : null}
              <span className="truncate">{hit.label}</span>
            </span>
            <span className="shrink-0 text-xs text-ink-soft">{hit.what}</span>
          </li>
        ))}
        {hits.length === 0 ? (
          <li className="px-3 py-6 text-center text-sm text-ink-soft">Nothing matches “{text}”.</li>
        ) : null}
      </ul>
    </>
  )
}

export function Palette({
  open,
  onOpenChange,
  onQuickCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onQuickCreate?: () => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="dialog-in fixed inset-x-3 top-[12vh] z-50 mx-auto max-w-[540px] overflow-hidden rounded-panel border border-line bg-surface text-ink shadow-overlay focus:outline-none"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Finder onDone={() => onOpenChange(false)} onQuickCreate={onQuickCreate} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
