import { Clock, CornerDownRight, FileText, LoaderCircle, Pencil, Play, X } from 'lucide-react'
import type { ChatQueue } from '../../shared/api'
import { type BotChatState, type Pending, arrangeQueue } from '../lib/bot-chat'
import { fillDraft } from '../lib/drafts'
import { plural } from '../lib/format'
import { Button, IconButton } from './button'
import { splitReport } from './chat'

function Words({ text, files }: { text: string; files: string[] }) {
  const { text: own, report } = splitReport(text)
  return (
    <span className="min-w-0 flex-1">
      {own ? <span className="line-clamp-2 break-words text-sm">{own}</span> : null}
      {report || files.length > 0 ? (
        <span className="flex min-w-0 items-center gap-1 text-xs text-ink-soft">
          <FileText aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{[report, ...files].filter(Boolean).join(', ')}</span>
        </span>
      ) : null}
    </span>
  )
}

function Row({ id, item, moving }: { id: string; item: ChatQueue['items'][number]; moving: boolean }) {
  const edit = async () => {
    // It leaves the line first, so it can never be answered in its old form.
    if (await arrangeQueue(id, 'remove', item.id)) fillDraft(id, { text: item.text })
  }
  return (
    <li className="flex min-h-11 items-center gap-2 pl-3 pr-1">
      {moving || item.joining ? (
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent" />
      ) : (
        <Clock aria-hidden="true" className="size-4 shrink-0 text-ink-soft" strokeWidth={1.8} />
      )}
      <Words text={item.text} files={item.files} />
      {item.joining ? (
        <span className="shrink-0 pr-2 text-xs text-ink-soft">Joining the answer</span>
      ) : (
        <span className="flex shrink-0">
          {item.canJoin ? (
            <IconButton
              label="Send now, into the running answer"
              title="Send now"
              disabled={moving}
              onClick={() => void arrangeQueue(id, 'join', item.id)}
            >
              <CornerDownRight aria-hidden="true" className="size-4" />
            </IconButton>
          ) : null}
          {/* Its files cannot come back into the box, so such a message can only be removed. */}
          {item.files.length === 0 && item.text ? (
            <IconButton label="Edit" title="Edit" disabled={moving} onClick={() => void edit()}>
              <Pencil aria-hidden="true" className="size-4" />
            </IconButton>
          ) : null}
          <IconButton label="Remove" title="Remove" disabled={moving} onClick={() => void arrangeQueue(id, 'remove', item.id)}>
            <X aria-hidden="true" className="size-4" />
          </IconButton>
        </span>
      )}
    </li>
  )
}

/** Messages that wait for the bot, over the message box and in the order they will be answered. */
export function Queue({ id, state, arriving }: { id: string; state: BotChatState; arriving: Pending[] }) {
  const { queue, moving } = state
  const count = queue.items.length + arriving.length
  if (count === 0) return null
  return (
    <section
      aria-label="Waiting messages"
      className="mx-3 mb-2 overflow-hidden rounded-panel border border-line bg-surface"
    >
      <div className="flex items-center justify-between gap-2 pl-3 pt-1.5 text-xs text-ink-soft">
        {queue.held ? 'Paused after a stop' : `${plural(count, 'message waits', 'messages wait')} for this answer`}
        {queue.held ? (
          <Button size="sm" variant="quiet" className="mr-1.5" onClick={() => void arrangeQueue(id, 'resume')}>
            <Play aria-hidden="true" className="size-3.5" />
            Continue
          </Button>
        ) : null}
      </div>
      <ul className="max-h-48 overflow-y-auto pb-1">
        {queue.items.map((item) => (
          <Row key={item.id} id={id} item={item} moving={moving.includes(item.id)} />
        ))}
        {arriving.map((entry) => (
          <li key={entry.key} className="flex min-h-11 items-center gap-2 pl-3 pr-3">
            <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent" />
            <Words text={entry.text} files={entry.files.map((file) => file.name)} />
            <span className="shrink-0 text-xs text-ink-soft">{entry.submission ? 'Sent' : 'Sending'}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
