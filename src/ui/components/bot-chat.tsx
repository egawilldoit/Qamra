import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Ellipsis,
  FileText,
  LoaderCircle,
  MessagesSquare,
  Pencil,
  Pin,
  SquarePen,
  X,
} from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import {
  type DragEvent,
  type FormEvent,
  Fragment,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ActionDto, ChatAsk, ChatChange, ChatMessage, ChatStep, ChatSummary, ItemDto, LiveTurn } from '../../shared/api'
import {
  type BotChatState,
  type Pending,
  answerBot,
  chatKey,
  dropPending,
  endJump,
  filesPath,
  imagePath,
  loadOlder,
  manageChat,
  newChatId,
  reconnect,
  sameText,
  sendToBot,
  setShow,
  stopBot,
  useBotBusy,
  useBotChat,
  useChatBusy,
  watchChat,
} from '../lib/bot-chat'
import { type DraftFile, addFiles, fillDraft } from '../lib/drafts'
import { formatClock, formatDay, formatElapsed, formatInstant, useNow } from '../lib/format'
import { markChatSeen, useUnread } from '../lib/queries'
import { type Search, useAppSearch } from '../lib/search'
import { Button, IconButton, TextArea } from './button'
import { Composer, splitReport } from './chat'
import { Queue } from './chat-queue'
import { Face, MOOD_LABEL, botName, moodOf } from './face'
import { useAnnounce } from './live-region'
import { Markdown } from './markdown'
import { NewDot } from './new-dot'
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
      <summary className="px-1 py-1.5 text-xs text-ink-soft hover:text-ink">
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
    <section aria-label="The bot needs you" className="space-y-3 rounded-[20px] border border-warn bg-bubble p-4">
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
  const label = copied ? 'Copied' : 'Copy'
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
      className="inline-flex size-7 items-center justify-center rounded-chip text-ink-soft hover:bg-line/35 hover:text-ink"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button>
  )
}

/** Where a bubble sits in a run of bubbles from the same side. The inner corners are tighter. */
type Place = { first: boolean; last: boolean }
const ALONE: Place = { first: true, last: true }

function Bubble({ mine, place = ALONE, tools, keepTools = false, children }: {
  mine: boolean
  place?: Place
  tools?: ReactNode
  /** Touch screens cannot point at a message, so only the last answer shows its tools there. */
  keepTools?: boolean
  children: ReactNode
}) {
  const corners = mine
    ? `${place.first ? '' : 'rounded-tr-[6px]'} ${place.last ? '' : 'rounded-br-[6px]'}`
    : `${place.first ? '' : 'rounded-tl-[6px]'} ${place.last ? '' : 'rounded-bl-[6px]'}`
  return (
    <div className={`chat-row flex items-end gap-1.5 ${mine ? 'flex-row-reverse' : ''}`}>
      <div
        className={`min-w-0 max-w-[min(85%,36rem)] rounded-[20px] px-4 py-2.5 ${corners} ${mine ? 'bg-accent-soft' : 'chat-bubble bg-bubble'}`}
      >
        {children}
      </div>
      {tools ? (
        <div className="chat-tools flex shrink-0 items-center gap-1 pb-1.5" data-keep={keepTools || undefined}>
          {tools}
        </div>
      ) : null}
    </div>
  )
}

function Tools({ text, at, zone }: { text: string; at: number; zone: string }) {
  return (
    <>
      <CopyButton text={text} />
      <time dateTime={new Date(at).toISOString()} title={formatInstant(at, zone)} className="text-xs tabular-nums text-ink-soft">
        {formatClock(at, zone)}
      </time>
    </>
  )
}

/** The height is fixed, so nothing moves when an image arrives. */
function Images({ id, message, count }: { id: string; message: string; count: number }) {
  const [gone, setGone] = useState<number[]>([])
  return (
    <ul className="mb-1.5 mt-1 flex flex-wrap gap-1.5">
      {Array.from({ length: Math.min(count, 20) }, (_, n) => (
        <li key={n} className="min-w-0">
          {gone.includes(n) ? (
            <span className="text-sm text-ink-soft">Hermes no longer has this image.</span>
          ) : (
            <a href={imagePath(id, message, n)} target="_blank" rel="noreferrer" className="block">
              <img
                src={imagePath(id, message, n)}
                alt={count === 1 ? 'Image in this message' : `Image ${n + 1} of ${count} in this message`}
                loading="lazy"
                decoding="async"
                onError={() => setGone((all) => [...all, n])}
                className={`${count === 1 ? 'h-56' : 'h-28'} min-w-16 max-w-full rounded-control bg-line/35 object-cover`}
              />
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

const LONG_REPORT = 900

function Mine({ text, files = [], images, place, tools }: {
  text: string
  files?: string[]
  images?: ReactNode
  place?: Place
  tools?: ReactNode
}) {
  const { text: own, report } = splitReport(text)
  const names = [...(report ? [report] : []), ...files]
  return (
    <Bubble mine place={place} tools={tools}>
      <span className="sr-only">You: </span>
      {images}
      {names.map((name, index) => (
        <p key={index} className="mb-1 flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-soft">
          {report && index === 0 ? (
            <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.9} />
          ) : (
            <FileText aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.9} />
          )}
          <span className="truncate">{name}</span>
        </p>
      ))}
      {own ? <p className="whitespace-pre-wrap break-words text-base">{own}</p> : null}
    </Bubble>
  )
}

/** More than this and the older words stay under the steps. */
const NOTES = 4
/** What the bot said on the way to its answer, each as a message of its own. */
const notesOf = (parts: ChatStep[]) =>
  parts.flatMap((part) => (part.kind === 'note' && part.text.trim() ? [part.text.trim()] : [])).slice(-NOTES)

function Answer({ id, item, message, place, newest, lit, canAsk, zone }: {
  id: string
  item: ItemDto
  message: ChatMessage
  place: Place
  newest: boolean
  lit: boolean
  canAsk: boolean
  zone: string
}) {
  // An older job report shows its beginning, so the talk around it stays in reach.
  const long = message.job !== null && !newest && message.text.length > LONG_REPORT
  const [open, setOpen] = useState(false)
  // The words that were searched for may be in the hidden part.
  if (lit && !open) setOpen(true)
  const body = useId()
  const images = message.images ?? 0
  const notes = notesOf(message.steps)
  // Work without an answer carries its last words as text too.
  const before = notes.at(-1) === message.text.trim() ? notes.slice(0, -1) : notes
  const worked = message.steps.some((part) => part.kind === 'step')
  return (
    <div className="space-y-1">
      <span className="sr-only">{botName(item.title)}: </span>
      {before.map((note, index) => (
        <Bubble key={index} mine={false} place={{ first: place.first && index === 0, last: false }}>
          <Markdown text={note} />
        </Bubble>
      ))}
      {worked ? <Steps parts={message.steps} /> : null}
      <Bubble
        mine={false}
        place={{ first: place.first && before.length === 0, last: place.last }}
        keepTools={newest}
        tools={message.text ? <Tools text={message.text} at={message.at} zone={zone} /> : null}
      >
        {message.job ? (
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-soft">
            <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.9} />
            <span className="truncate">{message.job}</span>
          </p>
        ) : null}
        <div id={body} className={long && !open ? 'chat-clamp' : undefined}>
          {images > 0 ? <Images id={id} message={message.id} count={images} /> : null}
          {message.text ? (
            <Markdown text={message.text} />
          ) : images > 0 ? null : (
            <p className="text-sm text-ink-soft">No final answer.</p>
          )}
        </div>
        {long || (message.job !== null && canAsk) ? (
          <p className="mt-1 flex flex-wrap gap-x-4">
            {long ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={body}
                onClick={() => setOpen(!open)}
                className="min-h-8 text-sm font-medium text-accent hover:underline"
              >
                {open ? 'Show less' : 'Show all'}
              </button>
            ) : null}
            {message.job !== null && canAsk ? (
              <button
                type="button"
                onClick={() => fillDraft(id, { about: { job: message.job ?? '', at: message.at, text: message.text } })}
                className="min-h-8 text-sm font-medium text-accent hover:underline"
              >
                Ask about this
              </button>
            ) : null}
          </p>
        ) : null}
        {message.cut && (!long || open) ? <p className="mt-1 text-xs text-ink-soft">Shortened. The rest is in Hermes.</p> : null}
      </Bubble>
    </div>
  )
}

/** Drawn again only when it changes, however fast an answer grows below it. */
const Row = memo(function Row({ id, item, message, first, last, newest, lit, canAsk, zone }: {
  id: string
  item: ItemDto
  message: ChatMessage
  first: boolean
  last: boolean
  newest: boolean
  lit: boolean
  canAsk: boolean
  zone: string
}) {
  const place = { first, last }
  if (!message.mine) {
    return <Answer id={id} item={item} message={message} place={place} newest={newest} lit={lit} canAsk={canAsk} zone={zone} />
  }
  return (
    <Mine
      text={message.text}
      files={message.files}
      images={message.images ? <Images id={id} message={message.id} count={message.images} /> : null}
      place={place}
      tools={<Tools text={splitReport(message.text).text} at={message.at} zone={zone} />}
    />
  )
})

function Progress({ turn, stopping }: { turn: LiveTurn; stopping: boolean }) {
  const now = useNow(1_000)
  const last = turn.parts.at(-1)
  const running = last?.kind === 'step' && last.state === 'running' ? last : null
  const word = stopping
    ? 'Stopping'
    : turn.ask
      ? 'Waiting for you'
      : turn.reply
        ? 'Writing'
        : running
          ? toolLabel(running.tool)
          : turn.parts.length > 0
            ? 'Working'
            : 'Thinking'
  return (
    <p className="flex min-w-0 items-center gap-1.5 px-1 pt-1 text-xs text-ink-soft">
      <span className="shrink-0">{word}</span>
      {running?.detail && !stopping && !turn.reply ? <span className="min-w-0 truncate font-mono">{running.detail}</span> : null}
      <span className="shrink-0 tabular-nums">{formatElapsed(Math.max(0, now - turn.at))}</span>
    </p>
  )
}

function Running({ id, item, turn, stopping }: { id: string; item: ItemDto; turn: LiveTurn; stopping: boolean }) {
  const notes = notesOf(turn.parts)
  return (
    <div className="space-y-1">
      <span className="sr-only">{botName(item.title)}: </span>
      {notes.map((note, index) => (
        <Bubble key={index} mine={false} place={{ first: index === 0, last: false }}>
          <Markdown text={note} />
        </Bubble>
      ))}
      {turn.parts.some((part) => part.kind === 'step') ? <Steps parts={turn.parts} /> : null}
      {turn.reply || !turn.ask ? (
        <Bubble mine={false} place={{ first: notes.length === 0, last: true }}>
          {turn.reply ? (
            <Markdown text={turn.reply} />
          ) : (
            <span aria-hidden="true" className="chat-dots">
              <i />
              <i />
              <i />
            </span>
          )}
        </Bubble>
      ) : null}
      {turn.ask ? (
        <div className="max-w-[36rem]">
          <Ask key={turn.ask.promptId} id={id} ask={turn.ask} />
        </div>
      ) : null}
      <Progress turn={turn} stopping={stopping} />
    </div>
  )
}

function Waiting({ id, entry }: { id: string; entry: Pending }) {
  return (
    <>
      <Mine
        text={entry.text}
        files={entry.files.filter((file) => !file.preview).map((file) => file.name)}
        images={
          entry.files.some((file) => file.preview) ? (
            <span className="mb-1.5 mt-1 flex flex-wrap gap-1.5">
              {entry.files.map((file) =>
                file.preview ? (
                  <img key={file.key} src={file.preview} alt={file.name} className="h-28 min-w-16 max-w-full rounded-control object-cover" />
                ) : null,
              )}
            </span>
          ) : null
        }
      />
      {entry.error ? (
        <div role="alert" className="mt-2 flex flex-wrap items-center justify-end gap-2 text-sm text-danger">
          {describeError(entry.error)}
          {/* The same key again, so Hermes does not run it twice if it did arrive. */}
          <Button variant="quiet" size="sm" onClick={() => sendToBot(id, entry.text, entry.files, entry.key)}>
            Try again
          </Button>
          <Button variant="quiet" size="sm" onClick={() => dropPending(id, entry.key)}>
            Remove
          </Button>
        </div>
      ) : (
        <p role="status" className="mt-1 px-1 text-right text-xs text-ink-soft">
          {entry.submission ? 'Sent' : 'Sending'}
        </p>
      )}
    </>
  )
}

const chatTitle = (chat: ChatSummary) => (chat.main ? 'Main chat' : (chat.title ?? 'Untitled chat'))
/** How a chat is named to the server and in the read marks. */
const nameOf = (chat: ChatSummary) => (chat.main ? '' : chat.id)

const RECENT_MS = 86_400_000
/** One question that nobody came back to, often from a script. A recent one may still become a talk. */
const isSingle = (chat: ChatSummary) =>
  !chat.main && !chat.pinned && !chat.archived && chat.asked <= 1 && !chat.id.startsWith('qamra-') && chat.at < Date.now() - RECENT_MS

const MENU_ROW =
  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-sm outline-none data-[highlighted]:bg-line/45'

/** Opens a chat next to the main one, or closes it when the conversation is empty. */
export function useOpenChat(itemId: string): (conversation: string) => void {
  const navigate = useNavigate()
  const { chat } = useAppSearch()
  return useCallback(
    (conversation) => {
      void navigate({
        to: '.',
        search: ({ chat: _closed, ...rest }: Search) => (conversation ? { ...rest, chat: chatKey(itemId, conversation) } : rest),
        // Back closes the chat. Going from one to another does not pile up.
        replace: chat !== undefined || !conversation,
        resetScroll: false,
      })
    },
    [navigate, itemId, chat],
  )
}

function ChatRow({ itemId, chat, shown, fresh, zone, onOpen }: {
  itemId: string
  chat: ChatSummary
  shown: boolean
  fresh: boolean
  zone: string
  onOpen: () => void
}) {
  const busy = useChatBusy(chatKey(itemId, nameOf(chat)))
  return (
    <DropdownMenu.Item className={MENU_ROW} onSelect={onOpen}>
      <Check aria-hidden="true" className={`size-4 shrink-0 ${shown ? 'text-accent' : 'invisible'}`} />
      <span className={`min-w-0 flex-1 truncate ${fresh ? 'font-semibold' : ''}`}>{chatTitle(chat)}</span>
      {shown ? <span className="sr-only">Open</span> : null}
      {chat.pinned ? (
        <>
          <span className="sr-only">Pinned</span>
          <Pin aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" />
        </>
      ) : null}
      {fresh ? (
        <>
          <span className="sr-only">New messages</span>
          <NewDot />
        </>
      ) : null}
      <span className={`shrink-0 text-xs ${busy ? 'text-accent' : 'text-ink-soft'}`}>
        {busy ? 'Answering' : formatDay(chat.at, zone, Date.now())}
      </span>
    </DropdownMenu.Item>
  )
}

/** Chats that are seldom looked for, behind one row. */
function Fold({ label, count, fresh, open, onToggle, children }: {
  label: string
  count: number
  fresh: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <>
      <DropdownMenu.Separator className="my-1.5 h-px bg-line" />
      <DropdownMenu.Item
        className={`${MENU_ROW} text-ink-soft`}
        aria-expanded={open}
        onSelect={(event) => {
          event.preventDefault()
          onToggle()
        }}
      >
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 transition-transform duration-[160ms] ease-out ${open ? '' : '-rotate-90'}`}
        />
        <span className="flex-1">{label}</span>
        {!open && fresh ? (
          <>
            <span className="sr-only">New messages</span>
            <NewDot />
          </>
        ) : null}
        <span className="text-xs tabular-nums">{count}</span>
      </DropdownMenu.Item>
      {open ? children : null}
    </>
  )
}

/** Every chat of the bot. `shown` holds the names of those on screen. */
function ChatList({ item, chats, shown, zone, align, children }: {
  item: ItemDto
  chats: ChatSummary[]
  shown: string[]
  zone: string
  align: 'center' | 'start'
  children: ReactNode
}) {
  const { unread } = useUnread(item.id)
  const open = useOpenChat(item.id)
  const choose = (conversation: string) => {
    chose.current = conversation !== ''
    open(conversation)
  }
  const singles = chats.filter(isSingle)
  const archived = chats.filter((chat) => chat.archived)
  const others = chats.filter((chat) => !chat.main && !chat.archived && !isSingle(chat))
  const main = chats.filter((chat) => chat.main)
  const isShown = (chat: ChatSummary) => shown.includes(nameOf(chat))
  const isNew = (chat: ChatSummary) => !isShown(chat) && !chat.archived && unread(nameOf(chat), chat.spoke)
  const [opened, setOpened] = useState<{ singles?: boolean; archived?: boolean }>({})
  const chose = useRef(false)
  const row = (chat: ChatSummary) => (
    <ChatRow
      key={chat.id}
      itemId={item.id}
      chat={chat}
      shown={isShown(chat)}
      fresh={isNew(chat)}
      zone={zone}
      onOpen={() => choose(nameOf(chat))}
    />
  )
  return (
    <DropdownMenu.Root modal={false} onOpenChange={(next) => (next ? undefined : setOpened({}))}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          collisionPadding={12}
          onCloseAutoFocus={(event) => {
            // The chat that just opened has the focus in its message box.
            if (chose.current) event.preventDefault()
            chose.current = false
          }}
          className="z-40 max-h-[min(30rem,70dvh)] w-[min(24rem,calc(100vw_-_1.5rem))] overflow-y-auto rounded-panel border border-line bg-surface p-1.5 text-ink shadow-overlay"
        >
          <DropdownMenu.Item className={MENU_ROW} onSelect={() => choose(newChatId())}>
            <SquarePen aria-hidden="true" className="size-4 shrink-0" />
            New chat
          </DropdownMenu.Item>
          {main.length > 0 ? <DropdownMenu.Separator className="my-1.5 h-px bg-line" /> : null}
          {main.map(row)}
          {others.length > 0 ? (
            <DropdownMenu.Group>
              <DropdownMenu.Label className="px-2.5 pb-1 pt-3 text-xs font-medium text-ink-soft">Other chats</DropdownMenu.Label>
              {others.map(row)}
            </DropdownMenu.Group>
          ) : null}
          {singles.length > 0 ? (
            <Fold
              label="Single requests"
              count={singles.length}
              fresh={singles.some(isNew)}
              open={opened.singles ?? singles.some(isShown)}
              onToggle={() => setOpened({ ...opened, singles: !(opened.singles ?? singles.some(isShown)) })}
            >
              {singles.map(row)}
            </Fold>
          ) : null}
          {archived.length > 0 ? (
            <Fold
              label="Archived"
              count={archived.length}
              fresh={false}
              open={opened.archived ?? archived.some(isShown)}
              onToggle={() => setOpened({ ...opened, archived: !(opened.archived ?? archived.some(isShown)) })}
            >
              {archived.map(row)}
            </Fold>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** The bot's name over its main chat, with the list of its chats. */
export function ChatMenu({ item, side, zone }: { item: ItemDto; side: string | null; zone: string }) {
  const { page, link } = useBotChat(chatKey(item.id))
  const { unread } = useUnread(item.id)
  const busy = useBotBusy(item.id)
  const chats = page?.chats ?? []
  const mood = moodOf(item)
  const shown = side ? ['', side] : ['']
  const count = chats.filter((chat) => !chat.archived).length
  const fresh = chats.some((chat) => !chat.archived && !shown.includes(nameOf(chat)) && unread(nameOf(chat), chat.spoke))
  const under = link === 'connecting' ? 'Connecting' : link === 'lost' ? 'Reconnecting' : side ? 'Main chat' : null
  return (
    <ChatList item={item} chats={chats} shown={shown} zone={zone} align="center">
      <button
        type="button"
        className="chat-float inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full py-1.5 pl-2 pr-1.5 text-left"
      >
        <Face name={item.title} mood={mood} size={28} busy={busy} />
        <span className="min-w-0">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-base font-semibold" title={item.title}>
              {botName(item.title)}
            </span>
            {mood === 'awake' ? null : <span className="shrink-0 text-xs text-warn">{MOOD_LABEL[mood]}</span>}
          </span>
          {under ? <span className="block truncate text-xs text-ink-soft">{under}</span> : null}
        </span>
        <span className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full bg-line/50 px-2.5 text-xs font-medium">
          <MessagesSquare aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
          <span className="chat-word">Chats</span>
          {count > 0 ? <span className="tabular-nums">{count}</span> : null}
          {fresh ? (
            <>
              <span className="sr-only">New messages in another chat</span>
              <NewDot />
            </>
          ) : null}
          <ChevronDown aria-hidden="true" className="size-3.5 text-ink-soft" />
        </span>
      </button>
    </ChatList>
  )
}

const summaryOf = (state: BotChatState, conversation: string) =>
  state.page?.chats.find((chat) => (conversation ? chat.id === conversation : chat.main))

function Rename({ id, title, onDone }: { id: string; title: string; onDone: () => void }) {
  const [text, setText] = useState(title)
  const save = useMutation({ mutationFn: () => manageChat(id, { title: text.trim() }), onSuccess: onDone })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim() || text.trim() === title) onDone()
    else save.mutate()
  }
  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // Escape also closes the chat, and here it only ends the change.
        event.preventDefault()
        onDone()
      }}
      className="min-w-0 flex-1 py-0.5"
    >
      <div className="flex items-center gap-1">
        <input
          autoFocus
          value={text}
          maxLength={100}
          aria-label="Name of this chat"
          aria-invalid={save.isError || undefined}
          disabled={save.isPending}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setText(event.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-control border border-line bg-transparent px-2.5 text-sm outline-none focus:border-accent"
        />
        <IconButton label="Save the name" type="submit" pending={save.isPending}>
          <Check aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
      {save.isError ? (
        <p role="alert" className="px-1 pt-1 text-xs text-danger">
          {describeError(save.error)}
        </p>
      ) : null}
    </form>
  )
}

/** Rename, pin and archive. The main chat has none of these, because Hermes finds it by its name. */
function ChatOptions({ id, chat, onRename }: { id: string; chat: ChatSummary; onRename: () => void }) {
  const change = useMutation({ mutationFn: (next: ChatChange) => manageChat(id, next) })
  const renaming = useRef(false)
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <IconButton label="Chat options" pending={change.isPending}>
            <Ellipsis aria-hidden="true" className="size-[18px]" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            collisionPadding={12}
            onCloseAutoFocus={(event) => {
              // The name field has the focus now.
              if (renaming.current) event.preventDefault()
              renaming.current = false
            }}
            className="z-40 min-w-44 rounded-panel border border-line bg-surface p-1.5 text-ink shadow-overlay"
          >
            <DropdownMenu.Item
              className={MENU_ROW}
              onSelect={() => {
                renaming.current = true
                onRename()
              }}
            >
              <Pencil aria-hidden="true" className="size-4" />
              Rename
            </DropdownMenu.Item>
            {chat.archived ? null : (
              <DropdownMenu.Item className={MENU_ROW} onSelect={() => change.mutate({ pinned: !chat.pinned })}>
                <Pin aria-hidden="true" className={`size-4 ${chat.pinned ? 'fill-current' : ''}`} />
                {chat.pinned ? 'Unpin' : 'Pin'}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item className={MENU_ROW} onSelect={() => change.mutate({ archived: !chat.archived })}>
              {chat.archived ? <ArchiveRestore aria-hidden="true" className="size-4" /> : <Archive aria-hidden="true" className="size-4" />}
              {chat.archived ? 'Restore' : 'Archive'}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {change.isError ? (
        <p role="alert" className="order-last w-full px-2 pb-1 text-xs text-danger">
          {describeError(change.error)}
        </p>
      ) : null}
    </>
  )
}

/** Another chat of the bot: beside the main one where there is room, else in its place. */
export function SideChat({ item, conversation, beside, action, zone }: {
  item: ItemDto
  conversation: string
  beside: boolean
  action: ActionDto | undefined
  zone: string
}) {
  const state = useBotChat(chatKey(item.id, conversation))
  const busy = useChatBusy(chatKey(item.id, conversation))
  const open = useOpenChat(item.id)
  const chat = summaryOf(state, conversation)
  const [renaming, setRenaming] = useState(false)
  const title = chat ? chatTitle(chat) : 'New chat'
  const under =
    state.link === 'lost'
      ? 'Reconnecting'
      : busy
        ? 'Answering'
        : chat
          ? `${botName(item.title)}, ${formatDay(chat.at, zone, Date.now())}`
          : botName(item.title)
  const body = (
    <>
      <header className="side-head z-10 flex flex-wrap items-center gap-1 border-b border-line py-1.5">
        {beside ? null : (
          <IconButton label="Back to the main chat" onClick={() => open('')}>
            <ArrowLeft aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
          </IconButton>
        )}
        <h2 className="sr-only">{title}</h2>
        {renaming && chat ? (
          <Rename id={chatKey(item.id, conversation)} title={chatTitle(chat)} onDone={() => setRenaming(false)} />
        ) : (
          <ChatList
            item={item}
            chats={state.page?.chats ?? []}
            shown={beside ? ['', conversation] : [conversation]}
            zone={zone}
            align="start"
          >
            <button
              type="button"
              title={title}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-control px-2 text-left hover:bg-line/35"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{title}</span>
                <span className={`block truncate text-xs ${busy ? 'text-accent' : 'text-ink-soft'}`}>{under}</span>
              </span>
              <span className="sr-only">Choose another chat</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" />
            </button>
          </ChatList>
        )}
        {chat && !chat.main && !renaming ? (
          <ChatOptions id={chatKey(item.id, conversation)} chat={chat} onRename={() => setRenaming(true)} />
        ) : null}
        {beside ? (
          <IconButton label="Close this chat" onClick={() => open('')}>
            <X aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </IconButton>
        ) : null}
      </header>
      <BotChat key={conversation} item={item} conversation={conversation} action={action} zone={zone} focus labelled />
    </>
  )
  if (!beside) return <article className="chat-page flex min-h-full flex-1 flex-col">{body}</article>
  return (
    <aside
      aria-label={`Chat: ${title}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.preventDefault()
        open('')
      }}
      className="sticky top-16 h-[calc(100dvh_-_5rem)] w-[380px] shrink-0 self-start overflow-y-auto rounded-panel border border-line bg-surface min-[1360px]:w-[460px]"
    >
      <div className="chat-page flex min-h-full flex-col px-3">{body}</div>
    </aside>
  )
}

/** What is on screen counts as read, as long as the owner can see the page. */
function useMarkSeen(id: string, chat: ChatSummary | undefined) {
  const { ready, unread } = useUnread(id)
  const visible = useSyncExternalStore(subscribeVisible, () => document.visibilityState === 'visible')
  const name = chat ? nameOf(chat) : null
  const spoke = chat?.spoke ?? 0
  const due = ready && visible && name !== null && unread(name, spoke)
  useEffect(() => {
    if (due && name !== null) markChatSeen(id, name, spoke)
  }, [due, id, name, spoke])
}

function subscribeVisible(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

function scrollerOf(element: Element): Element {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at !== document.body && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  }
  return document.scrollingElement ?? document.documentElement
}

/** Messages closer than this stand together. After a longer pause the time is shown. */
const GROUP_MS = 5 * 60_000
const PAUSE_MS = 45 * 60_000

/** One bot chat, live from Hermes: what was said anywhere, and the answer while it is written. */
export function BotChat({ item, conversation: name = '', action, zone, focus = false, labelled = false, notice }: {
  item: ItemDto
  /** Empty is the main chat. Everything sent from here goes to this one. */
  conversation?: string
  action: ActionDto | undefined
  zone: string
  focus?: boolean
  /** Says over the message box which chat it writes to. */
  labelled?: boolean
  /** Why the bot needs its owner. It stands where the reader is, at the end. */
  notice?: ReactNode
}) {
  const id = chatKey(item.id, name)
  const state = useBotChat(id)
  const chat = summaryOf(state, name)
  const target = name ? (chat ? chatTitle(chat) : 'New chat') : 'Main chat'
  const { page, turn, pending, ended, show, jump } = state
  const now = useNow(60_000)
  const announce = useAnnounce()
  useEffect(() => watchChat(id), [id])
  useMarkSeen(item.id, chat)

  const running = turn !== null
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) announce(`${botName(item.title)} finished in ${target}`)
    wasRunning.current = running
  }, [running, announce, item.title, target])

  // While an answer is live, its unfinished stored copy stays out.
  const stored = page?.messages ?? []
  const talks = show !== 'reports'
  const messages = stored.filter(
    (message) => !(turn && message.open) && (show === 'all' || (message.job !== null) === (show === 'reports')),
  )
  // The question stands above its answer until the stored one is there, which also has the images.
  const asks =
    turn !== null && (turn.text !== '' || turn.files.length > 0) &&
    !stored.some((message) => sameText(message, turn) && (turn.text !== '' || message.at >= turn.at - 60_000))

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
  // Only its own scroller moves, so a chat beside this one stays where it is.
  const toEnd = () => {
    if (!list.current) return
    const box = scrollerOf(list.current)
    box.scrollTop = box.scrollHeight
  }
  // A chat that opens beside this one makes it narrower and its text longer.
  useEffect(() => {
    if (!list.current) return
    let width = list.current.clientWidth
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? width
      if (Math.abs(next - width) < 1) return
      width = next
      if (stick.current) toEnd()
    })
    observer.observe(list.current)
    return () => observer.disconnect()
  }, [])
  const conversation = page ? `${page.conversation ?? 'none'} ${show}` : null
  const shown = useRef<{ conversation: string | null; first: string | undefined; height: number }>({
    conversation: null,
    first: undefined,
    height: 0,
  })
  const firstReport = messages.findIndex((message) => message.job)
  const first = `${messages[0]?.id} ${messages[firstReport]?.id}`
  useLayoutEffect(() => {
    if (!list.current) return
    const box = scrollerOf(list.current)
    const before = shown.current
    if (before.conversation !== conversation || stick.current) toEnd()
    // Older messages went in above, so what was being read stays where it was.
    else if (before.first !== first) box.scrollTop += box.scrollHeight - before.height
    shown.current = { conversation, first, height: box.scrollHeight }
  }, [conversation, first, messages.length, turn, pending, ended])

  // After the effect above, so a found message wins over the end of the chat.
  const [lit, setLit] = useState<string | null>(null)
  const found = jump?.ready ? jump.id : null
  useLayoutEffect(() => {
    if (!found || !list.current) return
    const row = list.current.querySelector(`[data-id="${CSS.escape(found)}"]`)
    if (row) {
      stick.current = false
      row.scrollIntoView({ block: 'center' })
      setLit(found)
      announce('Message found')
    }
    endJump(id)
  }, [found, id, announce])
  useEffect(() => {
    if (!lit) return
    const timer = setTimeout(() => setLit(null), 3_000)
    return () => clearTimeout(timer)
  }, [lit])

  const send = (text: string, files: DraftFile[]) => {
    stick.current = true
    setShow(id, 'all')
    sendToBot(id, text, files)
  }
  const [over, setOver] = useState(false)
  const writes = page?.open === true && action?.input !== undefined
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!writes || !event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setOver(true)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (event: DragEvent) => {
      setOver(false)
      if (!writes || event.dataTransfer.files.length === 0) return
      event.preventDefault()
      addFiles(id, filesPath(id), [...event.dataTransfer.files])
    },
  }
  const openChat = useOpenChat(item.id)
  const restore = useMutation({ mutationFn: () => manageChat(id, { archived: false }) })
  // What was sent while the bot was busy stands with the messages that wait.
  const arriving = pending.filter((entry) => entry.late && !entry.error)
  const sent = pending.filter((entry) => !arriving.includes(entry))
  const empty = messages.length === 0 && !turn && pending.length === 0

  return (
    <section aria-label={target} className="flex flex-1 flex-col" {...drop}>
      <div className="flex flex-1 flex-col justify-end pb-5 pt-2">
        {!page && !state.error ? <SkeletonRows rows={4} /> : null}
        {state.error ? <ErrorState error={state.error} onRetry={() => reconnect(id)} /> : null}
        {page && empty && show === 'reports' ? (
          <p className="my-auto py-10 text-center text-sm text-ink-soft">No job reports yet.</p>
        ) : page && empty ? (
          <div className="my-auto flex flex-col items-center gap-3 py-10 text-center text-sm text-ink-soft">
            <Face name={item.title} mood={moodOf(item)} size={72} />
            <p className="max-w-[40ch]">
              {action ? `Say something to ${botName(item.title)}. It remembers this chat.` : 'This bot cannot be asked now.'}
            </p>
          </div>
        ) : null}
        {page?.more && talks ? (
          <div className="flex justify-center pb-4">
            <Button variant="quiet" size="sm" pending={state.loadingOlder === 'messages'} onClick={() => void loadOlder(id)}>
              Earlier messages
            </Button>
          </div>
        ) : null}
        <ol ref={list} className="chat-list">
          {messages.map((message, index) => {
            const previous = messages[index - 1]
            const next = messages[index + 1]
            const day = formatDay(message.at, zone, now)
            const pause = !previous || message.at - previous.at > PAUSE_MS || formatDay(previous.at, zone, now) !== day
            const joins = (a: ChatMessage | undefined, b: ChatMessage | undefined) =>
              !!a && !!b && a.mine === b.mine && !a.job && !b.job && b.at - a.at <= GROUP_MS
            const place = { first: pause || !joins(previous, message), last: !joins(message, next) }
            return (
              <Fragment key={message.id}>
                {index === firstReport && page?.moreReports ? (
                  <li className="flex justify-center pt-6">
                    <Button
                      variant="quiet"
                      size="sm"
                      pending={state.loadingOlder === 'reports'}
                      onClick={() => void loadOlder(id, 'reports')}
                    >
                      Older job reports
                    </Button>
                  </li>
                ) : null}
                {pause ? (
                  <li className="pb-4 pt-6 text-center text-xs font-medium text-ink-soft">
                    {day} <span className="tabular-nums">{formatClock(message.at, zone)}</span>
                  </li>
                ) : null}
                <li
                  data-id={message.id}
                  className={`${pause ? '' : place.first ? 'mt-4' : 'mt-1'} ${lit === message.id ? 'chat-lit' : ''}`}
                >
                  <Row
                    id={id}
                    item={item}
                    message={message}
                    first={place.first}
                    last={place.last}
                    newest={index === messages.length - 1}
                    lit={lit === message.id}
                    canAsk={writes}
                    zone={zone}
                  />
                </li>
              </Fragment>
            )
          })}
          {turn && asks && talks ? (
            <li className="mt-4">
              <Mine text={turn.text} files={turn.files} />
            </li>
          ) : null}
          {turn && talks ? (
            <li className="mt-4">
              <Running id={id} item={item} turn={turn} stopping={state.stopping} />
            </li>
          ) : null}
          {sent.map((entry) => (
            <li key={entry.key} className="mt-4">
              <Waiting id={id} entry={entry} />
            </li>
          ))}
        </ol>
        {!turn && ended && ended.status !== 'done' ? (
          <p role="status" className={`px-1 pt-2 text-sm ${ended.status === 'failed' ? 'text-danger' : 'text-ink-soft'}`}>
            {ended.status === 'stopped' ? 'This answer was stopped.' : ended.error || 'The bot could not finish.'}
          </p>
        ) : null}
        {state.problem ? (
          <p role="alert" className="px-1 pt-2 text-sm text-danger">
            {describeError(state.problem)}
          </p>
        ) : null}
        {notice ? <div className="pt-5">{notice}</div> : null}
      </div>
      {page && chat?.archived ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 text-sm text-ink-soft">
          {restore.isError ? describeError(restore.error) : 'This chat is archived.'}
          <Button variant="quiet" size="sm" pending={restore.isPending} onClick={() => restore.mutate()}>
            Restore
          </Button>
        </div>
      ) : page && !page.open ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 text-sm text-ink-soft">
          This chat belongs to another app, so it can only be read here.
          <Button variant="quiet" size="sm" onClick={() => openChat('')}>
            Go to the main chat
          </Button>
        </div>
      ) : action?.input ? (
        <div className="chat-dock chat-dock-fade sticky z-10 pb-3">
          {away ? (
            <IconButton
              label="Go to the latest message"
              onClick={toEnd}
              className="chat-float absolute inset-x-0 -top-8 mx-auto rounded-full! text-ink!"
            >
              <ArrowDown aria-hidden="true" className="size-4" />
            </IconButton>
          ) : null}
          {labelled ? (
            <p className="flex min-w-0 gap-1 px-4 pb-1.5 text-xs text-ink-soft">
              To <span className="truncate font-medium text-ink">{target}</span>
            </p>
          ) : null}
          {over ? (
            <p className="chat-drop absolute inset-x-0 bottom-3 z-10 flex min-h-14 items-center justify-center rounded-[29px] text-sm font-medium">
              Drop to add to {target}
            </p>
          ) : null}
          <Queue id={id} state={state} arriving={arriving} />
          <Composer
            draft={id}
            focus={focus}
            input={{ ...action.input, label: `Message to ${target}` }}
            placeholder={`Message ${botName(item.title)}`}
            busy={!page}
            files={filesPath(id)}
            zone={zone}
            stop={running ? { pending: state.stopping, run: () => void stopBot(id) } : null}
            onSend={send}
          />
        </div>
      ) : null}
      <div ref={end} className="h-px" />
    </section>
  )
}
