import { Link } from '@tanstack/react-router'
import { Bot } from 'lucide-react'
import { Face, MOOD_LABEL, botName, moodOf } from '../components/face'
import { ItemList } from '../components/item-row'
import { NewDot } from '../components/new-dot'
import { Button } from '../components/button'
import { Section } from '../components/section'
import { CoverageNote } from '../components/states'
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

function WorkingList({ rows, now }: { rows: ItemDto[]; now: number }) {
  return (
    <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
      {rows.map((item) => (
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
  )
}

/**
 * Agents home. On desktop the sidebar already lists bots, Needs me, Pinned and Working,
 * so the page focuses on what needs attention. On phone there is no sidebar, so the
 * bots grid and the lists are shown here.
 */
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
  const needsCount = overview?.attention.count.value ?? needsRows.length
  const runningCount = overview?.running.count.value ?? runningRows.length

  const botsGrid = (
    <Section title="Bots" count={bots.length}>
      {bots.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 min-[520px]:grid-cols-2">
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
  )

  return (
    <div className="mx-auto max-w-[860px] space-y-6">
      {overview ? <CoverageNote coverage={overview.coverage} /> : null}

      {/* Phone: bots grid and lists, since there is no sidebar. */}
      <div className="space-y-6 min-[760px]:hidden">
        <div className="flex items-center gap-2.5">
          <Bot aria-hidden="true" className="size-6 text-accent" strokeWidth={2} />
          <h1 className="text-xl font-bold tracking-tight text-ink">Agents</h1>
        </div>
        {botsGrid}
        {needsRows.length > 0 ? (
          <Section title="Needs me" count={needsCount} to="/needs-me" linkLabel="See all">
            <ItemList items={needsRows} label="Needs me" />
          </Section>
        ) : null}
        {runningRows.length > 0 ? (
          <Section title="Working" count={runningCount} to="/running" linkLabel="See all">
            <WorkingList rows={runningRows} now={now} />
          </Section>
        ) : null}
        {pinnedRows.length > 0 ? (
          <Section title="Pinned" count={pinnedRows.length} to="/pinned" linkLabel="See all">
            <ItemList items={pinnedRows} label="Pinned" />
          </Section>
        ) : null}
      </div>

      {/* Desktop: what needs attention, without repeating the sidebar. */}
      <div className="hidden space-y-6 min-[760px]:block">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">
              {needsCount > 0 ? 'Needs your attention' : 'Nothing needs you'}
            </h1>
            <p className="text-xs text-ink-soft">
              {needsCount > 0
                ? needsCount + (needsCount === 1 ? ' item is' : ' items are') + ' waiting for your review or reply.'
                : runningCount > 0
                  ? runningCount + (runningCount === 1 ? ' agent is' : ' agents are') + ' working. Pick a bot in the sidebar to chat.'
                  : 'Pick a bot in the sidebar to chat.'}
            </p>
          </div>
          {needsCount > needsRows.length ? (
            <Link to="/needs-me" className="text-xs font-medium text-accent no-underline hover:underline">
              See all {needsCount} →
            </Link>
          ) : null}
        </div>

        {needs.isError ? (
          <p role="alert" className="text-sm text-warn">
            Items that need you could not be loaded.{' '}
            <Button variant="quiet" size="sm" onClick={() => void needs.refetch()}>Try again</Button>
          </p>
        ) : needs.isPending ? (
          <p className="py-2 text-sm text-ink-soft">Loading…</p>
        ) : needsRows.length > 0 ? (
          <ItemList items={needsRows} label="Needs me" />
        ) : (
          <div className="rounded-panel border border-dashed border-line px-4 py-6 text-center text-sm text-ink-soft">
            All clear. Nothing is waiting on you.
          </div>
        )}

        {needsRows.length === 0 && runningRows.length > 0 ? (
          <Section title="Working now" count={runningCount} to="/running" linkLabel="See all">
            <WorkingList rows={runningRows} now={now} />
          </Section>
        ) : null}
      </div>
    </div>
  )
}
