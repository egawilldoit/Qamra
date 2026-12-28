import { useSyncExternalStore } from 'react'
import type {
  ChatAnswerDto,
  ChatChange,
  ChatEvent,
  ChatHit,
  ChatMessage,
  ChatQueue,
  ChatSentDto,
  ChatSummary,
  LiveTurn,
  OlderMessagesDto,
  TurnEnd,
} from '../../shared/api'
import { type DraftFile, release } from './drafts'
import { ApiRequestError, SESSION_EXPIRED_CODE, api, openStream, subscribeSessionExpired } from './api'

/**
 * Open bot chats, by chat key, so two chats of one bot never mix.
 * Each has one live connection that starts with the whole
 * picture and then carries what changes, from Qamra or any other Hermes app.
 * They live outside React, so a bot keeps writing while the owner looks at
 * something else. Hermes keeps the conversation, this only shows it.
 */

/** Sent from here and not yet seen in the conversation. */
export type Pending = {
  /** Also the request ID, so sending again after a lost answer cannot run it twice. */
  key: string
  submission: string | null
  text: string
  files: DraftFile[]
  at: number
  /** Sent while the bot was busy, so it belongs to the messages that wait. */
  late: boolean
  error: unknown
}

export type Show = 'all' | 'chat' | 'reports'
/** A message to bring on screen. It is ready once it is loaded. */
export type Jump = Pick<ChatHit, 'id' | 'at' | 'job'> & { ready: boolean; tried: boolean }

/** The bot's item ID and the conversation. An empty conversation is the main chat. */
export const chatKey = (itemId: string, conversation = '') => `${itemId}~${conversation}`
export function splitKey(key: string): { itemId: string; conversation: string } {
  const at = key.indexOf('~')
  return { itemId: key.slice(0, at), conversation: key.slice(at + 1) }
}

export type BotChatState = {
  link: 'connecting' | 'live' | 'lost'
  error: unknown
  /** Null until the first picture arrives. */
  page: { conversation: string | null; open: boolean; chats: ChatSummary[]; messages: ChatMessage[]; more: boolean; moreReports: boolean } | null
  turn: LiveTurn | null
  ended: TurnEnd | null
  pending: Pending[]
  /** Messages that Hermes keeps until the bot is free. */
  queue: ChatQueue
  /** Waiting messages with an action on its way. */
  moving: string[]
  show: Show
  jump: Jump | null
  stopping: boolean
  /** An action on the running answer that did not work. */
  problem: unknown
  loadingOlder: 'messages' | 'reports' | null
}

const FIRST: BotChatState = {
  link: 'connecting',
  error: null,
  page: null,
  turn: null,
  ended: null,
  pending: [],
  queue: { held: false, items: [] },
  moving: [],
  show: 'all',
  jump: null,
  stopping: false,
  problem: null,
  loadingOlder: null,
}

type Line = { watchers: number; stop: AbortController | null; wake: (() => void) | null; leave: ReturnType<typeof setTimeout> | null }

const states = new Map<string, BotChatState>()
const lines = new Map<string, Line>()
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

const get = (id: string) => states.get(id) ?? FIRST

function change(id: string, next: Partial<BotChatState>) {
  states.set(id, { ...get(id), ...next })
  notify()
}

export const useBotChat = (id: string): BotChatState => useSyncExternalStore(subscribe, () => get(id))

const answering = (state: BotChatState) =>
  state.turn !== null || state.pending.some((entry) => !entry.error) || (state.queue.items.length > 0 && !state.queue.held)
export const useChatBusy = (id: string): boolean => useSyncExternalStore(subscribe, () => answering(get(id)))
/** Whether the bot answers in any of its open chats. */
export const useBotBusy = (itemId: string): boolean =>
  useSyncExternalStore(subscribe, () => {
    for (const [key, state] of states) if (answering(state) && splitKey(key).itemId === itemId) return true
    return false
  })

const path = (id: string, rest = '') => `/api/items/${encodeURIComponent(splitKey(id).itemId)}/chat${rest}`
export const newChatId = () => `qamra-${crypto.randomUUID()}`

// ------------------------------------------------------------- the connection

const LEAVE_AFTER_MS = 20_000
/** The gateway says something at least every 10 seconds. */
const SILENCE_MS = 35_000

/** Keeps the chat connected while something shows it, and until a running answer ends. */
export function watchChat(id: string): () => void {
  const line = lines.get(id) ?? { watchers: 0, stop: null, wake: null, leave: null }
  lines.set(id, line)
  line.watchers += 1
  if (line.leave) clearTimeout(line.leave)
  line.leave = null
  if (!line.stop) void connect(id, line)
  return () => {
    line.watchers -= 1
    if (line.watchers === 0) leave(id, line)
  }
}

function leave(id: string, line: Line) {
  line.leave = setTimeout(() => {
    line.leave = null
    if (line.watchers > 0) return
    if (answering(get(id))) return leave(id, line)
    line.stop?.abort()
  }, LEAVE_AFTER_MS)
}

async function connect(id: string, line: Line) {
  const stop = new AbortController()
  line.stop = stop
  let misses = 0
  while (!stop.signal.aborted) {
    // Its own controller, so silence ends one attempt and not the whole connection.
    const attempt = new AbortController()
    const end = () => attempt.abort()
    stop.signal.addEventListener('abort', end)
    let silence = setTimeout(end, SILENCE_MS)
    try {
      const { conversation } = splitKey(id)
      const body = await openStream(path(id, `/live?conversation=${encodeURIComponent(conversation)}`), attempt.signal)
      await readEvents(body, attempt.signal, (event) => {
        clearTimeout(silence)
        silence = setTimeout(end, SILENCE_MS)
        if (!event || stop.signal.aborted) return
        misses = 0
        apply(id, event)
      })
    } catch (error) {
      if (stop.signal.aborted) break
      if (error instanceof ApiRequestError) {
        change(id, { error })
        if (error.code === SESSION_EXPIRED_CODE) break
      }
    } finally {
      clearTimeout(silence)
      stop.signal.removeEventListener('abort', end)
      end()
    }
    if (stop.signal.aborted) break
    change(id, { link: 'lost' })
    const wait = Math.min(1_000 * 2 ** misses, 20_000)
    misses += 1
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, wait)
      line.wake = () => {
        clearTimeout(timer)
        resolve()
      }
      stop.signal.addEventListener('abort', line.wake, { once: true })
    })
    line.wake = null
  }
  if (line.stop === stop) line.stop = null
}

/** Back on the page or back online: do not sit out the pause. */
const wakeAll = () => {
  if (document.visibilityState === 'visible') for (const line of lines.values()) line.wake?.()
}
document.addEventListener('visibilitychange', wakeAll)
window.addEventListener('online', wakeAll)

export function reconnect(id: string) {
  lines.get(id)?.wake?.()
}

/** Called when returning to the app in the foreground so dropped streams recover immediately. */
export function resumeActiveChats() {
  for (const [id, line] of lines) {
    if (line.watchers <= 0) continue
    if (line.wake) {
      line.wake()
    } else if (!line.stop) {
      void connect(id, line)
    }
  }
}

subscribeSessionExpired(() => {
  for (const line of lines.values()) line.stop?.abort()
  states.clear()
  notify()
})

async function readEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onEvent: (event: ChatEvent | null) => void,
) {
  const reader = body.getReader()
  const cancel = () => void reader.cancel().catch(() => undefined)
  signal.addEventListener('abort', cancel)
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const frames = (rest + decoder.decode(value, { stream: true })).split('\n\n')
      rest = frames.pop() ?? ''
      for (const frame of frames) onEvent(frame.startsWith('data: ') ? (JSON.parse(frame.slice(6)) as ChatEvent) : null)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

// ----------------------------------------------------------------- the events

const byTime = (a: ChatMessage, b: ChatMessage) => a.at - b.at

function merge(old: ChatMessage[], fresh: ChatMessage[]): ChatMessage[] {
  const all = new Map(old.filter((entry) => !entry.open).map((entry) => [entry.id, entry]))
  for (const entry of fresh) all.set(entry.id, entry)
  return [...all.values()].sort(byTime)
}

/** Hermes's clock and this one may differ a little. */
const LEEWAY_MS = 120_000
export const sameText = (message: ChatMessage, sent: { text: string; at: number }) =>
  message.mine && message.text.trim() === sent.text.trim() && message.at > sent.at - LEEWAY_MS
/** Without words only the images tell two messages apart. */
const sameFiles = (message: ChatMessage, entry: Pending) =>
  entry.text !== '' || (message.images ?? 0) === entry.files.filter((file) => file.image).length

function stillPending(pending: Pending[], turn: LiveTurn | null, messages: ChatMessage[], queue: ChatQueue): Pending[] {
  if (pending.length === 0) return pending
  const isOf = (entry: Pending, submission: string | null) =>
    submission !== null && (submission === entry.key || submission === entry.submission)
  const kept = pending.filter(
    (entry) =>
      !(turn && (isOf(entry, turn.submission) || (entry.text !== '' && turn.text.trim() === entry.text))) &&
      !queue.items.some((item) => isOf(entry, item.submission)) &&
      !messages.some((message) => sameText(message, entry) && sameFiles(message, entry)),
  )
  const gone = pending.filter((entry) => !kept.includes(entry) && entry.files.length > 0)
  // The preview may still be on screen until the next draw.
  if (gone.length > 0) setTimeout(() => release(gone.flatMap((entry) => entry.files)), 5_000)
  return kept
}

function apply(id: string, event: ChatEvent) {
  const state = get(id)
  switch (event.type) {
    case 'page': {
      const { conversation, open, conversations: chats, more, moreReports } = event
      // A new connection keeps older messages that were already loaded.
      const same = state.page?.conversation === conversation ? state.page : null
      const keep = (reports: boolean) => {
        const start = event.messages.find((entry) => (entry.job !== null) === reports)?.at ?? 0
        return same?.messages.filter((entry) => (entry.job !== null) === reports && !entry.open && entry.at < start) ?? []
      }
      const keptTalk = keep(false)
      const keptReports = keep(true)
      const messages = merge([...keptTalk, ...keptReports], event.messages)
      change(id, {
        link: 'live',
        error: null,
        page: {
          conversation,
          open,
          chats,
          messages,
          more: same && keptTalk.length > 0 ? same.more : more,
          moreReports: same && keptReports.length > 0 ? same.moreReports : moreReports,
        },
        turn: event.turn,
        ended: event.ended ?? (event.turn ? null : state.ended),
        queue: event.queue,
        pending: stillPending(state.pending, event.turn, messages, event.queue),
        ...(event.turn ? {} : { stopping: false, problem: null }),
      })
      return void reach(id)
    }
    case 'add': {
      if (!state.page) return
      const messages = merge(state.page.messages, event.messages)
      const turn = event.turn === undefined ? state.turn : event.turn
      return change(id, {
        page: { ...state.page, chats: event.conversations, messages },
        turn,
        ended: event.ended ?? state.ended,
        pending: stillPending(state.pending, turn, messages, state.queue),
        ...(event.ended ? { stopping: false, problem: null } : {}),
      })
    }
    case 'turn':
      return change(id, {
        turn: event.turn,
        ended: null,
        stopping: false,
        problem: null,
        pending: stillPending(state.pending, event.turn, state.page?.messages ?? [], state.queue),
      })
    case 'queue':
      return change(id, {
        queue: event.queue,
        moving: state.moving.filter((moving) => event.queue.items.some((item) => item.id === moving)),
        pending: stillPending(state.pending, state.turn, state.page?.messages ?? [], event.queue),
      })
    case 'text':
      return state.turn ? change(id, { turn: { ...state.turn, reply: state.turn.reply + event.text } }) : undefined
    case 'work': {
      const { parts, reply, ask } = event
      return state.turn ? change(id, { turn: { ...state.turn, parts, reply, ask } }) : undefined
    }
  }
}

// ---------------------------------------------------------------- the actions

/** One after another, so messages arrive in the order they were written. */
const sending = new Map<string, Promise<void>>()

export function sendToBot(id: string, text: string, files: DraftFile[] = [], key: string = crypto.randomUUID()) {
  const { pending } = get(id)
  const entry: Pending = { key, submission: null, text, files, at: Date.now(), late: answering(get(id)), error: null }
  change(id, { pending: [...pending.filter((other) => other.key !== key), entry], ended: null })
  const before = sending.get(id)
  const work = (async () => {
    await before
    await deliver(id, entry)
  })()
  sending.set(id, work)
  void work.then(() => (sending.get(id) === work ? sending.delete(id) : undefined))
}

async function deliver(id: string, { key, text, files }: Pending) {
  const { conversation } = splitKey(id)
  const update = (next: Partial<Pending>) => {
    change(id, { pending: get(id).pending.map((other) => (other.key === key ? { ...other, ...next } : other)) })
  }
  try {
    const { submission } = await api<ChatSentDto>(path(id), {
      method: 'POST',
      body: { conversation, text, files: files.flatMap((file) => file.id ?? []), requestId: key },
    })
    update({ submission })
    const state = get(id)
    change(id, { pending: stillPending(state.pending, state.turn, state.page?.messages ?? [], state.queue) })
  } catch (error) {
    update({ error })
  }
}

export function dropPending(id: string, key: string) {
  release(get(id).pending.filter((entry) => entry.key === key).flatMap((entry) => entry.files))
  change(id, { pending: get(id).pending.filter((entry) => entry.key !== key) })
}

export async function stopBot(id: string) {
  const { turn } = get(id)
  if (!turn) return
  change(id, { stopping: true, problem: null })
  try {
    await api(path(id, '/stop'), { method: 'POST', body: { conversation: splitKey(id).conversation, generation: turn.generation } })
  } catch (problem) {
    if (get(id).turn?.generation === turn.generation) change(id, { stopping: false, problem })
  }
}

/** Changes a waiting message. True once Hermes agreed. */
export async function arrangeQueue(id: string, action: 'remove' | 'join' | 'resume', item?: string): Promise<boolean> {
  change(id, { problem: null, ...(item ? { moving: [...get(id).moving, item] } : {}) })
  try {
    await api(path(id, '/queue'), { method: 'POST', body: { conversation: splitKey(id).conversation, action, ...(item ? { id: item } : {}) } })
    return true
  } catch (problem) {
    change(id, { problem, moving: get(id).moving.filter((moving) => moving !== item) })
    return false
  }
}

export const manageChat = (id: string, next: ChatChange) =>
  api(path(id, '/manage'), { method: 'POST', body: { conversation: splitKey(id).conversation, ...next } })

export const filesPath = (id: string) => path(id, '/files')
export const imagePath = (id: string, message: string, n: number) =>
  path(id, `/image?${new URLSearchParams({ conversation: splitKey(id).conversation, message, n: String(n) })}`)
export const searchPath = (itemId: string, q: string) => path(chatKey(itemId), `/search?q=${encodeURIComponent(q)}`)

export const setShow = (id: string, show: Show) => change(id, { show })

/** Brings a found message on screen. Everything between it and what is loaded comes along. */
export function jumpTo(id: string, { id: message, at, job }: ChatHit) {
  change(id, { jump: { id: message, at, job, ready: false, tried: false }, show: 'all', problem: null })
  void reach(id)
}
export const endJump = (id: string) => change(id, { jump: null })

async function reach(id: string) {
  const { page, jump, loadingOlder } = get(id)
  // A load in progress comes back here when it is done.
  if (!page || !jump || jump.ready || loadingOlder) return
  const found =
    page.messages.find((entry) => entry.id === jump.id) ??
    page.messages.find((entry) => entry.at === jump.at && (entry.job !== null) === (jump.job !== null))
  if (found) return change(id, { jump: { ...jump, id: found.id, ready: true } })
  if (jump.tried) {
    return change(id, { jump: null, problem: new ApiRequestError(404, 'chat_gone', 'This message is no longer in the chat.') })
  }
  change(id, { jump: { ...jump, tried: true } })
  await loadOlder(id, jump.job === null ? 'messages' : 'reports', jump.at)
}

export const answerBot = (id: string, body: ChatAnswerDto) =>
  api(path(id, '/respond'), { method: 'POST', body: { conversation: splitKey(id).conversation, ...body } })

export async function loadOlder(id: string, kind: 'messages' | 'reports' = 'messages', since?: number) {
  const reports = kind === 'reports'
  const { page, loadingOlder } = get(id)
  const first = page?.messages.find((entry) => (entry.job !== null) === reports)
  if (!page || loadingOlder || (since === undefined && (!first || !(reports ? page.moreReports : page.more)))) return
  change(id, { loadingOlder: kind, problem: null })
  try {
    const query = new URLSearchParams({
      conversation: splitKey(id).conversation,
      before: String(first?.at ?? Date.now() + LEEWAY_MS),
      ...(since === undefined ? {} : { since: String(since) }),
      ...(reports ? { reports: '1' } : {}),
    })
    const older = await api<OlderMessagesDto>(path(id, `?${query}`))
    const state = get(id)
    if (!state.page) return change(id, { loadingOlder: null })
    const known = new Set(state.page.messages.map((entry) => entry.id))
    const added = older.messages.filter((entry) => !known.has(entry.id)).map(({ open: _, ...entry }) => entry)
    change(id, {
      loadingOlder: null,
      page: {
        ...state.page,
        messages: [...added, ...state.page.messages].sort(byTime),
        [reports ? 'moreReports' : 'more']: older.more && added.length > 0,
      },
    })
    void reach(id)
  } catch (problem) {
    change(id, { loadingOlder: null, problem, jump: null })
  }
}
