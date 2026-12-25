import { useMutation } from '@tanstack/react-query'
import { ArrowDown, CalendarClock, Check, ChevronDown, CircleAlert, Copy, History, LoaderCircle, SquarePen } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { type FormEvent, Fragment, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ActionDto, ChatAsk, ChatMessage, ChatStep, ChatSummary, ItemDto, LiveTurn } from '../../shared/api'
import {
  type Pending,
  answerBot,
  chooseChat,
  dropPending,
  loadOlder,
  newChatId,
  reconnect,
  sameText,
  sendToBot,
  stopBot,
  useBotChat,
  watchChat,
} from '../lib/bot-chat'
import { formatClock, formatDay, formatElapsed, formatInstant, useNow } from '../lib/format'
import { Button, IconButton, TextArea } from './button'
import { Composer } from './chat'
import { Face, botName, moodOf } from './face'
import { useAnnounce } from './live-region'
import { Markdown } from './markdown'
import { ErrorState, SkeletonRows, describeError } from './states'

const TOOLS: Record<string, string> = {
  terminal: 'Running a command',
  execute_code: 'Running code',
  read_file: 'Reading a file',
  write_file: 'Writing a file',
  patch: 'Editing a file',
  search_files: 'Searching files',
  web_search: 'Searching the web',
  web_extract: 'Reading a web page',
  session_search: 'Looking through old chats',
  memory: 'Using its memory',
  skill_view: 'Reading a skill',
  skills_list: 'Looking at its skills',
  todo_list: 'Planning the steps',
  delegate_task: 'Working with a helper',
  cronjob_manage: 'Working on scheduled jobs',
  vision_analyze: 'Looking at an image',
  image_generate: 'Making an image',
  clarify: 'Asking you',
}

function toolLabel(tool: string): string {
  const known = TOOLS[tool]
  if (known) return known
  if (tool.startsWith('browser_')) return 'Using the browser'
  return `Using ${tool.replace(/^mcp_+/, '').replace(/_+/g, ' ')}`
}

function Step({ part }: { part: Extract<ChatStep, { kind: 'step' }> }) {
  const Icon = part.state === 'failed' ? CircleAlert : part.state === 'running' ? LoaderCircle : Check
  return (
    <span className="flex min-w-0 items-start gap-2 text-sm text-ink-soft">
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-4 shrink-0 ${part.state === 'failed' ? 'text-warn' : part.state === 'running' ? 'animate-spin text-accent' : ''}`}
      />
      <span className="min-w-0 flex-1">
        <span className="text-ink">{toolLabel(part.tool)}</span>
        {part.state === 'failed' ? ' (did not work)' : ''}
        {part.detail ? <span className="block truncate font-mono text-xs" title={part.detail}>{part.detail}</span> : null}
      </span>
    </span>
  )
}

/** What the bot did, in one line that opens. */
function Steps({ parts }: { parts: ChatStep[] }) {
  const count = parts.filter((part) => part.kind === 'step').length
  if (parts.length === 0) return null
  return (
    <details>
      <summary className="py-1.5 text-sm text-ink-soft">
        {count === 0 ? 'Notes' : count === 1 ? '1 step' : `${count} steps`}
      </summary>
      <ol className="mb-2 mt-1 space-y-3 border-l border-line pl-3">
        {parts.map((part, index) => (
          <li key={index}>{part.kind === 'step' ? <Step part={part} /> : <Markdown text={part.text} />}</li>
        ))}
      </ol>
    </details>
  )
}

/** The bot waits. It asks for a permission or for an answer. */
function Ask({ id, ask }: { id: string; ask: ChatAsk }) {
  const field = useId()
  const [text, setText] = useState('')
  const answer = useMutation({
    mutationFn: (value: string) =>
      answerBot(id, { kind: ask.kind, promptId: ask.promptId, generation: ask.generation, answer: value }),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim()) answer.mutate(text.trim())
  }
  if (answer.isSuccess) return <p role="status" className="text-sm text-ink-soft">Answer sent.</p>
  return (
    <section aria-label="The bot needs you" className="mt-3 space-y-3 rounded-control border border-warn bg-ground p-3.5">
      <p className="whitespace-pre-wrap break-words font-medium">
        {ask.text || (ask.kind === 'approval' ? 'The bot asks for permission.' : 'The bot has a question.')}
      </p>
      {ask.command ? (
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-control border border-line bg-ground p-3 font-mono text-xs">
          {ask.command}
        </pre>
      ) : null}
      {ask.kind === 'approval' ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate('once')}>
            Allow once
          </Button>
          <Button size="sm" variant="quiet" disabled={answer.isPending} onClick={() => answer.mutate('deny')}>
            Do not allow
          </Button>
        </div>
      ) : (
        <>
          {ask.choices.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {ask.choices.map((choice) => (
                <Button key={choice} size="sm" variant="quiet" disabled={answer.isPending} onClick={() => answer.mutate(choice)}>
                  {choice}
                </Button>
              ))}
            </div>
          ) : null}
          <form onSubmit={submit} className="space-y-2">
            <label htmlFor={field} className="block text-sm">
              {ask.choices.length > 0 ? 'Or write your own answer' : 'Your answer'}
            </label>
            <TextArea id={field} rows={2} maxLength={8000} value={text} onChange={(event) => setText(event.target.value)} />
            <Button type="submit" size="sm" pending={answer.isPending} disabled={!text.trim()}>
              Send answer
            </Button>
          </form>
        </>
      )}
      {answer.isError ? <ErrorState error={answer.error} /> : null}
    </section>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2_000)
      },
      () => undefined,
    )
  const label = copied ? 'Copied' : 'Copy answer'
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
      className="chat-tool inline-flex size-7 items-center justify-center rounded-chip text-ink-soft hover:bg-line/35 hover:text-ink"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button>
  )
}

const MINE = 'max-w-[85%] rounded-[18px] rounded-br-[6px] bg-accent-soft px-3.5 py-2'
const THEIRS = 'min-w-0 max-w-full rounded-[18px] rounded-bl-[6px] border border-line bg-surface px-3.5 py-2.5'

function Mine({ text, foot }: { text: string; foot?: ReactNode }) {
  return (
    <li className="chat-line flex flex-col items-end">
      <div className={MINE}>
        <span className="sr-only">You: </span>
        <p className="whitespace-pre-wrap break-words text-base">{text}</p>
      </div>
      {foot}
    </li>
  )
}

function Theirs({ item, face, busy = false, children, foot }: {
  item: ItemDto
  /** Only the last bubble of a group carries the face. */
  face: boolean
  busy?: boolean
  children: ReactNode
  foot?: ReactNode
}) {
  return (
    <li className="chat-line grid grid-cols-[28px_minmax(0,1fr)] gap-x-2">
      <div className="flex items-end">{face ? <Face name={item.title} mood={moodOf(item)} size={28} busy={busy} /> : null}</div>
      <div className="flex min-w-0 max-w-[72ch] flex-col items-start">
        <div className={THEIRS}>
          <span className="sr-only">{botName(item.title)}: </span>
          {children}
        </div>
      </div>
      {foot ? <div className="col-start-2">{foot}</div> : null}
    </li>
  )
}

function Time({ at, zone }: { at: number; zone: string }) {
  return (
    <time dateTime={new Date(at).toISOString()} title={formatInstant(at, zone)} className="text-xs tabular-nums text-ink-soft">
      {formatClock(at, zone)}
    </time>
  )
}

/** A scheduled job reported here. It is long and seldom urgent, so it opens on request. */
function Report({ message, zone }: { message: ChatMessage; zone: string }) {
  const [open, setOpen] = useState(false)
  const body = useId()
  return (
    <li className="ml-9 max-w-[72ch] rounded-panel border border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-panel px-3 py-2 text-left text-sm hover:bg-line/35"
      >
        <CalendarClock aria-hidden="true" className="size-4 shrink-0 text-ink-soft" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate font-medium">{message.job}</span>
        <Time at={message.at} zone={zone} />
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-ink-soft transition-transform duration-[160ms] ease-out ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={body} hidden={!open} className="border-t border-line px-3.5 py-3">
        {open ? <Markdown text={message.text} /> : null}
        <div className="mt-1">
          <CopyButton text={message.text} />
        </div>
      </div>
    </li>
  )
}

function Message({ item, message, last, zone }: { item: ItemDto; message: ChatMessage; last: boolean; zone: string }) {
  const time = <Time at={message.at} zone={zone} />
  if (message.mine) return <Mine text={message.text} foot={last ? <div className="mt-1">{time}</div> : null} />
  return (
    <Theirs
      item={item}
      face={last}
      foot={
        <div className="flex min-h-7 items-center gap-1.5">
          {last ? time : null}
          {message.text ? <CopyButton text={message.text} /> : null}
        </div>
      }
    >
      <Steps parts={message.steps} />
      {message.text ? <Markdown text={message.text} /> : <p className="text-sm text-ink-soft">No final answer.</p>}
      {message.cut ? <p className="mt-1 text-xs text-ink-soft">Shortened. The rest is in Hermes.</p> : null}
    </Theirs>
  )
}

function Progress({ turn, stopping }: { turn: LiveTurn; stopping: boolean }) {
  const now = useNow(1_000)
  const last = turn.parts.at(-1)
  const word = stopping
    ? 'Stopping'
    : turn.ask
      ? 'Waiting for you'
      : turn.reply
        ? 'Writing'
        : last?.kind === 'step' && last.state === 'running'
          ? toolLabel(last.tool)
          : turn.parts.length > 0
            ? 'Working'
            : 'Thinking'
  return (
    <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
      <span className="truncate">{word}</span>
      <span className="tabular-nums">{formatElapsed(Math.max(0, now - turn.at))}</span>
    </p>
  )
}

function Running({ item, turn, stopping }: { item: ItemDto; turn: LiveTurn; stopping: boolean }) {
  const note = turn.reply ? undefined : turn.parts.findLast((part) => part.kind === 'note')
  const step = turn.reply ? undefined : turn.parts.findLast((part) => part.kind === 'step')
  return (
    <Theirs item={item} face busy foot={<Progress turn={turn} stopping={stopping} />}>
      <Steps parts={turn.parts} />
      {note?.kind === 'note' ? <Markdown text={note.text} /> : null}
      {step?.kind === 'step' && step.state === 'running' ? <div className="mt-1"><Step part={step} /></div> : null}
      {turn.reply ? <Markdown text={turn.reply} /> : null}
      {turn.parts.length === 0 && !turn.reply && !turn.ask ? (
        <span aria-hidden="true" className="chat-dots">
          <i />
          <i />
          <i />
        </span>
      ) : null}
      {turn.ask ? <Ask key={turn.ask.promptId} id={item.id} ask={turn.ask} /> : null}
    </Theirs>
  )
}

function Waiting({ id, entry }: { id: string; entry: Pending }) {
  return (
    <Mine
      text={entry.text}
      foot={
        entry.error ? (
          <div role="alert" className="mt-2 flex flex-wrap items-center justify-end gap-2 text-sm text-danger">
            {describeError(entry.error)}
            {/* The same key again, so Hermes does not run it twice if it did arrive. */}
            <Button variant="quiet" size="sm" onClick={() => void sendToBot(id, entry.text, entry.key)}>
              Try again
            </Button>
            <Button variant="quiet" size="sm" onClick={() => dropPending(id, entry.key)}>
              Remove
            </Button>
          </div>
        ) : (
          <p role="status" className="mt-1 text-xs text-ink-soft">
            {entry.submission ? 'Sent' : 'Sending'}
          </p>
        )
      }
    />
  )
}

const chatTitle = (chat: ChatSummary) => (chat.main ? 'Main chat' : (chat.title ?? 'Untitled chat'))

/** Which of the bot's chats is on screen. */
export function ChatMenu({ item, zone }: { item: ItemDto; zone: string }) {
  const { chosen, page, link } = useBotChat(item.id)
  const chats = page?.chats ?? []
  const current = chats.find((chat) => chat.id === (page?.conversation ?? chosen))
  const row =
    'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-sm outline-none data-[highlighted]:bg-line/45'
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="-ml-1.5 inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-chip px-1.5 text-sm text-ink-soft hover:bg-line/35 hover:text-ink"
        >
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${link === 'live' ? 'bg-ok' : 'bg-warn'}`}
          />
          <span className="sr-only">{link === 'live' ? 'Live.' : 'Not connected.'} Chat: </span>
          <span className="truncate">
            {link === 'connecting' ? 'Connecting' : link === 'lost' ? 'Reconnecting' : current ? chatTitle(current) : chosen ? 'New chat' : 'Main chat'}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-40 max-h-[min(28rem,70dvh)] w-[min(22rem,calc(100vw_-_1.5rem))] overflow-y-auto rounded-panel border border-line bg-surface p-1.5 text-ink shadow-overlay"
        >
          <DropdownMenu.Item className={row} onSelect={() => chooseChat(item.id, newChatId())}>
            <SquarePen aria-hidden="true" className="size-4 shrink-0" />
            New chat
          </DropdownMenu.Item>
          {chats.length > 0 ? <DropdownMenu.Separator className="my-1.5 h-px bg-line" /> : null}
          {chats.map((chat) => (
            <DropdownMenu.Item key={chat.id} className={row} onSelect={() => chooseChat(item.id, chat.main ? '' : chat.id)}>
              <Check aria-hidden="true" className={`size-4 shrink-0 ${chat === current ? 'text-accent' : 'invisible'}`} />
              <span className="min-w-0 flex-1 truncate">{chatTitle(chat)}</span>
              <span className="shrink-0 text-xs text-ink-soft">{formatDay(chat.at, zone, Date.now())}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function scrollerOf(element: Element): Element {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at !== document.body && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  }
  return document.scrollingElement ?? document.documentElement
}

const GROUP_MS = 5 * 60_000

/** One bot chat, live from Hermes: what was said anywhere, and the answer while it is written. */
export function BotChat({ item, action, zone }: { item: ItemDto; action: ActionDto | undefined; zone: string }) {
  const { id } = item
  const state = useBotChat(id)
  const { page, turn, pending, ended } = state
  const now = useNow(60_000)
  const announce = useAnnounce()
  useEffect(() => watchChat(id), [id])

  const running = turn !== null
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) announce(`${botName(item.title)} finished`)
    wasRunning.current = running
  }, [running, announce, item.title])

  // While an answer is live, the stored copy of the same exchange stays out.
  const stored = page?.messages ?? []
  const asked = turn?.text ? stored.findLastIndex((message) => sameText(message, turn)) : -1
  const messages = turn ? stored.filter((message, index) => !message.open && index !== asked) : stored

  const list = useRef<HTMLOListElement | null>(null)
  const end = useRef<HTMLDivElement | null>(null)
  const stick = useRef(true)
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!end.current) return
    const observer = new IntersectionObserver(([entry]) => {
      stick.current = entry?.isIntersecting ?? true
      setAway(!stick.current)
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [])
  const toEnd = () => end.current?.scrollIntoView({ block: 'end' })
  const conversation = page ? (page.conversation ?? 'none') : null
  const shown = useRef<{ conversation: string | null; first: string | undefined; height: number }>({
    conversation: null,
    first: undefined,
    height: 0,
  })
  const first = messages[0]?.id
  useLayoutEffect(() => {
    if (!list.current) return
    const box = scrollerOf(list.current)
    const before = shown.current
    if (before.conversation !== conversation || stick.current) toEnd()
    // Older messages went in above, so what was being read stays where it was.
    else if (before.first !== first) box.scrollTop += box.scrollHeight - before.height
    shown.current = { conversation, first, height: box.scrollHeight }
  }, [conversation, first, messages.length, turn, pending, ended])

  const send = (text: string) => {
    stick.current = true
    void sendToBot(id, text)
  }
  const waiting = pending.some((entry) => !entry.error)
  const empty = messages.length === 0 && !turn && pending.length === 0

  return (
    <section aria-label="Conversation" className="flex flex-1 flex-col bg-inherit">
      <div className="flex flex-1 flex-col justify-end pb-4">
        {!page && !state.error ? <SkeletonRows rows={4} /> : null}
        {state.error ? <ErrorState error={state.error} onRetry={() => reconnect(id)} /> : null}
        {page && empty ? (
          <div className="my-auto flex flex-col items-center gap-3 py-10 text-center text-sm text-ink-soft">
            <Face name={item.title} mood={moodOf(item)} size={72} />
            <p className="max-w-[40ch]">
              {action ? `Say something to ${botName(item.title)}. It remembers this chat.` : 'This bot cannot be asked now.'}
            </p>
          </div>
        ) : null}
        {page?.more ? (
          <div className="flex justify-center pb-4">
            <Button variant="quiet" size="sm" pending={state.loadingOlder} onClick={() => void loadOlder(id)}>
              <History aria-hidden="true" className="size-4" />
              Earlier messages
            </Button>
          </div>
        ) : null}
        <ol ref={list} className="chat-list">
          {messages.map((message, index) => {
            const previous = messages[index - 1]
            const next = messages[index + 1]
            const day = formatDay(message.at, zone, now)
            const newDay = !previous || formatDay(previous.at, zone, now) !== day
            const last =
              !next || next.mine !== message.mine || next.job !== null || next.at - message.at > GROUP_MS || formatDay(next.at, zone, now) !== day
            const joined = !newDay && previous && previous.job === null && previous.mine === message.mine && message.at - previous.at <= GROUP_MS
            return (
              <Fragment key={message.id}>
                {newDay ? (
                  <li className="flex justify-center py-3">
                    <span className="text-xs font-medium text-ink-soft">{day}</span>
                  </li>
                ) : (
                  <li aria-hidden="true" className={joined ? 'h-1' : 'h-3'} />
                )}
                {message.job ? (
                  <Report message={message} zone={zone} />
                ) : (
                  <Message item={item} message={message} last={last} zone={zone} />
                )}
              </Fragment>
            )
          })}
          {turn ? (
            <>
              <li aria-hidden="true" className="h-3" />
              {turn.text ? <Mine text={turn.text} foot={<div className="mt-1"><Time at={turn.at} zone={zone} /></div>} /> : null}
              {turn.text ? <li aria-hidden="true" className="h-3" /> : null}
              <Running item={item} turn={turn} stopping={state.stopping} />
            </>
          ) : null}
          {pending.map((entry) => (
            <Fragment key={entry.key}>
              <li aria-hidden="true" className="h-3" />
              <Waiting id={id} entry={entry} />
            </Fragment>
          ))}
        </ol>
        {!turn && ended && ended.status !== 'done' ? (
          <p role="status" className={`pl-9 pt-2 text-sm ${ended.status === 'failed' ? 'text-danger' : 'text-ink-soft'}`}>
            {ended.status === 'stopped' ? 'This answer was stopped.' : ended.error || 'The bot could not finish.'}
          </p>
        ) : null}
        {state.problem ? (
          <p role="alert" className="pl-9 pt-2 text-sm text-danger">
            {describeError(state.problem)}
          </p>
        ) : null}
      </div>
      {page && !page.open ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 text-sm text-ink-soft">
          This chat belongs to another app, so it can only be read here.
          <Button variant="quiet" size="sm" onClick={() => chooseChat(id, '')}>
            Open the main chat
          </Button>
        </div>
      ) : action?.input ? (
        <div className="chat-dock sticky z-10 -mx-1 bg-inherit px-1 pb-3 pt-2">
          {away ? (
            <IconButton
              label="Go to the latest message"
              onClick={toEnd}
              className="absolute -top-12 right-2 border-line! bg-surface! shadow-overlay"
            >
              <ArrowDown aria-hidden="true" className="size-4" />
            </IconButton>
          ) : null}
          <Composer
            item={item}
            input={action.input}
            placeholder={`Message ${botName(item.title)}`}
            busy={running || waiting || !page}
            stop={running ? { pending: state.stopping, run: () => void stopBot(id) } : null}
            onSend={send}
          />
        </div>
      ) : null}
      <div ref={end} className="h-px" />
    </section>
  )
}
