import { useMemo, useState } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { LinkProvider } from '@astryxdesign/core/Link'
import { Text } from '@astryxdesign/core/Text'
import { TreeList, type TreeListItemData } from '@astryxdesign/core/TreeList'
import { CircleMinus, History } from 'lucide-react'
import { AGENT_LABEL, SOURCE_LABEL, describeState } from '../../domain/labels'
import type { ItemDto } from '../../shared/api'
import { formatElapsed, useNow } from '../lib/format'
import { useItems, useOverview } from '../lib/queries'
import { type WorkNode, countRunning, groupWorking, helperSummary, phaseOf } from '../lib/working'
import { botName } from './face'
import { StateGlyph } from './state-mark'

/** The running work for the Agents page and the sidebar. Both read this, so they cannot disagree. */
export function useWorking() {
  const count = useOverview().data?.running.count
  const query = useItems({ view: 'running', family: '1', limit: 100 })
  const page = query.data?.pages[0]
  const groups = useMemo(() => (page ? groupWorking(page.data, page.family) : []), [page])
  return {
    groups,
    // Past one page only the server knows the total.
    running: page && !page.nextCursor ? countRunning(page.data) : (count?.value ?? 0),
    exact: count?.exact ?? false,
    isPending: query.isPending,
    failed: query.isError && !page,
    retry: () => void query.refetch(),
  }
}

function stateWords(item: ItemDto): string {
  const phase = phaseOf(item)
  if (item.retired) return 'No longer active'
  if (phase === 'known') return `Last known: ${describeState(item).toLowerCase()}`
  return describeState(item)
}

const agentName = ({ botName: bot, evidence, source }: ItemDto) =>
  bot ? botName(bot) : evidence.agent ? AGENT_LABEL[evidence.agent] : SOURCE_LABEL[source]

/** How long a run has lasted, else how old the last news is. */
function ageOf(item: ItemDto, now: number): { text: string; spoken: string } | null {
  const since = (at: number) => formatElapsed(Math.max(0, now - at))
  const phase = phaseOf(item)
  if (phase === 'running') {
    return item.runningSince ? { text: since(item.runningSince), spoken: `running for ${since(item.runningSince)}` } : null
  }
  if (phase === 'known') return { text: `${since(item.observedAt)} ago`, spoken: `last seen ${since(item.observedAt)} ago` }
  return item.sourceUpdatedAt
    ? { text: `${since(item.sourceUpdatedAt)} ago`, spoken: `last change ${since(item.sourceUpdatedAt)} ago` }
    : null
}

/** Jobs with their helpers below them. Long lists fold, with the most urgent rows kept in view. */
export function WorkingTree({ groups, compact = false, onNavigate }: {
  groups: readonly WorkNode[]
  /** The sidebar: names and ages only. */
  compact?: boolean
  onNavigate?: () => void
}) {
  const now = useNow(15_000)
  const pathname = useLocation().pathname
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set())

  const height = 'min-h-8 pointer-coarse:min-h-11'

  const fold = (key: string, nodes: readonly WorkNode[], limit: number, what: string): TreeListItemData[] => {
    const open = unfolded.has(key)
    // One hidden row would take the same room as the button that shows it.
    const folds = nodes.length > limit + 1
    const rows = (folds && !open ? nodes.slice(0, limit) : nodes).map(toRow)
    if (!folds) return rows
    return [...rows, {
      id: `${key}:more`,
      label: <span className="text-sm font-medium text-accent">{open ? `Show fewer ${what}` : `Show ${nodes.length - limit} more ${what}`}</span>,
      className: height,
      onClick: () => setUnfolded((old) => {
        const next = new Set(old)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    }]
  }

  const toRow = (node: WorkNode): TreeListItemData => {
    const { item } = node
    const age = ageOf(item, now)
    const helpers = helperSummary(node)
    const phase = phaseOf(item)
    const words = [stateWords(item), helpers, node.orphan ? 'helper, main job not listed' : null, agentName(item), item.projectName]
      .filter((word) => word !== null)
    return {
      id: item.id,
      href: `/items/${item.id}`,
      className: height,
      isSelected: pathname === `/items/${item.id}`,
      label: <>
        <span title={item.title} className={compact ? 'block truncate text-sm' : 'line-clamp-2 break-words ' + (node.helpers.length > 0 ? 'font-semibold' : 'font-medium')}>{item.title}</span>
        <span className="sr-only">{[compact ? words.join(', ') : null, age?.spoken].filter(Boolean).map((text) => `, ${text}`).join('')}</span>
      </>,
      ...(compact ? {} : { description: words.join(' · ') }),
      startContent: (
        <span aria-hidden="true" className={phase === 'running' ? 'text-accent' : phase === 'asks' ? 'text-warn' : 'text-ink-soft'}>
          {item.retired ? <CircleMinus className="size-4" strokeWidth={1.8} />
            // Only a run seen just now may spin.
            : phase === 'known' ? <History className="size-4" strokeWidth={1.8} />
            // A run may still carry the failure of the one before it. Here the icon says what happens now.
            : <StateGlyph item={phase === 'asks' ? item : { ...item, reasons: [] }} className="size-4" />}
        </span>
      ),
      // The sidebar is narrow, so there only a running clock earns the room.
      ...(age && (!compact || phase === 'running') ? { endContent: <span aria-hidden="true"><Text size="xsm" color="secondary" hasTabularNumbers>{age.text}</Text></span> } : {}),
      ...(node.helpers.length > 0 ? { isExpanded: true, children: fold(item.id, node.helpers, compact ? 3 : 5, 'helpers') } : {}),
    }
  }

  return (
    <LinkProvider component={Link}>
      <TreeList
        aria-label="Working now"
        density={compact ? 'compact' : 'balanced'}
        items={fold('all', groups, compact ? 5 : 10, 'jobs')}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a')) onNavigate?.()
        }}
      />
    </LinkProvider>
  )
}
