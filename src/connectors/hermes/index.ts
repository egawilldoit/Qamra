import { z } from 'zod'
import { hermesBotVerdict, hermesIncidentVerdict, hermesJobVerdict } from '../../domain/status'
import type { Observation, Outcome } from '../../domain/types'
import { type ActionTarget, ActionRefused, type ItemAction, requireDone } from '../actions'
import { type ConnectorDefinition, instant, parsePayload, parseRows } from '../contract'
import { ConnectorError } from '../errors'

const INCIDENT_LIMIT = 200
const MAX_EVENT_PAGES = 4
const BOT_NAME = /^[A-Za-z0-9_-]{1,64}$/

const when = z.union([z.string(), z.number()]).nullish()
const botList = z.object({ bots: z.array(z.unknown()) })
const botRow = z.object({ name: z.string().regex(BOT_NAME) })
const botStatus = z.object({
  bot: z.string(),
  status: z.string(),
  served: z.boolean().nullable(),
  parked: z.boolean(),
  heartbeat_fresh: z.boolean().nullish(),
})
const jobList = z.object({ bot: z.string(), jobs: z.array(z.unknown()) })
const jobRow = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  state: z.string().nullish(),
  enabled: z.boolean(),
  schedule_display: z.string().nullish(),
  next_run_at: when,
  last_run_at: when,
  last_successful_execution_at: when,
  execution_status: z.string(),
  delivery_status: z.string(),
  missed: z.boolean(),
  missed_runs: z.number(),
})
const incidentPage = z.object({
  incidents: z.array(z.unknown()),
  events: z.array(z.unknown()),
  next_cursor: z.number().int().nonnegative(),
})
const incidentRow = z.object({
  id: z.string().min(1),
  subject_key: z.string(),
  bot: z.string(),
  kind: z.string(),
  state: z.string(),
  opened_at: when,
})
const incidentEvent = z.object({
  cursor: z.number(),
  incident_id: z.string().min(1),
  bot: z.string(),
  kind: z.string(),
  event_type: z.string(),
  created_at: when,
})

const jobKey = (bot: string, id: string) => `${bot}/${id}`

function toJob(bot: string, row: z.infer<typeof jobRow>): Observation {
  const lastRunAt = instant(row.last_run_at)
  const lastSuccessAt = instant(row.last_successful_execution_at)
  const verdict = hermesJobVerdict({
    enabled: row.enabled,
    state: row.state ?? null,
    executionStatus: row.execution_status,
    deliveryStatus: row.delivery_status,
    missed: row.missed,
    missedRuns: row.missed_runs,
    // Free-form schedules can hold private text; keep cron-like values only.
    schedule: /^[\d*/,\-\sA-Za-z:]{1,40}$/.test(row.schedule_display ?? '')
      ? (row.schedule_display ?? null)
      : null,
    nextRunAt: instant(row.next_run_at),
    lastRunAt,
    lastSuccessAt,
  })
  let outcome: Outcome | undefined
  if (['completed', 'succeeded', 'success'].includes(row.execution_status) && lastSuccessAt !== null) {
    outcome = {
      executionKey: `success:${lastSuccessAt}`,
      state: 'completed',
      delivery: verdict.delivery,
      completedAt: lastSuccessAt,
    }
  } else if (['failed', 'error'].includes(row.execution_status) && lastRunAt !== null) {
    outcome = {
      executionKey: `run:${lastRunAt}`,
      state: 'failed',
      delivery: verdict.delivery,
      completedAt: null,
    }
  }
  return {
    ...verdict,
    kind: 'job',
    nativeKey: jobKey(bot, row.id),
    parentKey: null,
    containerKey: bot,
    title: row.name ?? undefined,
    nativeState: row.execution_status,
    sourceUpdatedAt: lastRunAt,
    completedAt: lastSuccessAt,
    url: null,
    ...(outcome ? { outcome } : {}),
  }
}

/** Job incidents name their job as '<bot>:<check>:<job>', which groups them under it. */
function relatedJob(bot: string, subject: string): string | null {
  const match = /^[^:]+:(?:delivery|execution):(.+)$/.exec(subject)
  return match?.[1] ? jobKey(bot, match[1]) : null
}

const jobAction = (
  id: string,
  label: string,
  operation: string,
  available: ItemAction['available'],
  confirm?: string,
): ItemAction => ({
  id,
  label,
  operation,
  ...(confirm ? { confirm } : {}),
  available: (target) => target.kind === 'job' && available(target),
  async run(client, { nativeKey, containerKey }) {
    const bot = containerKey ?? ''
    requireDone(
      await client.callTool(operation, {
        bot,
        job_id: nativeKey.slice(bot.length + 1),
        dry_run: false,
      }),
    )
    return null
  },
})

const botAction = (
  id: string,
  label: string,
  operation: string,
  available: (target: ActionTarget) => boolean,
  confirm?: string,
): ItemAction => ({
  id,
  label,
  operation,
  ...(confirm ? { confirm } : {}),
  available: (target) => target.kind === 'bot' && available(target),
  async run(client, { nativeKey }) {
    requireDone(await client.callTool(operation, { bot: nativeKey, dry_run: false }))
    return null
  },
})

/** Below the gateway's own ceiling of 45 seconds. */
const ASK_WAIT_SECONDS = 40
const askResult = z.object({ status: z.string(), result: z.unknown().optional() })

const isPaused = ({ state }: ActionTarget) => state === 'paused'

const actions: readonly ItemAction[] = [
  {
    id: 'ask',
    label: 'Ask',
    operation: 'ask_bot',
    input: { label: 'Message to the bot', maxLength: 12_000 },
    available: (target) => target.kind === 'bot' && !isPaused(target),
    async run(client, { nativeKey }, { text, requestId }) {
      const payload = await client.callTool('ask_bot', {
        bot: nativeKey,
        message: text,
        request_id: requestId,
        wait_seconds: ASK_WAIT_SECONDS,
      })
      requireDone(payload)
      const { status, result } = parsePayload(askResult, payload)
      if (status === 'pending' || status === 'running') {
        return 'The bot is still working. Qamra does not wait longer, so look for the answer in Hermes.'
      }
      if (status !== 'completed') throw new ActionRefused('The bot did not finish. Check it in Hermes.')
      return typeof result === 'string' && result.trim() ? result : 'The bot finished without a text answer.'
    },
  },
  jobAction(
    'run',
    'Run now',
    'run_bot_job',
    (job) => !isPaused(job),
    'The job runs once now and delivers to its usual place.',
  ),
  jobAction('redeliver', 'Deliver again', 'retry_job_delivery', (job) => job.delivery === 'failed'),
  jobAction('pause', 'Pause', 'pause_bot_job', (job) => !isPaused(job)),
  jobAction('resume', 'Resume', 'resume_bot_job', isPaused),
  botAction('pause', 'Pause bot', 'pause_bot', (bot) => !isPaused(bot), 'The bot takes no new work until you resume it.'),
  botAction('resume', 'Resume bot', 'resume_bot', isPaused),
]

export const hermes: ConnectorDefinition = {
  provider: 'hermes',
  label: 'Hermes',
  era: 'session',
  method: 'private',
  contractVersion: 'hermes-2026-12',
  oauthScopes: [],
  operations: {
    list_bots: { label: 'Bots', arguments: [] },
    get_bot_status: { label: 'Bot health', arguments: ['bot'] },
    list_bot_jobs: { label: 'Jobs and deliveries', arguments: ['bot'] },
    list_incidents: { label: 'Incidents', arguments: ['state', 'since_cursor', 'limit'] },
  },
  actionOperations: {
    ask_bot: { label: 'Ask a bot', arguments: ['bot', 'message', 'request_id', 'wait_seconds'] },
    run_bot_job: { label: 'Run jobs', arguments: ['bot', 'job_id', 'dry_run'] },
    pause_bot_job: { label: 'Pause jobs', arguments: ['bot', 'job_id', 'dry_run'] },
    resume_bot_job: { label: 'Resume jobs', arguments: ['bot', 'job_id', 'dry_run'] },
    retry_job_delivery: { label: 'Deliver again', arguments: ['bot', 'job_id', 'dry_run'] },
    pause_bot: { label: 'Pause bots', arguments: ['bot', 'dry_run'] },
    resume_bot: { label: 'Resume bots', arguments: ['bot', 'dry_run'] },
  },
  actions,
  limits: [
    'Incident evaluation is unverified. An empty incident list does not prove health.',
    'Only the latest execution of each job is visible, so short runs can be missed.',
    'Hermes has no web links for jobs.',
  ],
  scopes: [
    {
      name: 'bots',
      label: () => 'Approved bots',
      operation: 'list_bots',
      intervalMs: 1_800_000,
      staleMs: 5_400_000,
      authoritative: false,
      async read(client) {
        const page = parsePayload(botList, await client.callTool('list_bots', {}))
        const parsed = parseRows(botRow, page.bots)
        return {
          observations: [],
          rowsSeen: page.bots.length,
          extent: parsed.dropped === 0 ? 'complete' : 'partial',
          targets: parsed.rows.map((row) => row.name),
          identities: parsed.rows.map((row) => ({
            type: 'hermes_bot' as const,
            nativeId: row.name,
            label: row.name,
            slug: null,
          })),
        }
      },
    },
    {
      name: 'bot',
      label: (target) => `Jobs and health for ${target}`,
      operation: 'list_bot_jobs',
      perTarget: true,
      // A pass takes five scopes a minute for all sources, so many bots must fit beside the rest.
      intervalMs: 300_000,
      staleMs: 900_000,
      authoritative: true,
      async read(client, { target }) {
        const status = parsePayload(botStatus, await client.callTool('get_bot_status', { bot: target }))
        const page = parsePayload(jobList, await client.callTool('list_bot_jobs', { bot: target }))
        if (status.bot !== target || page.bot !== target) throw new ConnectorError('contract_mismatch')
        const parsed = parseRows(jobRow, page.jobs)
        const bot: Observation = {
          ...hermesBotVerdict({
            status: status.status,
            served: status.served,
            parked: status.parked,
            heartbeatFresh: status.heartbeat_fresh ?? false,
          }),
          kind: 'bot',
          nativeKey: target,
          containerKey: target,
          title: target,
          nativeState: status.status,
          url: null,
        }
        return {
          observations: [bot, ...parsed.rows.map((row) => toJob(target, row))],
          rowsSeen: page.jobs.length + 1,
          extent: parsed.dropped === 0 ? 'complete' : 'partial',
          identities: parsed.rows.map((row) => ({
            type: 'hermes_job' as const,
            nativeId: jobKey(target, row.id),
            label: row.name ?? row.id,
            slug: null,
          })),
        }
      },
    },
    {
      name: 'incidents',
      label: () => 'Open incidents for approved bots',
      operation: 'list_incidents',
      intervalMs: 180_000,
      staleMs: 540_000,
      authoritative: true,
      async read(client, request) {
        const observations = new Map<string, Observation>()
        let cursor = Number(request.cursor ?? 0)
        let rowsSeen = 0
        let complete = false
        for (let pass = 0; pass < MAX_EVENT_PAGES; pass += 1) {
          const page = parsePayload(
            incidentPage,
            await client.callTool('list_incidents', {
              state: 'open',
              since_cursor: cursor,
              limit: INCIDENT_LIMIT,
            }),
          )
          const events = parseRows(incidentEvent, page.events)
          const open = parseRows(incidentRow, page.incidents)
          rowsSeen += page.events.length + page.incidents.length
          for (const event of events.rows) {
            if (event.event_type !== 'recovery') continue
            observations.set(event.incident_id, {
              ...hermesIncidentVerdict({ state: 'resolved', kind: event.kind }),
              kind: 'incident',
              nativeKey: event.incident_id,
              containerKey: event.bot || null,
              nativeState: 'resolved',
              sourceUpdatedAt: instant(event.created_at),
              url: null,
            })
          }
          // The open list is current state, so it wins over older events.
          for (const row of open.rows) {
            observations.set(row.id, {
              ...hermesIncidentVerdict({ state: row.state, kind: row.kind }),
              kind: 'incident',
              nativeKey: row.id,
              parentKey: relatedJob(row.bot, row.subject_key),
              containerKey: row.bot || null,
              nativeState: row.state,
              sourceUpdatedAt: instant(row.opened_at),
              url: null,
            })
          }
          const drained = page.events.length < INCIDENT_LIMIT
          if (!drained && page.next_cursor <= cursor) throw new ConnectorError('contract_mismatch')
          cursor = Math.max(cursor, page.next_cursor)
          if (drained) {
            complete =
              page.incidents.length < INCIDENT_LIMIT && events.dropped === 0 && open.dropped === 0
            break
          }
        }
        return {
          observations: [...observations.values()],
          rowsSeen,
          extent: complete ? 'complete' : 'partial',
          cursor: String(cursor),
        }
      },
    },
  ],
}
