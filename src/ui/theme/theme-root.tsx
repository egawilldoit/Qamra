import type { ReactNode } from 'react'
import { useSyncExternalStore } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { qamraTheme } from './generated/qamra.js'

function currentMode(): 'light' | 'dark' {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
}

function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

/** Existing persisted preference remains the only source of truth for both systems. */
export function QamraTheme({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribe, currentMode, () => 'light' as const)
  return <Theme theme={qamraTheme} mode={mode}>{children}</Theme>
}
