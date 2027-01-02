import { useRef } from 'react'
import { Link } from '@tanstack/react-router'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Bot } from 'lucide-react'
import { Face, MOOD_LABEL, botName, moodOf } from '../components/face'
import { ItemList } from '../components/item-row'
import { NewDot } from '../components/new-dot'
import { WorkingTree, useWorking } from '../components/working'
import { Button } from '../components/button'
import { Section } from '../components/section'
import { SkeletonRows } from '../components/states'
import { useBotBusy } from '../lib/bot-chat'
import { plural } from '../lib/format'
import { useItems, useOverview, useUnread } from '../lib/queries'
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

function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p role="alert" className="flex flex-wrap items-center gap-2 py-2 text-sm text-warn">
      {what} could not be loaded.
      <Button variant="quiet" size="sm" onClick={onRetry}>Try again</Button>
    </p>
  )
}

/** Scrolls to a list and moves the keyboard and the screen reader there too. */
function show(target: HTMLElement | null) {
  target?.scrollIntoView({ block: 'start' })
  target?.querySelector<HTMLElement>('ul a, [role="treeitem"][tabindex="0"]')?.focus({ preventScroll: true })
}

/** Rows that need the owner before the running work, so both fit on one screen. */
const MAX_NEEDS_BESIDE_WORK = 5

function WorkingSection({ working }: { working: ReturnType<typeof useWorking> }) {
  const { groups, running } = working
  return (
    <Section title="Working now" to="/running" linkLabel="See all" {...(groups.length > 0 ? { count: `${running} running` } : {})}>
      {working.failed ? (
        <LoadError what="Running work" onRetry={working.retry} />
      ) : groups.length > 0 ? (
        <WorkingTree groups={groups} />
      ) : (
        <Text as="p" size="sm" color="secondary">
          {working.isPending ? 'Checking…' : working.exact ? 'No agent is working now.' : 'No running work is known. Some sources are not up to date.'}
        </Text>
      )}
    </Section>
  )
}

/**
 * Agents home: what needs the owner, then what runs now. Neither hides the other.
 * On phone there is no sidebar, so the bots and the pinned items are shown here too.
 */
export function AgentsView() {
  const botsQuery = useItems({ view: 'all', source: 'hermes', kind: 'bot' })
  const bots = botsQuery.data?.pages.flatMap((page) => page.data) ?? []
  const overview = useOverview().data
  const needs = useItems({ view: 'attention', limit: 20 })
  const working = useWorking()
  const pinned = useItems({ view: 'pinned', limit: 10 })
  const needsRows = (needs.data?.pages[0]?.data ?? []).slice(0, working.groups.length > 0 ? MAX_NEEDS_BESIDE_WORK : undefined)
  const pinnedRows = pinned.data?.pages[0]?.data ?? []
  const pinnedMore = Boolean(pinned.data?.pages[0]?.nextCursor)
  const pinnedCount = pinnedRows.length + (pinnedMore ? '+' : '')
  const needsCount = overview?.attention.count.value ?? needsRows.length
  const needsRef = useRef<HTMLDivElement>(null)
  const workingRef = useRef<HTMLDivElement>(null)

  const botsGrid = (
    <Section title="Bots" count={bots.length}>
      {botsQuery.isPending ? <SkeletonRows rows={2}/> : botsQuery.isError && bots.length === 0 ? (
        <LoadError what="Bots" onRetry={() => void botsQuery.refetch()} />
      ) : bots.length > 0 ? (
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
    <div className="mx-auto max-w-[var(--content-list-width)] space-y-6">

      {/* Phone: bots grid and lists, since there is no sidebar. */}
      <div className="space-y-6 min-[760px]:hidden">
        <div className="flex items-center gap-2.5">
          <Bot aria-hidden="true" className="size-6 text-accent" strokeWidth={2} />
          <h1 className="text-xl font-bold tracking-tight text-ink">Agents</h1>
        </div>
        {/* The bots fill the first screen, so the two lists below are one tap away. */}
        {needsCount > 0 || working.running > 0 ? (
          <Stack direction="horizontal" gap={2}>
            {needsCount > 0 ? <Button variant="quiet" size="sm" onClick={() => show(needsRef.current)}>{plural(needsCount, 'needs you', 'need you')}</Button> : null}
            {working.running > 0 ? <Button variant="quiet" size="sm" onClick={() => show(workingRef.current)}>{working.running} running</Button> : null}
          </Stack>
        ) : null}
        {botsGrid}
        {needs.isError && needsRows.length === 0 ? (
          <LoadError what="Items that need you" onRetry={() => void needs.refetch()} />
        ) : needsRows.length > 0 ? (
          <div ref={needsRef} className="scroll-mt-16">
            <Section title="Needs me" count={needsCount} to="/needs-me" linkLabel="See all">
              <ItemList items={needsRows} label="Needs me" flat />
            </Section>
          </div>
        ) : null}
        <div ref={workingRef} className="scroll-mt-16"><WorkingSection working={working} /></div>
        {pinned.isError && pinnedRows.length === 0 ? (
          <LoadError what="Pinned items" onRetry={() => void pinned.refetch()} />
        ) : pinnedRows.length > 0 ? (
          <Section title="Pinned" count={pinnedCount} to="/pinned" linkLabel="See all">
            <ItemList items={pinnedRows} label="Pinned" />
          </Section>
        ) : null}
      </div>

      {/* Desktop: the sidebar already lists the bots and the pinned items. */}
      <div className="hidden space-y-6 min-[760px]:block">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">
              {needsCount > 0 ? 'Needs your attention' : 'Nothing needs you'}
            </h1>
            <p className="text-xs text-ink-soft">
              {needsCount > 0
                ? needsCount + (needsCount === 1 ? ' item is' : ' items are') + ' waiting for your review or reply.'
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
          <ItemList items={needsRows} label="Needs me" flat />
        ) : (
          <div className="rounded-panel border border-dashed border-line px-4 py-6 text-center text-sm text-ink-soft">
            All clear. Nothing is waiting on you.
          </div>
        )}

        <WorkingSection working={working} />
      </div>
    </div>
  )
}
