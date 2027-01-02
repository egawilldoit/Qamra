import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, Maximize2, X } from 'lucide-react'
import { Button, IconButton } from './components/button'

type ListPosition = { scrollY: number }
const listPositions = new Map<string, ListPosition>()

export function rememberListPosition(itemId: string, scrollY?: number): void {
  if (!itemId) return
  listPositions.set(itemId, {
    scrollY: scrollY ?? (typeof window === 'undefined' ? 0 : window.scrollY),
  })
}

export function useWideLayout(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window === 'undefined'
      ? true
      : window.matchMedia('(min-width: 1100px)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1100px)')
    const onChange = () => setWide(query.matches)
    setWide(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return wide
}

function findRow(itemId: string): HTMLElement | null {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-item-id]'))
  return rows.find((row) => row.dataset.itemId === itemId) ?? null
}

export type DetailPanelProps = {
  onClose: () => void
  children: ReactNode
  label: string
  itemId: string
}

export function DetailPanel({ onClose, children, label, itemId }: DetailPanelProps) {
  const wide = useWideLayout()
  const panelRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const cameFromList = opener !== null && opener !== document.body && opener.isConnected
    const scrollY = listPositions.get(itemId)?.scrollY ?? window.scrollY
    const { pathname } = window.location
    const narrow = !window.matchMedia('(min-width: 1100px)').matches
    // Focus moves in when the detail replaces the list, or replaces another
    // item whose link is gone. Beside the list, focus stays on the row.
    if (narrow) window.scrollTo(0, 0)
    if (narrow || !cameFromList) panelRef.current?.focus({ preventScroll: true })

    // Covers Close, Escape and the browser's Back button alike.
    return () => {
      const { location } = window
      if (location.pathname !== pathname || new URLSearchParams(location.search).has('item')) return
      window.scrollTo(0, scrollY)
      const target = findRow(itemId) ?? (opener?.isConnected ? opener : document.getElementById('main'))
      target?.focus({ preventScroll: true })
    }
  }, [itemId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        return
      }
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  if (wide) {
    return (
      <aside
        ref={panelRef}
        tabIndex={-1}
        aria-label={label}
        className="outline-none sticky top-16 flex h-[calc(100dvh_-_5rem)] w-[400px] min-[1360px]:w-[520px] shrink-0 flex-col self-start overflow-y-auto rounded-panel border border-line bg-surface text-ink"
      >
        <div className="flex shrink-0 justify-end px-2 pt-2">
          <Link
            to="/items/$id"
            params={{ id: itemId }}
            aria-label="Open as a page"
            title="Open as a page"
            className="inline-flex size-11 items-center justify-center rounded-control text-ink-soft hover:bg-line/35 hover:text-ink"
          >
            <Maximize2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </Link>
          <IconButton label="Close detail" onClick={onClose}>
            <X aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </IconButton>
        </div>
        <div className="flex min-w-0 flex-1 flex-col bg-inherit px-4 pb-3">{children}</div>
      </aside>
    )
  }

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label={label}
      className="qamra-narrow-detail w-full min-w-0 bg-ground text-ink outline-none"
    >
      <div className="flex items-center border-b border-line pb-2">
        <Button variant="quiet" size="sm" onClick={onClose}>
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.8} />
          Back
        </Button>
      </div>
      <div className="qamra-narrow-detail-content min-w-0 bg-inherit py-4">{children}</div>
    </section>
  )
}
