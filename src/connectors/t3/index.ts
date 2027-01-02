import { z } from 'zod'
import { t3ThreadVerdict } from '../../domain/status'
import { AGENTS, type Observation } from '../../domain/types'
import { type ActionTarget, type ItemAction, requireDone } from '../actions'
import { type ConnectorDefinition, instant, parsePayload, parseRows } from '../contract'
import type { McpClient } from '../mcp'
import type { ContentDto } from '../../shared/api'

/** T3 Code can return fewer rows per page than this to keep answers small. */
const PAGE_LIMIT = 100
const ACTIVE = ['preparing', 'queued', 'starting', 'running', 'waiting']
const ENDED = ['completed', 'interrupted', 'cancelled', 'rolled_back']
const TERMINAL = new Set([...ENDED, 'failed'])

const when = z.union([z.string(), z.number()])
const threadRow = z.object({
  threadId: z.string().min(1),
  projectId: z.string(),
  title: z.string(),
  status: z.string(),
  latestRunId: z.string().nullable(),
  waitingForInput: z.boolean().optional(),
  blockedOnThreadWait: z.boolean().optional(),
  pendingBackgroundTasks: z.array(z.unknown()).optional(),
  providerInstanceId: z.string().nullish(),
  parentThreadId: z.string().nullable(),
  relationshipToParent: z.enum(['fork', 'subagent']).nullable(),
  movedTo: z.object({ environmentId: z.string() }).optional(),
  archivedAt: when.nullish(),
  updatedAt: when,
})
const threadPage = z.object({ threads: z.array(z.unknown()), nextCursor: z.number().nullable() })
const projectPage = z.object({ projects: z.array(z.unknown()), nextCursor: z.number().nullable() })
const projectRow = z
  .object({ projectId: z.string().optional(), id: z.string().optional(), title: z.string() })
  .transform((row, context) => {
    const id = row.projectId ?? row.id
    if (id) return { id, title: row.title }
    context.addIssue({ code: 'custom', message: 'missing_id' })
    return z.NEVER
  })

export function toObservation(row: z.infer<typeof threadRow>): Observation {
  const verdict = t3ThreadVerdict({
    status: row.status,
    ...(row.waitingForInput === undefined ? {} : { waitingForInput: row.waitingForInput }),
    ...(row.blockedOnThreadWait === undefined ? {} : { blockedOnThreadWait: row.blockedOnThreadWait }),
    pendingTasks: row.pendingBackgroundTasks?.length ?? 0,
    relationship: row.relationshipToParent,
  })
  const updatedAt = instant(row.updatedAt)
  // The owner can name an instance, so only the known agent in that name is kept.
  const instance = row.providerInstanceId?.toLowerCase() ?? ''
  const agent = AGENTS.find((name) => instance.startsWith(name))
  return {
    ...verdict,
    ...(agent ? { evidence: { ...verdict.evidence, agent } } : {}),
    kind: 'thread',
    nativeKey: row.threadId,
    parentKey: row.relationshipToParent === 'subagent' ? row.parentThreadId : null,
    containerKey: row.projectId,
    title: row.title,
    nativeState: row.status,
    sourceUpdatedAt: updatedAt,
    // The list does not say when a run ended, only when the thread last changed.
    completedAt: null,
    url: null,
    ...(TERMINAL.has(row.status) && row.latestRunId
      ? {
          outcome: {
            executionKey: row.latestRunId,
            state: verdict.state,
            delivery: null,
            completedAt: null,
          },
        }
      : {}),
  }
}

/** Offsets shift while threads change, so a scan is complete only when every page agrees. */
async function readThreads(
  client: McpClient,
  statuses: string[],
  maxPages: number,
  filter: { settled?: boolean; includeSubagents?: boolean } = {},
) {
  const byId = new Map<string, Observation>()
  const retiredKeys: string[] = []
  let rowsSeen = 0
  let complete = true
  let cursor: number | null = 0
  let anchor: string | null = null
  for (let page = 0; cursor !== null; page += 1) {
    if (page === maxPages) {
      complete = false
      break
    }
    const result: z.infer<typeof threadPage> = parsePayload(
      threadPage,
      await client.callTool('t3_thread_list', {
        allProjects: true,
        includeSubagents: true,
        statuses,
        ...filter,
        limit: PAGE_LIMIT,
        cursor,
      }),
    )
    const parsed = parseRows(threadRow, result.threads)
    rowsSeen += result.threads.length
    if (parsed.dropped > 0) complete = false
    // Each page repeats the last row before it. If that row moved, others may be missing.
    if (anchor !== null && parsed.rows[0]?.threadId !== anchor) complete = false
    for (const [index, row] of parsed.rows.entries()) {
      if (anchor !== null && index === 0 && row.threadId === anchor) continue
      if (byId.has(row.threadId)) complete = false
      if (row.movedTo || row.archivedAt) {
        retiredKeys.push(row.threadId)
        continue
      }
      byId.set(row.threadId, toObservation(row))
    }
    if (result.nextCursor !== null && result.nextCursor <= cursor + 1) {
      complete = false
      break
    }
    anchor = parsed.rows.at(-1)?.threadId ?? null
    cursor = result.nextCursor === null ? null : result.nextCursor - 1
  }
  return {
    observations: [...byId.values()],
    retiredKeys,
    rowsSeen,
    extent: complete ? ('complete' as const) : ('partial' as const),
  }
}

const HOSTED_APP = 'https://app.t3.codes'
const LIVE = new Set(['queued', 'running', 'waiting'])
const isOwn = ({ evidence }: ActionTarget) => evidence.relationship !== 'subagent'
/** T3 Code refuses messages to a thread that waits on a question. */
export const asksQuestion = ({ state, evidence }: Pick<ActionTarget, 'state' | 'evidence'>) =>
  state === 'waiting' && evidence.waitKind === 'input'

const actions: readonly ItemAction[] = [
  {
    id: 'message',
    label: 'Send message',
    operation: 't3_thread_send',
    input: { label: 'Message to the agent', maxLength: 20_000 },
    available: (thread) => isOwn(thread) && !asksQuestion(thread),
    async run(client, { nativeKey }, { text, requestId }) {
      requireDone(
        await client.callTool('t3_thread_send', {
          threadId: nativeKey,
          message: text,
          mode: 'auto',
          clientRequestId: requestId,
        }),
      )
      return null
    },
  },
  {
    id: 'settle',
    label: 'Settle',
    operation: 't3_thread_organize',
    available: (thread) => isOwn(thread) && !LIVE.has(thread.state),
    async run(client, { nativeKey }) {
      requireDone(await client.callTool('t3_thread_organize', { threadId: nativeKey, action: 'settle' }))
      return null
    },
  },
  {
    id: 'stop',
    label: 'Stop run',
    operation: 't3_thread_interrupt',
    confirm: 'The agent stops where it is. Work it already saved stays.',
    available: (thread) => isOwn(thread) && LIVE.has(thread.state),
    async run(client, { nativeKey }, { requestId }) {
      requireDone(
        await client.callTool('t3_thread_interrupt', { threadId: nativeKey, clientRequestId: requestId }),
      )
      return null
    },
  },
]

const SPEAKER: Record<string, string> = { user_message: 'You', assistant_message: 'Agent' }
const threadContent = z.object({
  thread: z.object({ model: z.string(), branch: z.string().nullish(), link: z.string().optional() }),
  items: z.array(
    z.object({
      position: z.number(),
      type: z.string(),
      text: z.string().nullable(),
      textTruncated: z.boolean(),
      updatedAt: when,
    }),
  ),
})

/** Only T3 Code's own web app may be linked, whatever the source sends. */
function hostedLink(link: string | undefined): string | null {
  if (!link || !URL.canParse(link)) return null
  const url = new URL(link)
  return url.origin === HOSTED_APP && url.pathname.startsWith('/threads/') ? url.href : null
}

const requestIds = z.object({ requestIds: z.array(z.string().min(1)) })
const pendingQuestion = z.object({
  requestId: z.string(),
  questions: z.array(
    z.object({
      id: z.string(),
      header: z.string(),
      question: z.string(),
      options: z.array(z.object({ label: z.string(), description: z.string(), value: z.string().optional() })),
      multiSelect: z.boolean().optional(),
      allowCustomAnswer: z.boolean().optional(),
      required: z.boolean().optional(),
    }),
  ),
})
export type PendingQuestion = z.infer<typeof pendingQuestion>

/** Oldest open question of a thread, read live and never stored. */
export async function readQuestion(client: McpClient, threadId: string): Promise<PendingQuestion | null> {
  const open = parsePayload(requestIds, await client.callTool('t3_pending_request', { action: 'list', threadId }))
  const [requestId] = open.requestIds
  if (!requestId) return null
  return parsePayload(
    pendingQuestion,
    await client.callTool('t3_pending_request', { action: 'read', threadId, requestId }),
  )
}

export async function answerQuestion(
  client: McpClient,
  threadId: string,
  requestId: string,
  answers: Record<string, string | string[]>,
): Promise<void> {
  requireDone(
    await client.callTool('t3_pending_request', { action: 'respond', threadId, requestId, answers }),
  )
}

export const t3: ConnectorDefinition = {
  provider: 't3',
  label: 'T3 Code',
  era: 'session',
  method: 'oauth',
  contractVersion: 't3-2026-12',
  oauthScopes: ['orchestration:read', 'orchestration:operate'],
  operations: {
    t3_thread_list: {
      label: 'Threads and runs',
      arguments: ['allProjects', 'includeSubagents', 'statuses', 'settled', 'limit', 'cursor'],
    },
    t3_project_list: { label: 'Projects', arguments: ['limit', 'cursor'] },
  },
  actionOperations: {
    t3_pending_request: {
      label: 'Answer questions',
      arguments: ['action', 'threadId', 'requestId', 'answers'],
    },
    t3_thread_send: {
      label: 'Send messages',
      arguments: ['threadId', 'message', 'mode', 'clientRequestId'],
    },
    t3_thread_read: { label: 'Open a thread', arguments: ['threadId', 'view', 'limit', 'maxCharsPerItem'] },
    t3_thread_organize: { label: 'Settle threads', arguments: ['threadId', 'action'] },
    t3_thread_interrupt: { label: 'Stop runs', arguments: ['threadId', 'clientRequestId'] },
    t3_thread_launch: {
      label: 'Start threads',
      arguments: ['projectId', 'title', 'message', 'generateTitle', 'clientRequestId'],
    },
  },
  actions,
  content: {
    operation: 't3_thread_read',
    async read(client, nativeKey) {
      const page = parsePayload(
        threadContent,
        await client.callTool('t3_thread_read', {
          threadId: nativeKey,
          view: 'messages',
          limit: 20,
          maxCharsPerItem: 8_000,
        }),
      )
      const { thread, items } = page
      const facts: ContentDto['facts'] = [{ label: 'Model', value: thread.model }]
      if (thread.branch) facts.push({ label: 'Branch', value: thread.branch })
      return {
        facts,
        messages: items
          .filter((row) => row.text?.trim() && SPEAKER[row.type])
          .sort((a, b) => a.position - b.position)
          .map((row) => ({
            from: SPEAKER[row.type] ?? 'Agent',
            text: row.text ?? '',
            at: instant(row.updatedAt),
            cut: row.textTruncated,
          })),
        link: hostedLink(thread.link),
      }
    },
  },
  create: {
    kind: 'thread',
    identity: 't3_project',
    operation: 't3_thread_launch',
    async run(client, { projectKey, text, requestId }) {
      requireDone(
        await client.callTool('t3_thread_launch', {
          projectId: projectKey,
          title: (text.split('\n')[0] ?? text).slice(0, 80),
          generateTitle: true,
          message: text,
          clientRequestId: requestId,
        }),
      )
    },
  },
  limits: [
    'T3 Code does not issue renewable access. Reconnect when it expires.',
    'T3 Code does not report when a run ended. Ended runs show when they were first observed.',
    'Runs shorter than the check interval can be missed.',
    'A failed subagent run is left to its parent thread and does not count as needing you.',
    'Finished subagent runs are not listed. Their parent thread is.',
  ],
  scopes: [
    {
      name: 'active',
      label: () => 'Active threads in all projects',
      operation: 't3_thread_list',
      intervalMs: 60_000,
      staleMs: 180_000,
      authoritative: true,
      followUp: ['failed', 'ended'],
      read: (client) => readThreads(client, ACTIVE, 6),
    },
    {
      // Kept apart from other endings so that a complete scan can prove "no failures".
      // Settling a thread in T3 Code is the owner's own sign that it is dealt with.
      name: 'failed',
      label: () => 'Failed threads that are not settled, in all projects',
      operation: 't3_thread_list',
      intervalMs: 300_000,
      staleMs: 900_000,
      authoritative: true,
      followUp: ['ended'],
      read: (client) => readThreads(client, ['failed'], 8, { settled: false }),
    },
    {
      name: 'ended',
      label: () => 'Recently finished or stopped threads',
      operation: 't3_thread_list',
      intervalMs: 300_000,
      staleMs: 900_000,
      authoritative: false,
      // Finished subagent runs outnumber the owner's own threads and would push them out.
      read: (client) => readThreads(client, ENDED, 4, { includeSubagents: false }),
    },
    {
      name: 'projects',
      label: () => 'Project directory',
      operation: 't3_project_list',
      intervalMs: 1_800_000,
      staleMs: 5_400_000,
      authoritative: false,
      async read(client) {
        const page = parsePayload(
          projectPage,
          await client.callTool('t3_project_list', { limit: PAGE_LIMIT, cursor: 0 }),
        )
        const parsed = parseRows(projectRow, page.projects)
        return {
          observations: [],
          rowsSeen: page.projects.length,
          extent: page.nextCursor === null && parsed.dropped === 0 ? 'complete' : 'partial',
          identities: parsed.rows.map((row) => ({
            type: 't3_project' as const,
            nativeId: row.id,
            label: row.title,
            slug: null,
          })),
        }
      },
    },
  ],
}
