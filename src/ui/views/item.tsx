import { Link } from '@tanstack/react-router'
import { ExternalLink, Info, Pin } from 'lucide-react'
import { Popover } from 'radix-ui'
import { type ReactNode, useId } from 'react'
import { DELIVERY_LABEL, KIND_LABEL, SOURCE_LABEL, explainReason } from '../../domain/labels'
import type { ItemDetailDto, ItemDto } from '../../shared/api'
import { ItemActions } from '../components/actions'
import { IconButton, Select } from '../components/button'
import { BotChat, ChatMenu, SideChat, useOpenChat } from '../components/bot-chat'
import { Chat } from '../components/chat'
import { ChatBar, useBotJobs } from '../components/chat-jobs'
import { ChatSearch } from '../components/chat-search'
import { Face, botName, moodOf } from '../components/face'
import { Markdown } from '../components/markdown'
import { EventRow } from '../components/history'
import { ItemList } from '../components/item-row'
import { Age } from '../components/moon-phase'
import { ErrorState, SkeletonRows } from '../components/states'
import { ReasonMark, SourceMark, StateMark } from '../components/state-mark'
import { useWideLayout } from '../detail-panel'
import { ApiRequestError } from '../lib/api'
import { splitKey } from '../lib/bot-chat'
import { formatInstant, formatPlanDate } from '../lib/format'
import { useAssignItemProject, useContent, useItem, usePin, useProjects, useSettings } from '../lib/queries'
import { useAppSearch } from '../lib/search'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm">{children}</dd>
    </div>
  )
}

function evidenceFacts(item: ItemDto, zone: string): [string, string][] {
  const { evidence } = item
  const at = (value: number | null | undefined) => (value ? formatInstant(value, zone) : null)
  const facts: [string, string | null][] = [
    ['Due', item.dueDate ? formatPlanDate(item.dueDate) : null],
    ['Priority', evidence.priority ?? null],
    ['Planned for', evidence.plannedFor ? formatPlanDate(evidence.plannedFor) : null],
    ['Blocked reason', evidence.hasBlockedReason ? `Recorded in ${SOURCE_LABEL[item.source]}` : null],
    ['Schedule', evidence.schedule ?? null],
    ['Next run', at(evidence.nextRunAt)],
    ['Last run', at(evidence.lastRunAt)],
    ['Last success', at(evidence.lastSuccessAt)],
    ['Work still pending', evidence.pendingWork ? String(evidence.pendingWork) : null],
    [
      'Heartbeat',
      evidence.heartbeatFresh === undefined ? null : evidence.heartbeatFresh ? 'Fresh' : 'Not fresh',
    ],
    ['Served by the gateway', evidence.served == null ? null : evidence.served ? 'Yes' : 'No'],
  ]
  return facts.filter((fact): fact is [string, string] => fact[1] !== null)
}

function ProjectPicker({ detail }: { detail: ItemDetailDto }) {
  const id = useId()
  const projects = useProjects().data?.data ?? []
  const assign = useAssignItemProject()
  const { item, projectOverride } = detail
  const choose = (value: string) =>
    assign.mutate(
      value === 'inherit'
        ? { id: item.id, projectId: null, inherit: true }
        : { id: item.id, projectId: value === 'none' ? null : value },
    )
  return (
    <div className="py-3">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        Project
      </label>
      <Select
        id={id}
        disabled={assign.isPending}
        value={projectOverride ? (item.projectId ?? 'none') : 'inherit'}
        onChange={(event) => choose(event.target.value)}
      >
        <option value="inherit">
          From the source{projectOverride ? '' : `: ${item.projectName ?? 'Unmapped'}`}
        </option>
        <option value="none">Unmapped</option>
        {projects
          .filter((project) => !project.archived || project.id === item.projectId)
          .map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
      </Select>
      {assign.isError ? <ErrorState error={assign.error} /> : null}
    </div>
  )
}

function Content({ item }: { item: ItemDto }) {
  const query = useContent(item.id, item.sourceUpdatedAt ?? 0)
  const content = query.data?.content
  const title = 'Details'
  if (query.isPending) return <SkeletonRows rows={3} />
  if (!content) {
    return query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : null
  }
  return (
    <section aria-label={title} className="space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {content.link ? (
          <a
            href={content.link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium"
          >
            <ExternalLink aria-hidden="true" className="size-4" />
            Open in {SOURCE_LABEL[item.source]}
          </a>
        ) : null}
      </div>
      {content.messages.length === 0 ? (
        <p className="text-sm text-ink-soft">This task has no description.</p>
      ) : (
        <ol className="space-y-4">
          {content.messages.map((message, index) => (
            <li key={`${index}:${message.at ?? ''}`}>
              <Markdown text={message.text} />
              {message.cut ? (
                <p className="mt-1 text-xs text-ink-soft">Shortened. The rest is in {SOURCE_LABEL[item.source]}.</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {content.facts.length > 0 ? (
        <dl className="divide-y divide-line">
          {content.facts.map((fact) => (
            <Fact key={fact.label} label={fact.label}>
              {fact.value}
            </Fact>
          ))}
        </dl>
      ) : null}
    </section>
  )
}

function Facts({ detail, zone }: { detail: ItemDetailDto; zone: string }) {
  const { item, parent, children, history } = detail
  return (
    <div className="space-y-5">
      <dl className="divide-y divide-line border-y border-line">
        <Fact label="Kind">{KIND_LABEL[item.kind].one}</Fact>
        <Fact label={`Status in ${SOURCE_LABEL[item.source]}`}>{item.nativeState.replaceAll('_', ' ')}</Fact>
        {item.delivery ? <Fact label="Delivery">{DELIVERY_LABEL[item.delivery]}</Fact> : null}
        {evidenceFacts(item, zone).map(([label, value]) => (
          <Fact key={label} label={label}>
            {value}
          </Fact>
        ))}
        <Fact label="Changed at the source">
          {item.sourceUpdatedAt === null ? 'Not reported' : formatInstant(item.sourceUpdatedAt, zone)}
        </Fact>
        {item.completedAt === null ? null : (
          <Fact label="Completed">{formatInstant(item.completedAt, zone)}</Fact>
        )}
        <Fact label="Last observed by Qamra">{formatInstant(item.observedAt, zone)}</Fact>
      </dl>
      <ProjectPicker detail={detail} />
      {parent ? (
        <section>
          <h3 className="pb-1 text-sm font-semibold">Belongs to</h3>
          <ItemList items={[parent]} label="Belongs to" flat />
        </section>
      ) : null}
      {children.length > 0 ? (
        <section>
          <h3 className="pb-1 text-sm font-semibold">Related work</h3>
          <ItemList items={children} label="Related work" flat />
        </section>
      ) : null}
      {history.length > 0 ? (
        <section>
          <h3 className="pb-1 text-sm font-semibold">Observed changes</h3>
          <ol className="divide-y divide-line">
            {history.map((event) => (
              <EventRow key={event.seq} event={event} zone={zone} />
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  )
}

function BotJobs({ bot }: { bot: ItemDto }) {
  const own = useBotJobs(bot)
  if (own.length === 0) return null
  return (
    <section>
      <h3 className="pb-1 text-sm font-semibold">Jobs</h3>
      <ItemList items={own} label="Jobs" showProject={false} flat />
    </section>
  )
}

function PinButton({ item, className }: { item: ItemDto; className?: string }) {
  const pin = usePin()
  return (
    <IconButton
      label={item.pinned ? 'Unpin' : 'Pin'}
      pressed={item.pinned}
      className={className}
      onClick={() => pin.mutate({ id: item.id, pinned: !item.pinned })}
    >
      <Pin aria-hidden="true" className={item.pinned ? 'size-4 fill-current' : 'size-4'} />
    </IconButton>
  )
}

function Reasons({ item }: { item: ItemDto }) {
  if (item.reasons.length === 0) return null
  return (
    <section aria-label="Why it needs you">
      <ul className="space-y-2">
        {item.reasons.map((reason) => (
          <li key={reason}>
            <ReasonMark reason={reason} />
            <p className="text-sm text-ink-soft">{explainReason(reason, item)}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A bot is a chat first. Its name floats over it, and its jobs and facts open from one button. */
function BotDetail({ detail }: { detail: ItemDetailDto }) {
  const { item, actions } = detail
  const zone = useSettings().data?.ownerZone ?? 'UTC'
  const wide = useWideLayout()
  const search = useAppSearch()
  const openChat = useOpenChat(item.id)
  const action = actions.find((entry) => entry.input)
  const open = search.chat ? splitKey(search.chat) : null
  const inPanel = search.item === item.id
  // Another item open over this page takes the room of the second chat.
  const side = open?.itemId === item.id && (inPanel || !search.item) ? open.conversation : null
  const beside = wide && !inPanel
  if (side && !beside) {
    return <SideChat key={side} item={item} conversation={side} beside={false} action={action} zone={zone} />
  }
  const main = (
    <article className={`chat-page flex min-h-full min-w-0 flex-1 flex-col ${inPanel ? '' : 'mx-auto w-full max-w-[var(--content-wide-width)]'}`}>
      <header className="chat-head z-10 grid items-center gap-2 pb-6 pt-2">
        <h2 className="sr-only">{botName(item.title)}</h2>
        <div className="chat-name flex min-w-0">
          <ChatMenu item={item} side={side} zone={zone} />
        </div>
        <div className="flex justify-end gap-1">
          <ChatSearch item={item} zone={zone} onOpen={openChat} />
          <Popover.Root>
            <Popover.Trigger asChild>
              <IconButton label="Jobs and details" className="chat-float rounded-full!">
                <Info aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
              </IconButton>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={8}
                collisionPadding={12}
                aria-label={`Jobs and details of ${botName(item.title)}`}
                className="z-40 max-h-[min(40rem,75dvh)] w-[min(24rem,calc(100vw_-_1.5rem))] space-y-4 overflow-y-auto rounded-panel border border-line bg-surface p-4 text-ink shadow-overlay outline-none"
              >
                <ItemActions key={item.id} detail={detail} chat />
                <BotJobs bot={item} />
                <Facts detail={detail} zone={zone} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <PinButton item={item} className="chat-float rounded-full!" />
        </div>
        <ChatBar item={item} zone={zone} />
      </header>
      <BotChat
        key={item.id}
        item={item}
        zone={zone}
        action={action}
        labelled={side !== null}
        notice={item.reasons.length > 0 ? <Reasons item={item} /> : null}
      />
    </article>
  )
  if (inPanel) return main
  // The same place in the tree with one chat or two, so the main one never starts over.
  return (
    <div className="flex min-w-0 flex-1 gap-6">
      {main}
      {side ? <SideChat key={side} item={item} conversation={side} beside action={action} zone={zone} /> : null}
    </div>
  )
}

function Detail({ detail }: { detail: ItemDetailDto }) {
  const { item, actions } = detail
  const settings = useSettings().data
  const zone = settings?.ownerZone ?? 'UTC'
  const pin = usePin()
  const chat = !item.retired && item.kind === 'thread'
  return (
    <article className={chat ? 'flex min-h-full flex-1 flex-col gap-4 bg-inherit' : 'space-y-5'}>
      <header className="flex items-start gap-3">
        {item.kind === 'bot' ? <Face name={item.title} mood={moodOf(item)} size={48} /> : null}
        <div className="min-w-0 flex-1 space-y-1.5">
          <h2 className="break-words text-xl font-semibold">{item.title}</h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StateMark item={item} />
            {item.projectId && item.projectName ? (
              <Link to="/projects/$id" params={{ id: item.projectId }} className="text-sm">
                {item.projectName}
              </Link>
            ) : null}
            <SourceMark source={item.source} />
            <Age at={item.observedAt} freshness={item.freshness} zone={zone} />
          </p>
          {item.retired ? (
            <p className="text-sm text-warn">
              {SOURCE_LABEL[item.source]} no longer lists this. The details are the last ones Qamra saw.
            </p>
          ) : null}
          {item.titleIsAlias ? (
            <p className="text-xs text-ink-soft">
              {settings?.titlePolicy === 'titles'
                ? 'No title is stored for this item.'
                : 'Titles are off in Settings, so this is an alias.'}
            </p>
          ) : null}
        </div>
        <IconButton
          label={item.pinned ? 'Unpin' : 'Pin'}
          pressed={item.pinned}
          onClick={() => pin.mutate({ id: item.id, pinned: !item.pinned })}
        >
          <Pin aria-hidden="true" className={item.pinned ? 'size-4 fill-current' : 'size-4'} />
        </IconButton>
      </header>
      {pin.isError ? <ErrorState error={pin.error} /> : null}

      <Reasons item={item} />

      {/* A question belongs under the conversation that led to it. */}
      {detail.asksQuestion && chat ? null : <ItemActions key={item.id} detail={detail} chat={chat} />}

      {chat ? (
        <>
          <details>
            <summary className="min-h-11 py-3 text-sm font-medium">Details</summary>
            <Facts detail={detail} zone={zone} />
          </details>
          <Chat key={item.id} item={item} zone={zone} action={actions.find((action) => action.input)} />
          {detail.asksQuestion ? <ItemActions key={`${item.id}:ask`} detail={detail} chat /> : null}
        </>
      ) : (
        <>
          {item.retired || item.kind !== 'task' ? null : <Content item={item} />}
          {item.openUrl ? (
            <a
              href={item.openUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line px-3 text-sm font-medium text-ink no-underline hover:bg-line/35"
            >
              <ExternalLink aria-hidden="true" className="size-4" />
              Open in {SOURCE_LABEL[item.source]}
            </a>
          ) : null}
          <Facts detail={detail} zone={zone} />
        </>
      )}
    </article>
  )
}

export function ItemDetail({ id }: { id: string }) {
  const query = useItem(id)
  // Lost access wins over anything still held in memory.
  if (query.error instanceof ApiRequestError && query.error.status === 404) {
    return (
      <div className="py-4">
        <h2 className="text-lg font-semibold">Not available</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Qamra can no longer read this item. Its source may be disconnected, or the item was removed.
        </p>
      </div>
    )
  }
  if (query.data) {
    const { item } = query.data
    return item.kind === 'bot' && !item.retired ? <BotDetail detail={query.data} /> : <Detail detail={query.data} />
  }
  return query.isError ? (
    <ErrorState error={query.error} onRetry={() => void query.refetch()} />
  ) : (
    <SkeletonRows rows={4} />
  )
}
