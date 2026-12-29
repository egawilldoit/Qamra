import { useRef } from 'react'

/**
 * Retry key for creating a record. An identical retry reuses the key, so the
 * server recognises it as the same entry. A retry whose payload changed gets a
 * new key, so the changed entry is saved instead of being treated as the old one.
 */
export function useIdempotencyKey() {
  const key = useRef('ui:' + crypto.randomUUID())
  const sent = useRef<string | null>(null)

  const keyFor = (payload: unknown): string => {
    const fingerprint = JSON.stringify(payload)
    if (sent.current !== null && sent.current !== fingerprint) {
      key.current = 'ui:' + crypto.randomUUID()
    }
    sent.current = fingerprint
    return key.current
  }

  const reset = () => {
    sent.current = null
    key.current = 'ui:' + crypto.randomUUID()
  }

  return { keyFor, reset }
}
