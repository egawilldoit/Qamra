import { z } from 'zod'
import { t3ThreadVerdict } from '../../domain/status'
import type { Observation } from '../../domain/types'
import { type ConnectorDefinition, instant, parsePayload, parseRows } from '../contract'
import type { McpClient } from '../mcp'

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

function toObservation(row: z.infer<typeof threadRow>): Observation {
  const verdict = t3ThreadVerdict({
    status: row.status,
    ...(row.waitingForInput === undefined ? {} : { waitingForInput: row.waitingForInput }),
    ...(row.blockedOnThreadWait === undefined ? {} : { blockedOnThreadWait: row.blockedOnThreadWait }),
    pendingTasks: row.pendingBackgroundTasks?.length ?? 0,
    relationship: row.relationshipToParent,
  })
  const updatedAt = instant(row.updatedAt)
  return {
    ...verdict,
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
  filter: { settled?: boolean } = {},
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

export const t3: ConnectorDefinition = {
  provider: 't3',
  label: 'T3 Code',
  era: 'session',
  method: 'oauth',
  contractVersion: 't3-2026-12',
  readScopes: ['orchestration:read'],
  operations: {
    t3_thread_list: {
      label: 'Threads and runs',
      arguments: ['allProjects', 'includeSubagents', 'statuses', 'settled', 'limit', 'cursor'],
    },
    t3_project_list: { label: 'Projects', arguments: ['limit', 'cursor'] },
  },
  limits: [
    'T3 Code does not issue renewable access. Reconnect when it expires.',
    'T3 Code does not report when a run ended. Ended runs show when they were first observed.',
    'Runs shorter than the check interval can be missed.',
    'A failed subagent run is left to its parent thread and does not count as needing you.',
    'Threads have no web link yet. Open them in T3 Code.',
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
      read: (client) => readThreads(client, ENDED, 4),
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
