import type { ReactNode } from 'react'
import type { ItemDto } from '../../shared/api'
import { useBots } from '../lib/queries'

export type Mood = 'awake' | 'asleep' | 'trouble'

/** The word always goes with the face, which is never the only signal. */
export const MOOD_LABEL: Record<Mood, string> = { awake: 'Online', asleep: 'Paused', trouble: 'Has a problem' }

export function moodOf(bot: Pick<ItemDto, 'state' | 'reasons'>): Mood {
  if (bot.state === 'paused') return 'asleep'
  return bot.state === 'online' && bot.reasons.length === 0 ? 'awake' : 'trouble'
}

/** `ega-agent-architect` wraps between words instead of being cut. */
export const botName = (title: string) => title.replace(/[-_]+/g, ' ')

const BODIES: { color: string; shape: ReactNode }[] = [
  { color: 'oklch(0.79 0.13 78)', shape: <circle cx="20" cy="20" r="16" /> },
  {
    color: 'oklch(0.73 0.12 295)',
    shape: (
      <>
        <circle cx="20" cy="12" r="8" />
        <circle cx="12" cy="20" r="8" />
        <circle cx="28" cy="20" r="8" />
        <circle cx="20" cy="28" r="8" />
        <circle cx="20" cy="20" r="9" />
      </>
    ),
  },
  { color: 'oklch(0.72 0.13 32)', shape: <path d="M20 9 32 30H8Z" strokeWidth="9" /> },
  { color: 'oklch(0.74 0.09 235)', shape: <rect x="5" y="5" width="30" height="30" rx="10" /> },
  { color: 'oklch(0.76 0.11 358)', shape: <path d="M20 5C27 13 33 18 33 24.5a13 13 0 0 1-26 0C7 18 13 13 20 5Z" strokeWidth="2" /> },
  { color: 'oklch(0.86 0.045 95)', shape: <path d="M20 8 30.4 14V26L20 32 9.6 26V14Z" strokeWidth="7" /> },
  { color: 'oklch(0.84 0.012 264)', shape: <path d="M11 32a8 8 0 0 1-1-15.9A11 11 0 0 1 31 15a8.7 8.7 0 0 1-1 17Z" strokeWidth="2" /> },
  { color: 'oklch(0.77 0.12 118)', shape: <path d="m20 7 3.9 8 8.8 1.2-6.4 6.1 1.6 8.7L20 26.8 12.1 31l1.6-8.7-6.4-6.1L16.1 15Z" strokeWidth="6" /> },
]

function hash(text: string): number {
  let value = 7
  for (const char of text) value = (value * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return value
}

const EYES: Record<Mood, ReactNode> = {
  awake: (
    <g className="face-eyes" strokeWidth="3.4">
      <path d="M15.5 18.5v4" />
      <path d="M24.5 18.5v4" />
    </g>
  ),
  asleep: (
    <g strokeWidth="2.2">
      <path d="M12.5 20.5q2.5 2.5 5 0" />
      <path d="M22.5 20.5q2.5 2.5 5 0" />
    </g>
  ),
  trouble: (
    <g strokeWidth="2.4">
      <path d="m13 18 4 2-4 2" />
      <path d="m27 18-4 2 4 2" />
      <path d="M17.5 27h5" />
    </g>
  ),
}

/** Known bots take turns, so eight of them never look alike. */
export function Face({ name, mood, size = 36, busy = false }: { name: string; mood: Mood; size?: number; busy?: boolean }) {
  const names = useBots().map((bot) => bot.title).sort()
  const place = names.indexOf(name)
  const body = BODIES[(place >= 0 ? place : hash(name)) % BODIES.length]
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false" className={busy ? 'face face-busy shrink-0' : 'face shrink-0'}>
      <g
        fill={body?.color}
        stroke={body?.color}
        strokeWidth="0"
        strokeLinejoin="round"
        opacity={mood === 'asleep' ? 0.55 : 1}
      >
        {body?.shape}
      </g>
      <g fill="none" stroke="oklch(0.2 0.004 264)" strokeLinecap="round" strokeLinejoin="round">
        {EYES[mood]}
      </g>
    </svg>
  )
}
