import { z } from 'zod'
import { egaTaskVerdict } from '../../domain/status'
import { isPlanDate } from '../../domain/time'
import type { Observation, PlanBlock, PlanEntry } from '../../domain/types'
import {
  type ConnectorDefinition,
  type ScopeRequest,
  buildLink,
  instant,
  parsePayload,
  parseRows,
} from '../contract'
import type { McpClient } from '../mcp'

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
  activeTimer: z.object({ taskId: z.string(), startedAt: z.string().nullish() }).nullish(),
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

async function readTasks(client: McpClient, request: ScopeRequest, filters: Record<string, unknown>[]) {
  const byId = new Map<string, Observation>()
  let rowsSeen = 0
  let complete = true
  for (const filter of filters) {
    const page = parsePayload(
      taskList,
      await client.callTool('ega_list_tasks', {
        ...filter,
        includeArchived: false,
        limit: PAGE_LIMIT,
      }),
    )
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

export const ega: ConnectorDefinition = {
  provider: 'ega',
  label: 'EGA House',
  era: 'stateless',
  method: 'oauth',
  contractVersion: 'ega-2026-12',
  // Access is limited by the permission profile chosen on the consent page.
  readScopes: [],
  operations: {
    ega_get_today_plan: { label: "Today's plan and timer", arguments: [] },
    ega_list_tasks: { label: 'Tasks', arguments: ['status', 'hasDueDate', 'includeArchived', 'limit'] },
    ega_list_projects: { label: 'Projects', arguments: ['limit'] },
  },
  limits: [
    'Each task list stops at 100 rows. A full list is shown as partial.',
    'To-do tasks without a due date are read only when they are in the plan for today.',
  ],
  scopes: [
    {
      name: 'today',
      label: () => "Today's plan",
      operation: 'ega_get_today_plan',
      intervalMs: 60_000,
      staleMs: 180_000,
      authoritative: true,
      followUp: ['tasks', 'done'],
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
      followUp: ['done'],
      read: (client, request) =>
        readTasks(client, request, [
          { status: 'blocked' },
          { status: 'in_progress' },
          { status: 'review' },
          { status: 'todo', hasDueDate: true },
        ]),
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
