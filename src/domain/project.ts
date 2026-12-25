import type { ItemKind } from './types'

export type LinkTarget = { project_id: string | null; explicit: number }
export type LinkIndex = ReadonlyMap<string, LinkTarget>

export const linkKey = (type: string, nativeId: string) => `${type}\u0000${nativeId}`

const CONTAINER_TYPE: Record<ItemKind, string | null> = {
  task: 'ega_project',
  thread: 't3_project',
  job: 'hermes_bot',
  bot: 'hermes_bot',
  incident: 'hermes_bot',
}

/** Item override, then job, then the source project or a bot the owner mapped as a whole. */
export function resolveProject(
  links: LinkIndex,
  item: { kind: ItemKind; nativeKey: string; parentKey: string | null; containerKey: string | null },
): string | null {
  const override = links.get(linkKey('item', `${item.kind}:${item.nativeKey}`))
  if (override && (override.project_id || override.explicit)) return override.project_id

  const jobKey = item.kind === 'job' ? item.nativeKey : item.kind === 'incident' ? item.parentKey : null
  const job = jobKey ? links.get(linkKey('hermes_job', jobKey)) : undefined
  if (job?.project_id) return job.project_id

  const type = CONTAINER_TYPE[item.kind]
  if (!type || !item.containerKey) return null
  return links.get(linkKey(type, item.containerKey))?.project_id ?? null
}

const ALIAS_NOUN: Record<string, string> = {
  task: 'Task',
  thread: 'Thread',
  job: 'Job',
  bot: 'Bot',
  incident: 'Incident',
  ega_project: 'EGA project',
  t3_project: 'T3 project',
  hermes_bot: 'Bot',
  hermes_job: 'Job',
}

/** Stable, meaningless name shown while source titles stay private. */
export function aliasFor(kind: string, localId: string): string {
  return `${ALIAS_NOUN[kind] ?? 'Item'} ${localId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()}`
}
