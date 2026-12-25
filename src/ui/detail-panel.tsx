import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { Button, IconButton } from './components/button'

type ListPosition = { scrollY: number }
const listPositions = new Map<string, ListPosition>()

export function rememberListPosition(itemId: string, scrollY?: number): void {
  if (!itemId) return
  listPositions.set(itemId, {
    scrollY: scrollY ?? (typeof window === 'undefined' ? 0 : window.scrollY),
  })
}

function useWideLayout(): boolean {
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
  const fallbackFocusRef = useRef<HTMLElement | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<number>(0)
  const closingRef = useRef(false)
  const restoreRef = useRef<() => void>(() => {})

  useEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) fallbackFocusRef.current = active
    scrollRef.current = listPositions.get(itemId)?.scrollY ?? window.scrollY
    // On a narrow screen the detail replaces the list, so focus moves with it.
    if (pageRef.current) {
      window.scrollTo(0, 0)
      pageRef.current.focus({ preventScroll: true })
    }

    const restore = () => {
      window.scrollTo(0, scrollRef.current)
      const target = findRow(itemId)
      if (target) {
        target.focus({ preventScroll: true })
      } else if (fallbackFocusRef.current?.isConnected) {
        fallbackFocusRef.current.focus({ preventScroll: true })
      }
    }
    restoreRef.current = restore

    return () => {
      if (closingRef.current) {
        restore()
        closingRef.current = false
      }
    }
  }, [itemId])

  const handleClose = useCallback(() => {
    closingRef.current = true
    onClose()
    requestAnimationFrame(() => {
      if (closingRef.current) {
        restoreRef.current()
        closingRef.current = false
      }
    })
  }, [onClose])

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
      handleClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleClose])

  if (wide) {
    return (
      <aside
        aria-label={label}
        className="sticky top-16 flex max-h-[calc(100dvh_-_5rem)] w-[380px] shrink-0 flex-col self-start overflow-y-auto rounded-panel border border-line bg-surface text-ink"
      >
        <div className="flex justify-end px-2 pt-2">
          <IconButton label="Close detail" onClick={handleClose}>
            <X aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </IconButton>
        </div>
        <div className="min-w-0 px-4 pb-6">{children}</div>
      </aside>
    )
  }

  return (
    <section
      ref={pageRef}
      tabIndex={-1}
      aria-label={label}
      className="w-full min-w-0 bg-ground text-ink outline-none"
    >
      <div className="flex items-center border-b border-line pb-2">
        <Button variant="quiet" size="sm" onClick={handleClose}>
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.8} />
          Back
        </Button>
      </div>
      <div className="min-w-0 py-4">{children}</div>
    </section>
  )
}
