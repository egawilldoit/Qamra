import { useNavigate } from '@tanstack/react-router'
import { Search as SearchIcon } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { KIND_LABEL } from '../../domain/labels'
import { useItems, useProjects } from '../lib/queries'

type Hit = { key: string; label: string; what: string; to: string; id?: string }

const PAGES: Hit[] = [
  ['/', 'Overview'],
  ['/needs-me', 'Needs me'],
  ['/running', 'Running'],
  ['/today', 'Today'],
  ['/projects', 'Projects'],
  ['/bots', 'Bots'],
  ['/activity', 'Activity'],
  ['/completed', 'Completed'],
  ['/pinned', 'Pinned'],
  ['/settings', 'Settings'],
  ['/settings/connections', 'Connections'],
].map(([to = '/', label = '']) => ({ key: to, label, what: 'Page', to }))

const MAX_HITS = 12

/** Titles are matched in this page, so what is typed never leaves the browser. */
function Finder({ onDone }: { onDone: () => void }) {
  const id = useId()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const projects = useProjects().data?.data ?? []
  const work = useItems({ view: 'all', limit: 100 })
  const { hasNextPage, isFetchingNextPage, fetchNextPage, data } = work
  const pages = data?.pages.length ?? 0
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && pages < 6) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages])

  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const all: Hit[] = [
    ...PAGES,
    ...projects
      .filter((project) => !project.archived)
      .map((project) => ({ key: project.id, label: project.name, what: 'Project', to: '/projects/$id', id: project.id })),
    ...(data?.pages.flatMap((page) => page.data) ?? []).map((item) => ({
      key: item.id,
      label: item.title,
      what: [KIND_LABEL[item.kind].one, item.projectName].filter(Boolean).join(', '),
      to: '/items/$id',
      id: item.id,
    })),
  ]
  const hits = all
    .filter(({ label, what }) => words.every((word) => `${label} ${what}`.toLowerCase().includes(word)))
    .slice(0, MAX_HITS)
  const current = Math.min(at, Math.max(0, hits.length - 1))

  useEffect(() => {
    document.getElementById(`${id}-${current}`)?.scrollIntoView({ block: 'nearest' })
  }, [id, current])

  const open = (hit: Hit | undefined) => {
    if (!hit) return
    onDone()
    void navigate(hit.id ? { to: hit.to, params: { id: hit.id } } : { to: hit.to })
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      open(hits[current])
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length > 0) {
      event.preventDefault()
      setAt((current + (event.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    }
  }
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-4">
        <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-ink-soft" />
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={hits.length > 0 ? `${id}-${current}` : undefined}
          autoComplete="off"
          placeholder="Search work, projects and bots"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setAt(0)
          }}
          onKeyDown={key}
          className="min-h-13 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-soft"
        />
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[min(60dvh,28rem)] overflow-y-auto p-1.5">
        {hits.map((hit, index) => (
          <li
            key={hit.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            onMouseMove={() => setAt(index)}
            onClick={() => open(hit)}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-3 ${index === current ? 'bg-accent-soft' : ''}`}
          >
            <span className="min-w-0 flex-1 truncate text-base">{hit.label}</span>
            <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-soft">{hit.what}</span>
          </li>
        ))}
      </ul>
      {hits.length === 0 ? (
        <p role="status" className="px-4 pb-5 pt-2 text-sm text-ink-soft">
          {work.isFetching ? 'Still loading.' : 'Nothing has that name.'}
        </p>
      ) : null}
    </>
  )
}

export function Palette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      event.preventDefault()
      onOpenChange(!open)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-rail/60" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[12dvh] z-50 w-[calc(100vw_-_2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-panel bg-surface text-ink shadow-overlay outline-none"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <Finder onDone={() => onOpenChange(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
