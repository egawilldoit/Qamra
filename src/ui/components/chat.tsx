import { ArrowUp, CalendarClock, ExternalLink, FileText, LoaderCircle, Plus, Square, X } from 'lucide-react'
import { type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ActionDto, ContentDto, ItemDto } from '../../shared/api'
import { type DraftFile, MAX_FILES, type Quote, addFiles, changeDraft, removeFile, useDraft } from '../lib/drafts'
import { formatAge, formatInstant, useNow } from '../lib/format'
import { type ChatEntry, useChat, useChatSend, useContent } from '../lib/queries'
import { Button, IconButton } from './button'
import { Markdown } from './markdown'
import { ErrorState, SkeletonRows, describeError } from './states'

export function Bubble({ mine, from, at, zone, children }: {
  mine: boolean
  from: string
  at: number | null
  zone: string
  children: ReactNode
}) {
  const now = useNow()
  return (
    <li className={mine ? 'flex flex-col items-end' : 'flex flex-col items-start'}>
      <div className={mine ? 'max-w-[85%] rounded-panel bg-accent-soft px-3.5 py-2.5' : 'w-full max-w-[72ch]'}>
        <span className="sr-only">{from}: </span>
        {children}
      </div>
      {at === null ? null : (
        <time dateTime={new Date(at).toISOString()} title={formatInstant(at, zone)} className="mt-1 text-xs text-ink-soft">
          {formatAge(at, now)} ago
        </time>
      )}
    </li>
  )
}

/** The source has the message once it lists the same text from about the same time. */
const arrived = (entry: ChatEntry, messages: ContentDto['messages']) =>
  entry.status === 'sent' &&
  messages.some((row) => row.from === 'You' && row.text.trim() === entry.text && (row.at ?? 0) > entry.at - 120_000)

function Entry({ item, entry, zone, onRetry }: { item: ItemDto; entry: ChatEntry; zone: string; onRetry: () => void }) {
  return (
    <>
      <Bubble mine from="You" at={entry.at} zone={zone}>
        <p className="whitespace-pre-wrap break-words text-base">{entry.text}</p>
      </Bubble>
      {entry.status === 'failed' ? (
        <li role="alert" className="flex flex-wrap items-center justify-end gap-3 text-sm text-danger">
          {describeError(entry.error)}
          <Button variant="quiet" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </li>
      ) : (
        <li role="status" className="text-right text-sm text-ink-soft">
          {entry.status === 'sent' ? `${SOURCE_LABEL[item.source]} accepted this.` : 'Sending.'}
        </li>
      )}
    </>
  )
}

function FileChip({ file, onRemove }: { file: DraftFile; onRemove: () => void }) {
  const working = !file.id && !file.error
  return (
    <li
      className={`relative flex h-14 items-center overflow-hidden rounded-control border bg-ground ${file.error ? 'border-danger' : 'border-line'} ${file.preview ? 'w-14' : 'max-w-56 gap-2 pl-3 pr-9'}`}
      title={file.name}
    >
      {file.preview ? (
        <img src={file.preview} alt={file.name} className={`size-full object-cover ${working ? 'opacity-55' : ''}`} />
      ) : (
        <>
          <FileText aria-hidden="true" className="size-4 shrink-0 text-ink-soft" />
          <span className="min-w-0 truncate text-sm">{file.name}</span>
        </>
      )}
      {working ? (
        <span role="status" className="absolute inset-0 flex items-center justify-center">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-accent" />
          <span className="sr-only">Adding {file.name}</span>
        </span>
      ) : null}
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
        className="chat-remove absolute right-0.5 top-0.5 inline-flex size-6 items-center justify-center rounded-full bg-surface text-ink"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}

/** A report goes with the question, because Hermes keeps it in a chat of its own. */
const REPORT_LINE = /\n\n--- Report: ([^\n]+) ---\n[\s\S]*$/
function withReport(text: string, about: Quote, zone: string, limit: number): string {
  const head = `${text}\n\n--- Report: ${about.job.replaceAll('\n', ' ').slice(0, 120)}, ${formatInstant(about.at, zone)} ---\n`
  return `${head}${about.text.slice(0, Math.max(0, limit - head.length))}`.trim()
}
export function splitReport(text: string): { text: string; report: string | null } {
  const found = REPORT_LINE.exec(text)
  return found ? { text: text.slice(0, found.index), report: found[1] ?? null } : { text, report: null }
}

export function Composer({ draft: key, input, placeholder, busy, stop, focus = false, files: filesAt, zone, onSend }: {
  /** What the unsent message belongs to. */
  draft: string
  input: NonNullable<ActionDto['input']>
  placeholder: string
  /** Nothing can be sent now. */
  busy: boolean
  /** Shown while an answer can be stopped. */
  stop?: { pending: boolean; run: () => void } | null
  /** Ready to type at once, except where that would open a touch keyboard. */
  focus?: boolean
  /** Where files go. Without it the chat takes words only. */
  files?: string
  zone: string
  onSend: (text: string, files: DraftFile[]) => void
}) {
  const id = useId()
  const { text, files, about, filled } = useDraft(key)
  const field = useRef<HTMLTextAreaElement | null>(null)
  const picker = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (focus && !window.matchMedia('(pointer: coarse)').matches) field.current?.focus({ preventScroll: true })
  }, [focus])
  const seenFill = useRef(filled)
  useEffect(() => {
    if (seenFill.current === filled) return
    seenFill.current = filled
    field.current?.focus({ preventScroll: true })
  }, [filled])
  useLayoutEffect(() => {
    const box = field.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight, 220)}px`
    // Rounding alone must not bring up a scroll bar.
    box.style.overflowY = box.scrollHeight > 220 ? 'auto' : 'hidden'
  }, [text])
  const wanted = text.trim()
  const ready = files.every((file) => file.id !== null)
  const sendable = !busy && ready && (about ? wanted !== '' : wanted !== '' || files.length > 0)
  const send = () => {
    if (!sendable) return
    onSend(about ? withReport(wanted, about, zone, input.maxLength) : wanted, files)
    changeDraft(key, { text: '', files: [], about: null })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    send()
  }
  const press = (event: KeyboardEvent) => {
    // A touch keyboard has no Shift+Enter, so Enter stays a new line there.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    if (window.matchMedia('(pointer: coarse)').matches) return
    event.preventDefault()
    send()
  }
  const paste = (event: ClipboardEvent) => {
    const pasted = [...event.clipboardData.files]
    // Text copied from a document brings a picture of itself along. The words are what is meant.
    if (!filesAt || pasted.length === 0 || event.clipboardData.types.includes('text/plain')) return
    event.preventDefault()
    addFiles(key, filesAt, pasted)
  }
  const failed = files.find((file) => file.error)
  return (
    <form
      onSubmit={submit}
      className="rounded-[29px] border border-line bg-bubble p-1.5 transition-colors duration-[160ms] ease-out focus-within:border-accent"
    >
      {about ? (
        <p className="mx-1.5 mb-1 mt-1 flex min-w-0 items-center gap-2 rounded-control bg-line/35 pl-3 text-sm">
          <CalendarClock aria-hidden="true" className="size-4 shrink-0 text-ink-soft" strokeWidth={1.9} />
          <span className="min-w-0 flex-1 truncate">About {about.job}</span>
          <button
            type="button"
            aria-label="Remove the report"
            onClick={() => changeDraft(key, { about: null })}
            className="inline-flex size-11 shrink-0 items-center justify-center text-ink-soft hover:text-ink"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </p>
      ) : null}
      {files.length > 0 ? (
        <ul aria-label="Files to send" className="flex flex-wrap gap-2 px-2 pb-1.5 pt-1.5">
          {files.map((file) => (
            <FileChip key={file.key} file={file} onRemove={() => removeFile(key, file.key)} />
          ))}
        </ul>
      ) : null}
      {failed ? (
        <p role="alert" className="px-3 pb-1 text-sm text-danger">
          {failed.name}: {describeError(failed.error)}
        </p>
      ) : null}
      <div className="flex items-end gap-1">
        {filesAt ? (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                addFiles(key, filesAt, [...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            <IconButton
              label="Add images or files"
              className="rounded-full!"
              disabled={files.length >= MAX_FILES}
              onClick={() => picker.current?.click()}
            >
              <Plus aria-hidden="true" className="size-5" strokeWidth={1.9} />
            </IconButton>
          </>
        ) : null}
        <label htmlFor={id} className="sr-only">
          {input.label}
        </label>
        <textarea
          ref={field}
          id={id}
          rows={1}
          value={text}
          maxLength={input.maxLength}
          placeholder={placeholder}
          onChange={(event) => changeDraft(key, { text: event.target.value })}
          onKeyDown={press}
          onPaste={paste}
          className={`min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 pr-2 text-base text-ink outline-none placeholder:text-ink-soft ${filesAt ? 'pl-1' : 'pl-3.5'}`}
        />
        {stop ? (
          <IconButton label="Stop" variant="danger" className="rounded-full!" pending={stop.pending} onClick={stop.run}>
            <Square aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        ) : null}
        {/* While the bot works, Send comes back as soon as there is something to send. */}
        {!stop || wanted || files.length > 0 ? (
          <IconButton
            label={stop ? 'Send after this answer' : 'Send'}
            type="submit"
            variant="primary"
            className="rounded-full!"
            pending={busy && !stop}
            disabled={!sendable}
          >
            <ArrowUp aria-hidden="true" className="size-5" strokeWidth={2} />
          </IconButton>
        ) : null}
      </div>
    </form>
  )
}

/** One agent thread: what the source holds, then what was sent from here. Bots have `BotChat`. */
export function Chat({ item, action, zone }: { item: ItemDto; action: ActionDto | undefined; zone: string }) {
  const live = item.state === 'running'
  const query = useContent(item.id, item.sourceUpdatedAt ?? 0, { live })
  const content = query.data?.content ?? null
  const messages = content?.messages ?? []
  const entries = useChat(item.id).filter((entry) => !arrived(entry, messages))
  const send = useChatSend(item.id)
  const end = useRef<HTMLDivElement | null>(null)
  const seen = useRef(0)

  const total = messages.length + entries.length
  useEffect(() => {
    if (total === 0) return
    const first = seen.current === 0
    seen.current = total
    const box = end.current?.getBoundingClientRect()
    // Follow the conversation, but never pull the reader away from older text.
    if (first || (box && box.top < window.innerHeight + 400)) end.current?.scrollIntoView({ block: 'end' })
  }, [total])

  const submit = (text: string, requestId: string = crypto.randomUUID()) =>
    action && send.mutate({ id: item.id, action: action.id, text, requestId })
  const empty = messages.length === 0 && entries.length === 0

  return (
    <section aria-label="Conversation" className="flex flex-1 flex-col bg-inherit">
      <div className="flex-1 pb-6">
        {content?.link ? (
          <p className="flex flex-wrap items-center justify-between gap-x-4 pb-2 text-sm text-ink-soft">
            <span>{content.facts.map((fact) => `${fact.label}: ${fact.value}`).join(', ')}</span>
            <a
              href={content.link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium"
            >
              <ExternalLink aria-hidden="true" className="size-4" />
              Older messages in {SOURCE_LABEL[item.source]}
            </a>
          </p>
        ) : null}
        {query.isPending ? <SkeletonRows rows={4} /> : null}
        {query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : null}
        {empty && query.isSuccess ? (
          <p className="py-10 text-center text-sm text-ink-soft">No messages yet.</p>
        ) : null}
        <ol className="space-y-5">
          {messages.map((message, index) => (
            <Bubble key={`${index}:${message.at ?? ''}`} mine={message.from === 'You'} from={message.from} at={message.at} zone={zone}>
              {message.from === 'You' ? (
                <p className="whitespace-pre-wrap break-words text-base">{message.text}</p>
              ) : (
                <Markdown text={message.text} />
              )}
              {message.cut ? (
                <p className="mt-1 text-xs text-ink-soft">Shortened. The rest is in {SOURCE_LABEL[item.source]}.</p>
              ) : null}
            </Bubble>
          ))}
          {entries.map((entry) => (
            <Entry
              key={entry.requestId}
              item={item}
              entry={entry}
              zone={zone}
              onRetry={() => submit(entry.text, entry.requestId)}
            />
          ))}
        </ol>
      </div>
      {action?.input ? (
        <div className="chat-dock sticky z-10 -mx-1 bg-inherit px-1 pb-3 pt-2">
          <Composer
            draft={item.id}
            input={action.input}
            placeholder="Message the agent"
            busy={entries.some((entry) => entry.status === 'sending')}
            zone={zone}
            onSend={(text) => submit(text)}
          />
        </div>
      ) : null}
      <div ref={end} />
    </section>
  )
}
