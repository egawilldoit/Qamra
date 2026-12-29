import { Link } from '@tanstack/react-router'
import { Bot, Clock, Inbox, Pin } from 'lucide-react'
import { Face, MOOD_LABEL, botName, moodOf } from '../components/face'
import { ItemList } from '../components/item-row'
import { NewDot } from '../components/new-dot'
import { Section } from '../components/section'
import { useBotBusy } from '../lib/bot-chat'
import { formatElapsed, useNow } from '../lib/format'
import { useBots, useItems, useOverview, useUnread } from '../lib/queries'
import type { ItemDto } from '../../shared/api'

function BotCard({ bot }: { bot: ItemDto }) {
  const mood = moodOf(bot)
  const busy = useBotBusy(bot.id)
  const fresh = useUnread(bot.id).any
  const state = busy ? 'Answering you' : MOOD_LABEL[mood]
  return (
    <Link
      to="/items/$id"
      params={{ id: bot.id }}
      className="face-host relative flex items-center gap-3 rounded-panel border border-line bg-surface p-3 no-underline transition-colors hover:border-line-strong hover:bg-surface/90"
    >
      <Face name={bot.title} mood={mood} size={36} busy={busy} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{botName(bot.title)}</p>
        <p className="truncate text-xs text-ink-soft">{state}</p>
      </div>
      {fresh ? <NewDot className="absolute top-2.5 right-2.5" /> : null}
    </Link>
  )
}

/** Bench-inspired Agents workspace home. */
export function AgentsView() {
  const bots = useBots()
  const overview = useOverview().data
  const needs = useItems({ view: 'attention', limit: 20 })
  const running = useItems({ view: 'running', limit: 20 })
  const pinned = useItems({ view: 'pinned', limit: 10 })
  const needsRows = needs.data?.pages[0]?.data ?? []
  const runningRows = running.data?.pages[0]?.data ?? []
  const pinnedRows = pinned.data?.pages[0]?.data ?? []
  const now = useNow(15_000)

  return (
    <div className="mx-auto max-w-[860px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Bot aria-hidden="true" className="size-6 text-accent" strokeWidth={2} />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Agents</h1>
            <p className="text-xs text-ink-soft">
              Chat with your bots, review approvals, and monitor live runs.
            </p>
          </div>
        </div>
        <Link to="/bots" className="text-xs font-medium text-accent no-underline hover:underline">
          All bots &amp; jobs →
        </Link>
      </div>

      {/* Quick status strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <Link
          to="/needs-me"
          className={
            'rounded-panel border px-3.5 py-2.5 no-underline transition-colors ' +
            ((overview?.attention.count.value ?? 0) > 0
              ? 'border-warn/40 bg-warn-soft/50'
              : 'border-line bg-surface/80 hover:border-line-strong')
          }
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Inbox aria-hidden="true" className="size-3.5 text-warn" />
            Needs me
          </span>
          <p className="mt-1 text-base font-semibold tabular-nums text-ink">
            {overview?.attention.count.value ?? needsRows.length}
          </p>
        </Link>
        <Link
          to="/running"
          className="rounded-panel border border-line bg-surface/80 px-3.5 py-2.5 no-underline transition-colors hover:border-line-strong"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Clock aria-hidden="true" className="size-3.5 text-accent" />
            Working
          </span>
          <p className="mt-1 text-base font-semibold tabular-nums text-ink">
            {overview?.running.count.value ?? runningRows.length}
          </p>
        </Link>
        <Link
          to="/pinned"
          className="rounded-panel border border-line bg-surface/80 px-3.5 py-2.5 no-underline transition-colors hover:border-line-strong"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <Pin aria-hidden="true" className="size-3.5 text-ink-soft" />
            Pinned
          </span>
          <p className="mt-1 text-base font-semibold tabular-nums text-ink">
            {pinnedRows.length}
          </p>
        </Link>
      </div>

      {/* Bots Grid */}
      <Section title="Bots" count={bots.length}>
        {bots.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 min-[520px]:grid-cols-2 min-[860px]:grid-cols-3">
            {bots.map((bot) => (
              <BotCard key={bot.id} bot={bot} />
            ))}
          </div>
        ) : (
          <div className="rounded-panel border border-dashed border-line px-4 py-6 text-center text-sm text-ink-soft">
            No bots connected yet. Connect Hermes in{' '}
            <Link to="/settings/connections">Connections</Link> to chat with your bots here.
          </div>
        )}
      </Section>

      {/* Needs me */}
      {needsRows.length > 0 ? (
        <Section title="Needs me" count={needsRows.length}>
          <ItemList items={needsRows} label="Needs me" />
        </Section>
      ) : null}

      {/* Working */}
      {runningRows.length > 0 ? (
        <Section title="Working" count={runningRows.length}>
          <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
            {runningRows.map((item) => (
              <li key={item.id}>
                <Link
                  to="/items/$id"
                  params={{ id: item.id }}
                  className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2 text-sm text-ink no-underline transition-colors hover:bg-bubble/60"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span aria-hidden="true" className="pulse-soft size-2 shrink-0 rounded-full bg-ok" />
                    <span className="truncate font-medium">{item.title}</span>
                    {item.projectName ? (
                      <span className="hidden truncate text-xs text-ink-soft min-[520px]:inline">
                        · {item.projectName}
                      </span>
                    ) : null}
                  </span>
                  {item.runningSince ? (
                    <span className="shrink-0 text-xs tabular-nums text-ink-soft">
                      {formatElapsed(Math.max(0, now - item.runningSince))}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}
