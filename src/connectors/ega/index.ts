import { z } from 'zod'
import { egaTaskVerdict } from '../../domain/status'
import { isPlanDate } from '../../domain/time'
import type { Observation, PlanBlock, PlanEntry } from '../../domain/types'
import { type ActionTarget, type ItemAction, requireDone } from '../actions'
import {
  type ConnectorDefinition,
  type ScopeRequest,
  buildLink,
  instant,
  parsePayload,
  parseRows,
} from '../contract'
import { ConnectorError } from '../errors'
import type { McpClient } from '../mcp'
import type { ContentDto } from '../../shared/api'

const PAGE_LIMIT = 100

const taskFields = {
  id: z.string().min(1),
  title: z.string(),
  status: z.string(),
  priority: z.string().optional(),
  blockedReason: z.string().nullish(),
  dueDate: z.string().nullish(),
  plannedForDate: z.string().nullish(),
  completedAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
}
const listedTask = z.object({ ...taskFields, projectId: z.string(), archivedAt: z.string().nullish() })
const plannedTask = z.object({ ...taskFields, projectSlug: z.string().nullish() })
type TaskRow = z.infer<z.ZodObject<typeof taskFields>>

const taskList = z.object({ ok: z.literal(true), tasks: z.array(z.unknown()) })
const projectList = z.object({ ok: z.literal(true), projects: z.array(z.unknown()) })
const projectRow = z.object({ id: z.string().min(1), name: z.string(), slug: z.string().nullish() })
const rows = z.array(z.unknown()).default([])
const todayPlan = z.object({
  ok: z.literal(true),
  today: z.string().refine(isPlanDate),
  sections: z.object({ planned: rows, inProgress: rows, blocked: rows, completed: rows }),
  suggestions: z.object({ pinned: rows, inProgress: rows }),
  summary: z.object({ trackedTodaySeconds: z.number().nullish() }).nullish(),
  activeTimer: z.object({ sessionId: z.string().optional(), taskId: z.string(), startedAt: z.string().nullish() }).nullish(),
})

function planDate(value: string | null | undefined): string | null {
  const date = value?.slice(0, 10)
  return date && isPlanDate(date) ? date : null
}

function toObservation(row: TaskRow, request: ScopeRequest): Observation {
  const verdict = egaTaskVerdict({
    status: row.status,
    ...(row.priority === undefined ? {} : { priority: row.priority }),
    hasBlockedReason: Boolean(row.blockedReason),
    plannedFor: planDate(row.plannedForDate),
  })
  const completedAt = instant(row.completedAt)
  return {
    ...verdict,
    kind: 'task',
    nativeKey: row.id,
    title: row.title,
    nativeState: row.status,
    dueDate: planDate(row.dueDate),
    sourceUpdatedAt: instant(row.updatedAt),
    completedAt,
    url: buildLink(request.linkOrigin, '/tasks', { task: row.id }),
    ...(verdict.state === 'completed' && completedAt !== null
      ? {
          outcome: {
            executionKey: `done:${completedAt}`,
            state: 'completed' as const,
            delivery: null,
            completedAt,
          },
        }
      : {}),
  }
}

const SPLITS: Record<string, unknown>[][] = [
  ['low', 'medium', 'high', 'urgent'].map((priority) => ({ priority })),
  [{ planned: true }, { planned: false }],
]

/**
 * EGA House rejects its own answer when one task in it has an ID outside RFC 9562,
 * and then sends none of the list. Smaller lists keep such a task from hiding the rest.
 */
async function listTasks(
  client: McpClient,
  filter: Record<string, unknown>,
  depth = 0,
): Promise<{ tasks: unknown[]; incomplete: boolean }> {
  try {
    const page = parsePayload(
      taskList,
      await client.callTool('ega_list_tasks', { ...filter, includeArchived: false, limit: PAGE_LIMIT }),
    )
    return { tasks: page.tasks, incomplete: page.tasks.length >= PAGE_LIMIT }
  } catch (error) {
    if (!(error instanceof ConnectorError) || !error.detail?.startsWith('invalid_output')) throw error
    const split = SPLITS[depth]
    if (!split) return { tasks: [], incomplete: true }
    const tasks: unknown[] = []
    for (const part of split) tasks.push(...(await listTasks(client, { ...filter, ...part }, depth + 1)).tasks)
    return { tasks, incomplete: true }
  }
}

async function readTasks(client: McpClient, request: ScopeRequest, filters: Record<string, unknown>[]) {
  const byId = new Map<string, Observation>()
  let rowsSeen = 0
  let complete = true
  for (const filter of filters) {
    const page = await listTasks(client, filter)
    if (page.incomplete) complete = false
    const parsed = parseRows(listedTask, page.tasks)
    rowsSeen += page.tasks.length
    if (page.tasks.length >= PAGE_LIMIT || parsed.dropped > 0) complete = false
    for (const row of parsed.rows) {
      if (row.archivedAt) continue
      byId.set(row.id, { ...toObservation(row, request), containerKey: row.projectId })
    }
  }
  return {
    observations: [...byId.values()],
    rowsSeen,
    extent: complete ? ('complete' as const) : ('partial' as const),
  }
}

const taskDetail = z.object({
  task: z.object({
    description: z.string().nullish(),
    blockedReason: z.string().nullish(),
    goalTitle: z.string().nullish(),
    estimateMinutes: z.number().nullish(),
  }),
})

const isOpen = ({ state }: ActionTarget) =>
  state === 'todo' || state === 'in_progress' || state === 'review' || state === 'blocked'

const setStatus = (id: string, label: string, status: string, available: ItemAction['available']): ItemAction => ({
  id,
  label,
  operation: 'ega_update_task',
  available,
  async run(client, { nativeKey, state }, { requestId }) {
    requireDone(
      await client.callTool('ega_update_task', {
        taskId: nativeKey,
        status,
        ...(state === 'blocked' ? { blockedReason: null } : {}),
        operationId: requestId,
      }),
    )
    return null
  },
})

/** Read when the owner acts, because a stored session may already be over. */
async function activeTimer(client: McpClient) {
  return parsePayload(todayPlan, await client.callTool('ega_get_today_plan', {})).activeTimer
}

const actions: readonly ItemAction[] = [
  setStatus('done', 'Mark done', 'done', isOpen),
  setStatus('start', 'Set in progress', 'in_progress', (task) => isOpen(task) && task.state !== 'in_progress'),
  setStatus('reopen', 'Reopen', 'todo', ({ state }) => state === 'completed' || state === 'cancelled'),
  {
    id: 'timer-start',
    label: 'Start timer',
    operation: 'ega_start_timer',
    available: (task) => isOpen(task) && !task.timerRunning,
    async run(client, { nativeKey }, { requestId }) {
      const running = await activeTimer(client)
      if (running?.taskId === nativeKey) return null
      requireDone(
        await client.callTool('ega_start_timer', {
          taskId: nativeKey,
          ...(running?.sessionId ? { switchFromSessionId: running.sessionId } : {}),
          operationId: requestId,
        }),
      )
      return null
    },
  },
  {
    id: 'timer-stop',
    label: 'Stop timer',
    operation: 'ega_stop_timer',
    available: ({ timerRunning }) => timerRunning,
    async run(client, { nativeKey }, { requestId }) {
      const running = await activeTimer(client)
      // Another task's timer is not the one the owner asked to stop.
      if (running?.taskId !== nativeKey || !running.sessionId) return null
      requireDone(
        await client.callTool('ega_stop_timer', { sessionId: running.sessionId, operationId: requestId }),
      )
      return null
    },
  },
  {
    id: 'plan',
    label: 'Plan for today',
    operation: 'ega_plan_task_for_today',
    available: (task) => isOpen(task) && task.evidence.plannedFor !== task.today,
    async run(client, { nativeKey, today }, { requestId }) {
      requireDone(
        await client.callTool('ega_plan_task_for_today', {
          taskId: nativeKey,
          date: today,
          operationId: requestId,
        }),
      )
      return null
    },
  },
  {
    id: 'unplan',
    label: 'Take out of today',
    operation: 'ega_remove_task_from_today',
    available: (task) => isOpen(task) && task.evidence.plannedFor === task.today,
    async run(client, { nativeKey }, { requestId }) {
      requireDone(
        await client.callTool('ega_remove_task_from_today', { taskId: nativeKey, operationId: requestId }),
      )
      return null
    },
  },
  {
    id: 'block',
    label: 'Mark blocked',
    operation: 'ega_update_task',
    input: { label: 'What blocks it?', maxLength: 2000 },
    available: (task) => isOpen(task) && task.state !== 'blocked',
    async run(client, { nativeKey }, { text, requestId }) {
      requireDone(
        await client.callTool('ega_update_task', {
          taskId: nativeKey,
          status: 'blocked',
          blockedReason: text,
          operationId: requestId,
        }),
      )
      return null
    },
  },
]

export const ega: ConnectorDefinition = {
  provider: 'ega',
  label: 'EGA House',
  era: 'stateless',
  method: 'oauth',
  contractVersion: 'ega-2026-12',
  // Access is set by the permission profile chosen on the consent page.
  oauthScopes: [],
  operations: {
    ega_get_today_plan: { label: "Today's plan and timer", arguments: [] },
    ega_list_tasks: { label: 'Tasks', arguments: ['status', 'hasDueDate', 'priority', 'planned', 'includeArchived', 'limit'] },
    ega_list_projects: { label: 'Projects', arguments: ['limit'] },
  },
  actionOperations: {
    ega_update_task: { label: 'Change tasks', arguments: ['taskId', 'status', 'blockedReason', 'operationId'] },
    ega_create_task: { label: 'Create tasks', arguments: ['title', 'projectId', 'dueDate', 'operationId'] },
    ega_plan_task_for_today: { label: 'Plan a task for today', arguments: ['taskId', 'date', 'operationId'] },
    ega_remove_task_from_today: { label: 'Take a task out of today', arguments: ['taskId', 'operationId'] },
    ega_start_timer: { label: 'Start the timer', arguments: ['taskId', 'switchFromSessionId', 'operationId'] },
    ega_get_task: { label: 'Open a task', arguments: ['taskId'] },
    ega_stop_timer: { label: 'Stop the timer', arguments: ['sessionId', 'operationId'] },
  },
  actions,
  content: {
    operation: 'ega_get_task',
    async read(client, nativeKey) {
      const { task } = parsePayload(taskDetail, await client.callTool('ega_get_task', { taskId: nativeKey }))
      const facts: ContentDto['facts'] = []
      if (task.goalTitle) facts.push({ label: 'Goal', value: task.goalTitle })
      if (task.estimateMinutes) facts.push({ label: 'Estimate', value: `${task.estimateMinutes} min` })
      const messages: ContentDto['messages'] = []
      if (task.blockedReason) messages.push({ from: 'Blocked by', text: task.blockedReason, at: null, cut: false })
      if (task.description) messages.push({ from: 'Description', text: task.description, at: null, cut: false })
      return { facts, messages, link: null }
    },
  },
  create: {
    kind: 'task',
    identity: 'ega_project',
    operation: 'ega_create_task',
    async run(client, { projectKey, text, dueDate, requestId }) {
      requireDone(
        await client.callTool('ega_create_task', {
          title: text,
          projectId: projectKey,
          ...(dueDate ? { dueDate } : {}),
          operationId: requestId,
        }),
      )
    },
  },
  limits: [
    'EGA House cannot send a task whose ID is not a standard UUID. Such a task and a few beside it can be missing.',
    'Each task list stops at 100 rows. A full list is shown as partial.',
  ],
  scopes: [
    {
      name: 'today',
      label: () => "Today's plan",
      operation: 'ega_get_today_plan',
      intervalMs: 60_000,
      staleMs: 180_000,
      authoritative: true,
      followUp: ['tasks', 'backlog', 'done'],
      async read(client, request) {
        const plan = parsePayload(todayPlan, await client.callTool('ega_get_today_plan', {}))
        const observations = new Map<string, Observation>()
        const entries: PlanEntry[] = []
        let rowsSeen = 0
        let dropped = 0
        const collect = (source: unknown[]) => {
          const parsed = parseRows(plannedTask, source)
          rowsSeen += source.length
          dropped += parsed.dropped
          for (const row of parsed.rows) {
            if (observations.has(row.id)) continue
            observations.set(row.id, {
              ...toObservation(row, request),
              ...(row.projectSlug ? { containerSlug: row.projectSlug } : {}),
            })
          }
          return parsed.rows
        }
        const sections: [PlanBlock, unknown[]][] = [
          ['in_progress', plan.sections.inProgress],
          ['planned', plan.sections.planned],
          ['blocked', plan.sections.blocked],
          ['completed', plan.sections.completed],
        ]
        const selected = new Set<string>()
        for (const [block, source] of sections) {
          for (const row of collect(source)) {
            if (selected.has(row.id)) continue
            selected.add(row.id)
            entries.push({ taskKey: row.id, position: entries.length, block })
          }
        }
        const suggestions = [
          ...collect(plan.suggestions.pinned),
          ...collect(plan.suggestions.inProgress),
        ]
          .map((row) => row.id)
          .filter((id, index, all) => !selected.has(id) && all.indexOf(id) === index)
        return {
          observations: [...observations.values()],
          rowsSeen,
          extent: dropped === 0 ? 'complete' : 'partial',
          plan: {
            date: plan.today,
            entries,
            suggestions,
            timer: plan.activeTimer
              ? { taskKey: plan.activeTimer.taskId, startedAt: instant(plan.activeTimer.startedAt) }
              : plan.activeTimer,
            trackedSeconds: plan.summary?.trackedTodaySeconds ?? null,
          },
        }
      },
    },
    {
      name: 'tasks',
      label: () => 'Blocked, in progress, in review and dated to-do tasks',
      operation: 'ega_list_tasks',
      intervalMs: 300_000,
      staleMs: 900_000,
      authoritative: true,
      followUp: ['backlog', 'done'],
      read: (client, request) =>
        readTasks(client, request, [
          { status: 'blocked' },
          { status: 'in_progress' },
          { status: 'review' },
          { status: 'todo', hasDueDate: true },
        ]),
    },
    {
      // Kept apart so that a long backlog cannot make the dated tasks partial.
      name: 'backlog',
      label: () => 'To-do tasks without a due date',
      operation: 'ega_list_tasks',
      intervalMs: 600_000,
      staleMs: 1_800_000,
      authoritative: true,
      followUp: ['tasks', 'done'],
      read: (client, request) => readTasks(client, request, [{ status: 'todo', hasDueDate: false }]),
    },
    {
      name: 'done',
      label: () => 'Recently listed completed tasks, up to 100',
      operation: 'ega_list_tasks',
      intervalMs: 300_000,
      staleMs: 900_000,
      authoritative: false,
      read: (client, request) => readTasks(client, request, [{ status: 'done' }]),
    },
    {
      name: 'projects',
      label: () => 'Project directory',
      operation: 'ega_list_projects',
      intervalMs: 1_800_000,
      staleMs: 5_400_000,
      authoritative: false,
      async read(client) {
        const page = parsePayload(
          projectList,
          await client.callTool('ega_list_projects', { limit: PAGE_LIMIT }),
        )
        const parsed = parseRows(projectRow, page.projects)
        return {
          observations: [],
          rowsSeen: page.projects.length,
          extent: page.projects.length < PAGE_LIMIT && parsed.dropped === 0 ? 'complete' : 'partial',
          identities: parsed.rows.map((row) => ({
            type: 'ega_project' as const,
            nativeId: row.id,
            label: row.name,
            slug: row.slug ?? null,
          })),
        }
      },
    },
  ],
}
