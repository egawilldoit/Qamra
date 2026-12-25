import { CalendarClock, ChevronDown } from 'lucide-react'
import { Popover } from 'radix-ui'
import type { ItemDto } from '../../shared/api'
import { type Show, chatKey, setShow, useBotChat } from '../lib/bot-chat'
import { formatClock, formatDay, useNow } from '../lib/format'
import { useItemAction, useItems } from '../lib/queries'
import { useRequestId } from './actions'
import { Button } from './button'
import { botName } from './face'
import { describeError } from './states'

/** Jobs name their bot only by the key Qamra files them under. */
export function useBotJobs(bot: ItemDto): ItemDto[] {
  const jobs = useItems({ view: 'all', source: 'hermes', kind: 'job' }).data?.pages.flatMap((page) => page.data) ?? []
  return jobs.filter((job) => job.botName === bot.title && !job.retired)
}

const CHOICES: { show: Show; label: string }[] = [
  { show: 'all', label: 'All' },
  { show: 'chat', label: 'Chat' },
  { show: 'reports', label: 'Reports' },
]

function when(at: number, zone: string, now: number): string {
  const day = formatDay(at, zone, now)
  const soon = formatDay(at, zone, now + 86_400_000) === 'Today'
  return `${day === 'Today' ? 'today' : soon ? 'tomorrow' : day}, ${formatClock(at, zone)}`
}

const nextOf = (job: ItemDto, now: number) =>
  job.state !== 'paused' && job.evidence.nextRunAt && job.evidence.nextRunAt > now ? job.evidence.nextRunAt : null

function Job({ job, zone, now }: { job: ItemDto; zone: string; now: number }) {
  const run = useItemAction()
  const request = useRequestId()
  const next = nextOf(job, now)
  const start = () =>
    run.mutate({ id: job.id, action: 'run', requestId: request.get() }, { onSuccess: request.reset })
  return (
    <li className="py-2.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium">{job.title}</p>
          <p className="text-xs text-ink-soft">
            {job.state === 'paused' ? 'Paused' : job.state === 'running' ? 'Running now' : next ? `Next ${when(next, zone, now)}` : 'No next run reported'}
          </p>
        </div>
        {job.state === 'paused' ? null : (
          <Button size="sm" variant="quiet" pending={run.isPending} disabled={job.state === 'running'} onClick={start}>
            Run now
          </Button>
        )}
      </div>
      {run.isSuccess ? (
        <p role="status" className="pt-1 text-xs text-ink-soft">
          Started. The report comes into this chat.
        </p>
      ) : null}
      {run.isError ? (
        <p role="alert" className="pt-1 text-xs text-danger">
          {describeError(run.error)}
        </p>
      ) : null}
    </li>
  )
}

/** Under the bot's name: what the main chat shows, and what its jobs do next. */
export function ChatBar({ item, zone }: { item: ItemDto; zone: string }) {
  const id = chatKey(item.id)
  const { page, show } = useBotChat(id)
  const jobs = useBotJobs(item)
  const now = useNow(60_000)
  const reports = show !== 'all' || (page?.messages.some((message) => message.job) ?? false)
  const coming = jobs
    .flatMap((job) => {
      const at = nextOf(job, now)
      return at ? [{ job, at }] : []
    })
    .sort((a, b) => a.at - b.at)[0]
  if (!reports && jobs.length === 0) return null
  return (
    <div className="chat-bar flex min-w-0 flex-wrap items-center gap-2">
      {reports ? (
        <div role="group" aria-label="Show in this chat" className="chat-float inline-flex shrink-0 rounded-full p-0.5">
          {CHOICES.map((choice) => (
            <button
              key={choice.show}
              type="button"
              aria-pressed={show === choice.show}
              onClick={() => setShow(id, choice.show)}
              className="min-h-10 rounded-full px-3 text-xs font-medium text-ink-soft hover:text-ink aria-pressed:bg-line/60 aria-pressed:text-ink"
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : null}
      {jobs.length > 0 ? (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="chat-float inline-flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-medium"
            >
              <CalendarClock aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" strokeWidth={1.9} />
              <span className="min-w-0 truncate">
                {coming ? `${coming.job.title}, ${when(coming.at, zone, now)}` : `Jobs (${jobs.length})`}
              </span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-soft" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              sideOffset={6}
              collisionPadding={12}
              aria-label={`Jobs of ${botName(item.title)}`}
              className="z-40 max-h-[min(30rem,70dvh)] w-[min(24rem,calc(100vw_-_1.5rem))] overflow-y-auto rounded-panel border border-line bg-surface px-4 py-3 text-ink shadow-overlay outline-none"
            >
              <h3 className="text-sm font-semibold">Jobs</h3>
              <p className="pb-1 text-xs text-ink-soft">Run now runs a job once and delivers to its usual place.</p>
              <ul className="divide-y divide-line">
                {jobs.map((job) => (
                  <Job key={job.id} job={job} zone={zone} now={now} />
                ))}
              </ul>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </div>
  )
}
