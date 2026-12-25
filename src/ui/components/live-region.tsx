import { useCallback, useSyncExternalStore } from 'react'

type Announcement = { message: string; sequence: number }

const EMPTY: Announcement = { message: '', sequence: 0 }
let current: Announcement = EMPTY
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(message: string): void {
  current = { message, sequence: current.sequence + 1 }
  for (const listener of listeners) listener()
}

export function Announcer() {
  const announcement = useSyncExternalStore(
    subscribe,
    () => current,
    () => EMPTY,
  )
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      <span key={announcement.sequence}>{announcement.message}</span>
    </div>
  )
}

export function useAnnounce(): (message: string) => void {
  return useCallback((message: string) => {
    emit(message)
  }, [])
}
