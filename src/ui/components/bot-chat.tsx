import { useMutation } from '@tanstack/react-query'
import { Check, CircleAlert, Copy, LoaderCircle, SquarePen } from 'lucide-react'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { ActionDto, ChatAsk, ItemDto } from '../../shared/api'
import {
  type ChatPart,
  type ChatTurn,
  answerBot,
  isLive,
  joinRun,
  sendToBot,
  stopBot,
  useTurns,
} from '../lib/bot-chat'
import { formatElapsed, formatInstant, useNow } from '../lib/format'
import { useBotChat } from '../lib/queries'
import { Button, IconButton, Select, TextArea } from './button'
import { Bubble, Composer } from './chat'
import { Face, moodOf } from './face'
import { useAnnounce } from './live-region'
import { Markdown } from './markdown'
import { ErrorState, SkeletonRows, describeError } from './states'

/** The conversation chosen for each bot, kept while the page is open. Empty means the latest. */
const chosenChats = new Map<string, string>()
const newChat = () => `qamra-${crypto.randomUUID()}`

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

function Step({ part, live }: { part: Extract<ChatPart, { kind: 'step' }>; live: boolean }) {
  const Icon = part.state === 'failed' ? CircleAlert : part.state === 'running' && live ? LoaderCircle : Check
  return (
    <span className="flex min-w-0 items-start gap-2 text-sm text-ink-soft">
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-4 shrink-0 ${part.state === 'failed' ? 'text-warn' : Icon === LoaderCircle ? 'animate-spin text-accent' : ''}`}
      />
      <span className="min-w-0 flex-1">
        <span className="text-ink">{toolLabel(part.tool)}</span>
        {part.state === 'failed' ? ' (did not work)' : ''}
        {part.detail ? <span className="block truncate font-mono text-xs" title={part.detail}>{part.detail}</span> : null}
      </span>
    </span>
  )
}

/** While it works, the last step stays in view. Everything else opens on request. */
function Steps({ turn }: { turn: ChatTurn }) {
  const live = isLive(turn)
  const { parts } = turn
  const count = parts.filter((part) => part.kind === 'step').length
  if (count === 0) return null
  const last = parts.findLast((part) => part.kind === 'step')
  const lastNote = parts.findLast((part) => part.kind === 'note')
  return (
    <div className="mb-3">
      {live && lastNote && !turn.reply ? (
        <div className="mb-3">
          <Markdown text={lastNote.text} />
        </div>
      ) : null}
      {live && last?.kind === 'step' && !turn.reply ? <Step part={last} live /> : null}
      <details>
        <summary className="min-h-11 py-3 text-sm text-ink-soft">
          {count === 1 ? '1 step' : `${count} steps`}
        </summary>
        <ol className="space-y-3 border-l border-line pb-1 pl-3">
          {parts.map((part, index) => (
            <li key={index}>
              {part.kind === 'step' ? <Step part={part} live={live} /> : <Markdown text={part.text} />}
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}

/** The bot waits. It asks for a permission or for an answer. */
function Ask({ id, runId, ask }: { id: string; runId: string; ask: ChatAsk }) {
  const field = useId()
  const [text, setText] = useState('')
  const answer = useMutation({
    mutationFn: (value: string) =>
      answerBot(id, runId, { kind: ask.kind, promptId: ask.promptId, generation: ask.generation, answer: value }),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim()) answer.mutate(text.trim())
  }
  if (answer.isSuccess) return <p role="status" className="text-sm text-ink-soft">Answer sent.</p>
  return (
    <section aria-label="The bot needs you" className="my-3 space-y-3 rounded-panel border border-warn p-3.5">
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
  return (
    <IconButton label={copied ? 'Copied' : 'Copy answer'} onClick={() => void copy()} className="-ml-3">
      {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
    </IconButton>
  )
}

function Progress({ turn }: { turn: ChatTurn }) {
  const now = useNow(1_000)
  const word = turn.stopping
    ? 'Stopping'
    : turn.ask
      ? 'Waiting for you'
      : turn.phase === 'sending'
        ? 'Sending'
        : turn.phase === 'queued'
          ? 'Waiting for its turn'
          : turn.reply
            ? 'Writing'
            : turn.parts.length > 0
              ? 'Working'
              : 'Thinking'
  return (
    <p className="mt-2 text-sm text-ink-soft">
      {word}, <span className="tabular-nums">{formatElapsed(now - turn.at)}</span>
    </p>
  )
}

function Turn({ item, turn, zone, onRetry }: { item: ItemDto; turn: ChatTurn; zone: string; onRetry: () => void }) {
  const live = isLive(turn)
  return (
    <>
      <Bubble mine from="You" at={turn.at} zone={zone}>
        <p className="whitespace-pre-wrap break-words text-base">{turn.text}</p>
      </Bubble>
      <li className="flex items-start gap-3">
        <Face name={item.title} mood={moodOf(item)} size={28} busy={live} />
        <div className="min-w-0 max-w-[72ch] flex-1">
          <span className="sr-only">{item.title}: </span>
          <Steps turn={turn} />
          {turn.reply ? <Markdown text={turn.reply} /> : null}
          {turn.ask && turn.runId ? <Ask key={turn.ask.promptId} id={item.id} runId={turn.runId} ask={turn.ask} /> : null}
          {live ? <Progress turn={turn} /> : null}
          {live && turn.error ? <p role="alert" className="text-sm text-danger">{describeError(turn.error)}</p> : null}
          {turn.phase === 'stopped' ? <p className="mt-2 text-sm text-ink-soft">You stopped this answer.</p> : null}
          {turn.phase === 'done' && !turn.reply ? (
            <p className="text-sm text-ink-soft">The bot finished without a text answer.</p>
          ) : null}
          {turn.phase === 'failed' ? (
            <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
              {describeError(turn.error)}
              <Button variant="quiet" size="sm" onClick={onRetry}>
                Try again
              </Button>
            </p>
          ) : null}
          {!live && turn.reply ? <CopyButton text={turn.reply} /> : null}
        </div>
      </li>
    </>
  )
}

/** A lasting conversation with one bot. The answer appears while the bot writes it. */
export function BotChat({ item, action, zone }: { item: ItemDto; action: ActionDto | undefined; zone: string }) {
  const [chosen, setChosen] = useState(() => chosenChats.get(item.id) ?? '')
  const choose = (next: string) => {
    chosenChats.set(item.id, next)
    setChosen(next)
  }
  const query = useBotChat(item.id, chosen)
  const { data, dataUpdatedAt } = query
  const current = chosen || data?.conversation || ''
  const all = useTurns(item.id)
  const announce = useAnnounce()

  useEffect(() => {
    if (data?.running) joinRun(item.id, data.running)
  }, [data, item.id])

  const turns = all.filter((turn, index) => {
    if (turn.conversation !== current) return false
    if (isLive(turn) || turn.runId === null) return true
    // Hermes keeps what ended, but not why a run failed, so the last failure stays.
    return turn.phase === 'failed' ? index === all.length - 1 : (turn.endedAt ?? 0) > dataUpdatedAt
  })
  // Hermes may already list a message whose answer is still drawn from the stream.
  const first = turns.find((turn) => turn.runId !== null)
  const stored = data?.messages ?? []
  const cut = first
    ? stored.findLastIndex((row) => row.mine && row.text.trim() === first.text.trim() && (row.at ?? 0) > first.at - 120_000)
    : -1
  const messages = cut === -1 ? stored : stored.slice(0, cut)

  const running = all.find(isLive)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) announce('The bot finished')
    wasRunning.current = running !== undefined
  }, [running, announce])

  const end = useRef<HTMLDivElement | null>(null)
  const seen = useRef('')
  const last = turns.at(-1)
  const progress = `${current}:${messages.length}:${turns.length}:${last?.parts.length ?? 0}:${last?.reply.length ?? 0}:${last?.ask?.promptId ?? ''}`
  useEffect(() => {
    if (messages.length + turns.length === 0) return
    const box = end.current?.getBoundingClientRect()
    const fresh = seen.current.split(':', 3).join() !== progress.split(':', 3).join()
    seen.current = progress
    // Follow the words as they arrive, but let go once the reader scrolls up.
    if (fresh || (box && box.top < window.innerHeight + 160)) end.current?.scrollIntoView({ block: 'end' })
  }, [progress, messages.length, turns.length])

  const send = (text: string) => {
    const conversation = current || newChat()
    if (!current) choose(conversation)
    void sendToBot(item.id, conversation, text)
  }
  const retry = (turn: ChatTurn) =>
    // A run that failed needs a new ID. One that may never have arrived keeps its own.
    void sendToBot(item.id, turn.conversation, turn.text, turn.runId === null ? turn.key : undefined)

  const chats = data?.conversations ?? []
  const listed = chats.some((chat) => chat.id === current)
  const empty = messages.length === 0 && turns.length === 0

  return (
    <section aria-label="Conversation" className="flex flex-1 flex-col bg-inherit">
      <div className="flex-1 pb-6">
        {chats.length > 0 ? (
          <div className="flex items-center gap-2 pb-5">
            <Select aria-label="Chat" value={current} onChange={(event) => choose(event.target.value)}>
              {listed ? null : <option value={current}>New chat</option>}
              {chats.map((chat) => (
                <option key={chat.id} value={chat.id}>
                  {chat.title ?? 'Chat'}, {formatInstant(chat.at, zone)}
                </option>
              ))}
            </Select>
            <Button variant="quiet" size="sm" disabled={!listed && empty} onClick={() => choose(newChat())} className="shrink-0">
              <SquarePen aria-hidden="true" className="size-4" />
              New chat
            </Button>
          </div>
        ) : null}
        {query.isPending && turns.length === 0 ? <SkeletonRows rows={3} /> : null}
        {query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : null}
        {empty && query.isSuccess ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-ink-soft">
            <Face name={item.title} mood={moodOf(item)} size={72} />
            <p className="max-w-[40ch]">
              {action ? 'Ask something. The bot remembers this chat, and Hermes keeps it.' : 'This bot cannot be asked now.'}
            </p>
          </div>
        ) : null}
        <ol className="space-y-5">
          {messages.map((message, index) => (
            <Bubble key={`${index}:${message.at ?? ''}`} mine={message.mine} from={message.mine ? 'You' : item.title} at={message.at} zone={zone}>
              {message.mine ? (
                <p className="whitespace-pre-wrap break-words text-base">{message.text}</p>
              ) : (
                <Markdown text={message.text} />
              )}
              {message.cut ? <p className="mt-1 text-xs text-ink-soft">Shortened. The rest is in Hermes.</p> : null}
            </Bubble>
          ))}
          {turns.map((turn) => (
            <Turn key={turn.key} item={item} turn={turn} zone={zone} onRetry={() => retry(turn)} />
          ))}
        </ol>
      </div>
      {action?.input ? (
        <div className="chat-dock sticky z-10 -mx-1 bg-inherit px-1 pb-3 pt-2">
          <Composer
            item={item}
            input={action.input}
            placeholder="Ask this bot"
            busy={running !== undefined || (!current && !query.isSuccess)}
            stop={running?.runId ? { pending: running.stopping, run: () => void stopBot(item.id, running) } : null}
            onSend={send}
          />
        </div>
      ) : null}
      <div ref={end} />
    </section>
  )
}
