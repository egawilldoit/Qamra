import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import type { ChatHit, ChatSummary, ItemDto } from '../../shared/api'
import { api } from '../lib/api'
import { chatKey, jumpTo, searchPath, useBotChat } from '../lib/bot-chat'
import { formatDay } from '../lib/format'
import { IconButton } from './button'
import { botName } from './face'
import { ErrorState, SkeletonRows } from './states'

function useLate<T>(value: T, ms: number): T {
  const [late, setLate] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return late
}

const placeOf = (hit: ChatHit, chats: ChatSummary[]) =>
  hit.job ?? (hit.conversation === '' ? 'Main chat' : (chats.find((chat) => chat.id === hit.conversation)?.title ?? 'Untitled chat'))

/** Finds words in every chat and job report of the bot, and goes to the message. */
export function ChatSearch({ item, zone, onOpen }: { item: ItemDto; zone: string; onOpen: (conversation: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const q = useLate(text.trim().replace(/\s+/g, ' '), 220)
  const chats = useBotChat(chatKey(item.id)).page?.chats ?? []
  const chose = useRef(false)
  const query = useQuery({
    queryKey: ['chat-search', item.id, q],
    queryFn: ({ signal }) => api<{ hits: ChatHit[] }>(searchPath(item.id, q), { signal }),
    enabled: open && q.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 60_000,
  })
  const hits = q.length >= 2 ? query.data?.hits : undefined
  const go = (hit: ChatHit) => {
    chose.current = true
    setOpen(false)
    jumpTo(chatKey(item.id, hit.conversation), hit)
    if (hit.conversation) onOpen(hit.conversation)
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton label="Search this bot's chats" className="chat-float rounded-full!">
          <Search aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label={`Search the chats of ${botName(item.title)}`}
          onCloseAutoFocus={(event) => {
            // The page moves to the message, so the focus must not pull it back.
            if (chose.current) event.preventDefault()
            chose.current = false
          }}
          className="z-40 flex max-h-[min(36rem,75dvh)] w-[min(26rem,calc(100vw_-_1.5rem))] flex-col overflow-hidden rounded-panel border border-line bg-surface text-ink shadow-overlay outline-none"
        >
          <input
            type="search"
            value={text}
            maxLength={100}
            aria-label="Words to find"
            placeholder="Search chats and reports"
            onChange={(event) => setText(event.target.value)}
            className="min-h-12 w-full shrink-0 border-b border-line bg-transparent px-4 text-base outline-none placeholder:text-ink-soft"
          />
          <div className="min-h-0 overflow-y-auto p-1.5" aria-busy={query.isFetching}>
            {query.isError && q.length >= 2 ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : null}
            {q.length >= 2 && query.isPending ? <SkeletonRows rows={3} /> : null}
            {hits?.length === 0 ? (
              <p role="status" className="px-2.5 py-6 text-center text-sm text-ink-soft">
                Nothing found for these words.
              </p>
            ) : null}
            {q.length < 2 ? <p className="px-2.5 py-3 text-sm text-ink-soft">Type at least two letters.</p> : null}
            <ul>
              {hits?.map((hit) => (
                <li key={`${hit.conversation}:${hit.id}`}>
                  <button
                    type="button"
                    onClick={() => go(hit)}
                    className="block w-full rounded-control px-2.5 py-2 text-left hover:bg-line/45 focus-visible:bg-line/45"
                  >
                    <span className="flex items-baseline justify-between gap-3 text-xs text-ink-soft">
                      <span className="min-w-0 truncate font-medium">
                        {placeOf(hit, chats)}
                        {hit.mine ? ', you' : ''}
                      </span>
                      <span className="shrink-0">{formatDay(hit.at, zone, Date.now())}</span>
                    </span>
                    <span className="line-clamp-2 break-words text-sm">
                      {hit.before}
                      <mark className="rounded-[3px] bg-accent-soft font-semibold text-ink">{hit.match}</mark>
                      {hit.after}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
