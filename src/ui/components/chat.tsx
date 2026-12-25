import { ArrowUp, ExternalLink } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ActionDto, ContentDto, ItemDto } from '../../shared/api'
import { formatAge, formatInstant, useNow } from '../lib/format'
import { type ChatEntry, useChat, useChatSend, useContent } from '../lib/queries'
import { Button, IconButton } from './button'
import { Face, moodOf } from './face'
import { Markdown } from './markdown'
import { ErrorState, SkeletonRows, describeError } from './states'

/** Unsent text survives a look at another item. It stays in memory only. */
const drafts = new Map<string, string>()

function Bubble({ mine, from, at, zone, children }: {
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
      {entry.reply ? (
        <Bubble mine={false} from={item.title} at={entry.repliedAt} zone={zone}>
          <Markdown text={entry.reply} />
        </Bubble>
      ) : entry.status === 'failed' ? (
        <li role="alert" className="flex flex-wrap items-center justify-end gap-3 text-sm text-danger">
          {describeError(entry.error)}
          <Button variant="quiet" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </li>
      ) : (
        <li role="status" className={item.kind === 'bot' ? 'text-sm text-ink-soft' : 'text-right text-sm text-ink-soft'}>
          {entry.status === 'sent'
            ? `${SOURCE_LABEL[item.source]} accepted this.`
            : item.kind === 'bot'
              ? 'Waiting for the bot, up to 40 seconds.'
              : 'Sending.'}
        </li>
      )}
    </>
  )
}

function Composer({ item, input, busy, onSend }: {
  item: ItemDto
  input: NonNullable<ActionDto['input']>
  busy: boolean
  onSend: (text: string) => void
}) {
  const id = useId()
  const [text, setText] = useState(() => drafts.get(item.id) ?? '')
  const field = useRef<HTMLTextAreaElement | null>(null)
  const change = (next: string) => {
    setText(next)
    if (next) drafts.set(item.id, next)
    else drafts.delete(item.id)
  }
  useLayoutEffect(() => {
    const box = field.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight, 220)}px`
  }, [text])
  const send = () => {
    const wanted = text.trim()
    if (!wanted || busy) return
    onSend(wanted)
    change('')
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    send()
  }
  const key = (event: KeyboardEvent) => {
    // A touch keyboard has no Shift+Enter, so Enter stays a new line there.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    if (window.matchMedia('(pointer: coarse)').matches) return
    event.preventDefault()
    send()
  }
  return (
    <form
      onSubmit={submit}
      className="flex items-end gap-2 rounded-panel border border-line bg-surface p-1.5 transition-colors duration-[160ms] ease-out focus-within:border-accent"
    >
      <label htmlFor={id} className="sr-only">
        {input.label}
      </label>
      <textarea
        ref={field}
        id={id}
        rows={1}
        value={text}
        maxLength={input.maxLength}
        placeholder={item.kind === 'bot' ? 'Ask this bot' : 'Message the agent'}
        onChange={(event) => change(event.target.value)}
        onKeyDown={key}
        className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2.5 text-base text-ink outline-none placeholder:text-ink-soft"
      />
      <IconButton label="Send" type="submit" variant="primary" pending={busy} disabled={!text.trim()}>
        <ArrowUp aria-hidden="true" className="size-5" strokeWidth={2} />
      </IconButton>
    </form>
  )
}

/** One conversation: what the source holds, then what was sent from here. */
export function Chat({ item, action, zone }: { item: ItemDto; action: ActionDto | undefined; zone: string }) {
  const thread = item.kind === 'thread'
  const live = thread && item.state === 'running'
  const query = useContent(item.id, item.sourceUpdatedAt ?? 0, { enabled: thread, live })
  const content = query.data?.content ?? null
  const messages = content?.messages ?? []
  const entries = useChat(item.id).filter((entry) => !arrived(entry, messages))
  const send = useChatSend(item.id)
  const end = useRef<HTMLDivElement | null>(null)
  const seen = useRef(0)

  const total = messages.length + entries.reduce((sum, entry) => sum + (entry.reply ? 2 : 1), 0)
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
        {thread && content?.link ? (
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
        {thread && query.isPending ? <SkeletonRows rows={4} /> : null}
        {thread && query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : null}
        {empty && !(thread && !query.isSuccess) ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-ink-soft">
            {thread ? null : <Face name={item.title} mood={moodOf(item)} size={72} />}
            <p className="max-w-[40ch]">
              {thread
                ? 'No messages yet.'
                : action
                  ? 'Answers stay here until you reload Qamra. Hermes does not share older chats.'
                  : 'This bot cannot be asked now.'}
            </p>
          </div>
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
            item={item}
            input={action.input}
            busy={entries.some((entry) => entry.status === 'sending')}
            onSend={(text) => submit(text)}
          />
        </div>
      ) : null}
      <div ref={end} />
    </section>
  )
}
