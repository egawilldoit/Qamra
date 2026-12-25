import { useSyncExternalStore } from 'react'
import type { BotChatDto, ChatAnswerDto, ChatAsk, ChatEvent } from '../../shared/api'
import { ApiRequestError, SESSION_EXPIRED_CODE, api, openStream, subscribeSessionExpired } from './api'
import { queryClient } from './queries'

/**
 * Answers in progress. They live outside React, so a bot keeps writing while
 * the owner looks at something else. Hermes keeps the finished conversation.
 */

export type ChatPart =
  /** Text the bot wrote before it went on working. */
  | { kind: 'note'; text: string }
  | { kind: 'step'; id: string; tool: string; detail: string; state: 'running' | 'done' | 'failed' }

export type ChatTurn = {
  /** Also the request ID, so sending again after a lost answer cannot run it twice. */
  key: string
  conversation: string
  text: string
  at: number
  runId: string | null
  phase: 'sending' | 'queued' | 'working' | 'done' | 'stopped' | 'failed'
  stopping: boolean
  parts: ChatPart[]
  reply: string
  ask: ChatAsk | null
  error: unknown
  endedAt: number | null
}

export const isLive = (turn: ChatTurn) => turn.endedAt === null

const NONE: ChatTurn[] = []
const turns = new Map<string, ChatTurn[]>()
const listeners = new Set<() => void>()
let flushing: ReturnType<typeof setTimeout> | null = null

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Words arrive faster than anyone reads, so the page is drawn at most 20 times a second. */
function notify() {
  flushing ??= setTimeout(() => {
    flushing = null
    for (const listener of listeners) listener()
  }, 50)
}

function change(id: string, key: string, next: (turn: ChatTurn) => Partial<ChatTurn>) {
  const all = turns.get(id)
  if (!all?.some((turn) => turn.key === key)) return
  turns.set(id, all.map((turn) => (turn.key === key ? { ...turn, ...next(turn) } : turn)))
  notify()
}

const find = (id: string, key: string) => turns.get(id)?.find((turn) => turn.key === key)

subscribeSessionExpired(() => {
  turns.clear()
  notify()
})

export function useTurns(id: string): ChatTurn[] {
  return useSyncExternalStore(subscribe, () => turns.get(id) ?? NONE)
}

export function useBotBusy(id: string): boolean {
  return useSyncExternalStore(subscribe, () => (turns.get(id) ?? NONE).some(isLive))
}

const path = (id: string, rest = '') => `/api/items/${encodeURIComponent(id)}/chat${rest}`
const runPath = (id: string, runId: string, rest: string) => path(id, `/runs/${encodeURIComponent(runId)}/${rest}`)

function add(id: string, turn: Pick<ChatTurn, 'key' | 'conversation' | 'text' | 'at' | 'runId' | 'phase'>) {
  const rest = (turns.get(id) ?? NONE).filter((entry) => entry.key !== turn.key)
  turns.set(id, [...rest, { ...turn, stopping: false, parts: [], reply: '', ask: null, error: null, endedAt: null }])
  notify()
}

export async function sendToBot(id: string, conversation: string, text: string, key: string = crypto.randomUUID()) {
  add(id, { key, conversation, text, at: Date.now(), runId: null, phase: 'sending' })
  try {
    const { runId } = await api<{ runId: string }>(path(id), {
      method: 'POST',
      body: { conversation, text, requestId: key },
    })
    change(id, key, () => ({ runId, phase: 'working' }))
    await follow(id, key, runId)
  } catch (error) {
    change(id, key, () => ({ phase: 'failed', error, endedAt: Date.now() }))
  }
}

/** Joins an answer that was already being written, after a reload or from another device. */
export function joinRun(id: string, run: { runId: string; conversation: string; text: string; at: number }) {
  if (turns.get(id)?.some((turn) => turn.runId === run.runId || turn.phase === 'sending')) return
  add(id, { ...run, key: run.runId, phase: 'working' })
  void follow(id, run.runId, run.runId)
}

export async function stopBot(id: string, turn: ChatTurn) {
  if (!turn.runId) return
  change(id, turn.key, () => ({ stopping: true, error: null }))
  try {
    await api(runPath(id, turn.runId, 'stop'), { method: 'POST', body: {} })
  } catch (error) {
    change(id, turn.key, () => ({ stopping: false, error }))
  }
}

export const answerBot = (id: string, runId: string, body: ChatAnswerDto) =>
  api(runPath(id, runId, 'respond'), { method: 'POST', body })

const MAX_MISSES = 6

/** Reads the stream and picks it up after the last event when the connection drops. */
async function follow(id: string, key: string, runId: string) {
  let last: string | null = null
  let misses = 0
  while (misses < MAX_MISSES) {
    try {
      const body = await openStream(runPath(id, runId, `events${last === null ? '' : `?after=${last}`}`))
      for await (const { number, event } of readEvents(body)) {
        misses = 0
        if (number !== null) last = number
        apply(id, key, event)
        if (event.type === 'end') return
      }
    } catch (error) {
      if (error instanceof ApiRequestError) {
        if (error.code === SESSION_EXPIRED_CODE) return
        if (error.status === 404) break
      }
    }
    if (!find(id, key)) return
    misses += 1
    await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** misses, 15_000)))
  }
  await settle(id, key, runId)
}

/** Without a stream, the stored conversation says when the run ended and what came of it. */
async function settle(id: string, key: string, runId: string) {
  for (;;) {
    const turn = find(id, key)
    if (!turn) return
    try {
      const page = await api<BotChatDto>(path(id, `?conversation=${encodeURIComponent(turn.conversation)}`))
      if (page.running?.runId !== runId) break
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === SESSION_EXPIRED_CODE) return
    }
    await new Promise((resolve) => setTimeout(resolve, 8_000))
  }
  await queryClient.invalidateQueries({ queryKey: ['bot-chat', id] })
  turns.set(id, (turns.get(id) ?? NONE).filter((turn) => turn.key !== key))
  notify()
}

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ number: string | null; event: ChatEvent }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const frames = (rest + decoder.decode(value, { stream: true })).split('\n\n')
      rest = frames.pop() ?? ''
      for (const frame of frames) {
        const lines = frame.split('\n')
        const data = lines.find((line) => line.startsWith('data: '))
        if (!data) continue
        const number = lines.find((line) => line.startsWith('id: '))?.slice(4) ?? null
        yield { number, event: JSON.parse(data.slice(6)) as ChatEvent }
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

const PHASE = { completed: 'done', cancelled: 'stopped', failed: 'failed', interrupted: 'failed' } as const

function apply(id: string, key: string, event: ChatEvent) {
  change(id, key, (turn) => {
    switch (event.type) {
      case 'text':
        return { phase: 'working', reply: turn.reply + event.text }
      case 'step': {
        const { id: step, tool, detail } = event
        return {
          phase: 'working',
          reply: '',
          parts: [
            ...turn.parts,
            ...(turn.reply.trim() ? [{ kind: 'note' as const, text: turn.reply.trim() }] : []),
            { kind: 'step', id: step, tool, detail, state: 'running' },
          ],
        }
      }
      case 'step-end': {
        // Some tools report no ID, so the last one of that name is the one that ended.
        const at = turn.parts.findLastIndex(
          (part) =>
            part.kind === 'step' && part.state === 'running' && (event.id ? part.id === event.id : part.tool === event.tool),
        )
        return {
          parts: turn.parts.map((part, index) =>
            index === at && part.kind === 'step' ? { ...part, state: event.failed ? 'failed' : 'done' } : part,
          ),
        }
      }
      case 'ask':
        return { ask: event }
      case 'asked':
        return { ask: null }
      case 'queued':
        return { phase: 'queued' }
      case 'end':
        return {
          phase: PHASE[event.status],
          reply: event.text.trim() ? event.text : turn.reply,
          ask: null,
          stopping: false,
          error:
            PHASE[event.status] === 'failed'
              ? new Error(event.error || 'The bot could not finish.')
              : null,
          endedAt: Date.now(),
        }
    }
  })
}
