import { isInFlightState } from '../../domain/status'
import type { FamilyDto, ItemDto } from '../../shared/api'
import { plural } from './format'

/** One running job, with the helpers it started below it. */
export type WorkNode = { item: ItemDto; helpers: WorkNode[]; orphan: boolean }

type Phase = 'asks' | 'running' | 'queued' | 'waiting' | 'known' | 'ended'
const PHASES: readonly Phase[] = ['asks', 'running', 'queued', 'waiting', 'known', 'ended']

/** Old rows are only last known, and a starter that ended is never shown as running. */
export function phaseOf(item: ItemDto): Phase {
  const pending = item.state === 'completed' && (item.evidence.pendingWork ?? 0) > 0
  if (item.retired || !(isInFlightState(item.state) || pending)) return 'ended'
  if (item.reasons.includes('input_requested')) return 'asks'
  if (item.freshness !== 'fresh') return 'known'
  if (item.state === 'running' || item.state === 'queued') return item.state
  return 'waiting'
}

export const countRunning = (items: readonly ItemDto[]) => items.filter((item) => phaseOf(item) === 'running').length

const everyone = (node: WorkNode): ItemDto[] => [node.item, ...node.helpers.flatMap(everyone)]
const rank = (node: WorkNode) => Math.min(...everyone(node).map((item) => PHASES.indexOf(phaseOf(item))))
const startOf = (node: WorkNode) =>
  node.item.runningSince ?? Math.min(...everyone(node).map((item) => item.runningSince ?? Infinity))

/** Most urgent first. Inside one rank the order is by start, so rows do not jump at every sync. */
function inOrder(nodes: WorkNode[], newestFirst: boolean): WorkNode[] {
  const keyed = nodes.map((node) => ({ node, rank: rank(node), start: startOf(node) }))
  keyed.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank
    if (a.start !== b.start) {
      if (!Number.isFinite(a.start)) return 1
      if (!Number.isFinite(b.start)) return -1
      return newestFirst ? b.start - a.start : a.start - b.start
    }
    return a.node.item.id < b.node.item.id ? -1 : 1
  })
  return keyed.map(({ node }) => node)
}

/** Builds families from the links the source reported, and only from those. */
export function groupWorking(rows: readonly ItemDto[], family?: FamilyDto): WorkNode[] {
  const items = new Map([...(family?.starters ?? []), ...rows].map((item) => [item.id, item]))
  const parentOf = (id: string) => {
    const parent = family?.parentOf[id]
    return parent !== undefined && items.has(parent) ? parent : null
  }
  const children = new Map<string, ItemDto[]>()
  const roots: ItemDto[] = []
  for (const item of items.values()) {
    const seen = new Set([item.id])
    let above = parentOf(item.id)
    while (above !== null && !seen.has(above)) {
      seen.add(above)
      above = parentOf(above)
    }
    const parent = parentOf(item.id)
    // A loop has no top, so its rows stand alone instead of disappearing.
    if (parent === null || above !== null) roots.push(item)
    else children.set(parent, [...(children.get(parent) ?? []), item])
  }
  const build = (item: ItemDto, top: boolean): WorkNode => ({
    item,
    helpers: inOrder((children.get(item.id) ?? []).map((child) => build(child, false)), false),
    orphan: top && item.evidence.relationship === 'subagent',
  })
  return inOrder(
    roots
      .map((item) => build(item, true))
      // Work that only waits for the owner is listed under what needs them.
      .filter((node) => everyone(node).some((item) => !['asks', 'ended'].includes(phaseOf(item)))),
    true,
  )
}

const WORDS: [Phase, string, string][] = [
  ['asks', 'needs you', 'need you'],
  ['running', 'running', 'running'],
  ['queued', 'queued', 'queued'],
  ['waiting', 'waiting', 'waiting'],
  ['known', 'last known', 'last known'],
]

/**
 * "3 helpers: 2 running, 1 waiting". It never says how many are done: T3 Code does not
 * list finished helpers, so that number would be a guess.
 */
export function helperSummary(node: WorkNode): string | null {
  const phases = node.helpers.flatMap(everyone).map(phaseOf)
  const total = phases.filter((phase) => phase !== 'ended').length
  if (total === 0) return null
  const parts = WORDS.flatMap(([phase, one, many]) => {
    const count = phases.filter((entry) => entry === phase).length
    return count > 0 ? [{ count, word: count === 1 ? one : many }] : []
  })
  const helpers = plural(total, 'helper', 'helpers')
  const [only] = parts
  return parts.length === 1 && only
    ? `${helpers} ${only.word}`
    : `${helpers}: ${parts.map(({ count, word }) => `${count} ${word}`).join(', ')}`
}
