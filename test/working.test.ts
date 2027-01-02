import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { toObservation } from '../src/connectors/t3/index.ts'
import type { FamilyDto, ItemDto } from '../src/shared/api.ts'
import { type WorkNode, countRunning, groupWorking, helperSummary, phaseOf } from '../src/ui/lib/working.ts'
import { freshRunning, listItems, loadView, readFamily } from '../src/worker/queries.ts'

const item = (id: string, over: Partial<ItemDto> = {}): ItemDto => ({
  id, source: 't3', kind: 'thread', projectId: null, projectName: null, title: id, titleIsAlias: false,
  state: 'running', nativeState: 'running', delivery: null, reasons: [], evidence: {}, dueDate: null, parentId: null,
  childCount: 0, pinned: false, botName: null, freshness: 'fresh', observedAt: 1, sourceUpdatedAt: 1, completedAt: null,
  runningSince: null, attentionSince: null, openUrl: null, retired: false, ...over,
})
const asking = { state: 'waiting', reasons: ['input_requested'], evidence: { waitKind: 'input', relationship: 'subagent' } } as const
const family = (parentOf: Record<string, string>, starters: ItemDto[] = []): FamilyDto => ({ parentOf, starters })
const shape = (nodes: WorkNode[]): unknown[] => nodes.map((node) => node.helpers.length ? [node.item.id, shape(node.helpers)] : node.item.id)

test('helpers sit under the job that started them, oldest first, and jobs newest first', () => {
  const rows = [
    item('b', { runningSince: 30 }), item('a', { runningSince: 20 }), item('old-job', { runningSince: 1 }),
    item('job', { runningSince: 10, state: 'running' }),
  ]
  const groups = groupWorking(rows, family({ a: 'job', b: 'job' }))
  assert.deepEqual(shape(groups), [['job', ['a', 'b']], 'old-job'])
  assert.equal(helperSummary(groups[0]!), '2 helpers running')
  assert.equal(helperSummary(groups[1]!), null)
})

test('a job that ended keeps its helpers and is never counted as running', () => {
  const starter = item('job', { retired: true })
  const groups = groupWorking([item('a')], family({ a: 'job' }, [starter]))
  assert.deepEqual(shape(groups), [['job', ['a']]])
  assert.equal(phaseOf(starter), 'ended')
  assert.equal(helperSummary(groups[0]!), '1 helper running')
  assert.equal(phaseOf(item('done', { state: 'completed' })), 'ended')
  assert.equal(phaseOf(item('pending', { state: 'completed', evidence: { pendingWork: 1 } })), 'waiting')
})

test('a helper whose job is gone stands alone and says so', () => {
  const [node] = groupWorking([item('a', { evidence: { relationship: 'subagent' } })], family({ a: 'gone' }))
  assert.equal(node?.orphan, true)
  assert.equal(groupWorking([item('own')])[0]?.orphan, false)
})

test('deeper helpers stay under their own starter, and the summary counts all of them', () => {
  const groups = groupWorking(
    [item('root', { state: 'waiting' }), item('mid', { state: 'queued' }), item('leaf')],
    family({ mid: 'root', leaf: 'mid' }),
  )
  assert.deepEqual(shape(groups), [['root', [['mid', ['leaf']]]]])
  assert.equal(helperSummary(groups[0]!), '2 helpers: 1 running, 1 queued')
})

test('a loop in the links loses no row', () => {
  const groups = groupWorking([item('a'), item('b'), item('c')], family({ a: 'b', b: 'a', c: 'a' }))
  assert.deepEqual(groups.map((node) => node.item.id).sort(), ['a', 'b', 'c'])
})

test('a helper that needs the owner comes first, and work that only waits for the owner is not working', () => {
  const groups = groupWorking(
    [item('job'), item('a', { runningSince: 1 }), item('ask', { ...asking, reasons: [...asking.reasons] }),
      item('alone', { ...asking, reasons: [...asking.reasons] })],
    family({ a: 'job', ask: 'job' }),
  )
  assert.deepEqual(shape(groups), [['job', ['ask', 'a']]])
  assert.equal(helperSummary(groups[0]!), '2 helpers: 1 needs you, 1 running')
})

test('old rows are last known and never counted as running', () => {
  const rows = [item('a'), item('b', { freshness: 'stale' }), item('c', { state: 'queued' })]
  assert.equal(countRunning(rows), 1)
  assert.deepEqual(groupWorking(rows).map((node) => node.item.id), ['a', 'c', 'b'])
})

test('T3 Code: only a known agent name is kept', () => {
  const row = { threadId: 't', projectId: 'p', title: 'T', status: 'running', latestRunId: null, parentThreadId: 'up',
    relationshipToParent: 'subagent' as const, updatedAt: '2027-01-02T10:00:00Z' }
  assert.equal(toObservation({ ...row, providerInstanceId: 'claudeAgent' }).evidence.agent, 'claude')
  assert.equal(toObservation({ ...row, providerInstanceId: 'codex_second' }).evidence.agent, 'codex')
  assert.equal('agent' in toObservation({ ...row, providerInstanceId: 'private-name' }).evidence, false)
  assert.equal(toObservation(row).evidence.relationship, 'subagent')
  assert.equal(toObservation(row).parentKey, 'up')
  assert.equal(toObservation({ ...row, relationshipToParent: 'fork' }).parentKey, null)
})

function database() {
  const db = new DatabaseSync(':memory:')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  db.exec("UPDATE connections SET auth_state = 'connected' WHERE id IN ('t3', 'hermes'); UPDATE settings SET title_policy = 'titles'")
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => db.prepare(sql).get(...(params as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])), success: true, meta: {} }),
  })
  let reads = 0
  const d1 = {
    prepare: (sql: string) => { reads += 1; return statement(sql) },
    batch: (list: { all: () => Promise<unknown> }[]) => Promise.all(list.map((entry) => entry.all())),
  } as unknown as D1Database
  const add = (key: string, over: Record<string, string | number | null> = {}) => {
    const row = { id: `i_${key}`, connection_id: 't3', kind: 'thread', native_key: key, parent_key: null, title: key,
      native_state: 'running', state: 'running', observed_at: Date.now(), digest: 'x', retired_at: null, ...over }
    db.prepare(`INSERT INTO items (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
      .run(...Object.values(row))
  }
  return { d1, add, reads: () => reads }
}

test('server: families go through ended starters, stop at loops and hide what access was lost to', async () => {
  const { d1, add, reads } = database()
  add('root', { state: 'completed', native_state: 'completed' })
  add('mid', { parent_key: 'root', retired_at: 1 })
  add('leaf', { parent_key: 'mid' })
  add('own')
  add('hidden', { digest: '' })
  add('orphan', { parent_key: 'hidden' })
  add('lost', { parent_key: 'never-seen' })
  add('x', { parent_key: 'y' })
  add('y', { parent_key: 'x' })
  add('job', { connection_id: 'hermes', kind: 'job' })
  const view = await loadView(d1)
  const page = await listItems(view, { view: 'running', limit: 100 })
  const before = reads()
  const result = await readFamily(view, page.data)
  assert.equal(reads() - before, 2)
  assert.deepEqual(result.parentOf, { i_leaf: 'i_mid', i_mid: 'i_root', i_x: 'i_y', i_y: 'i_x' })
  assert.deepEqual(result.starters.map((row) => row.id).sort(), ['i_mid', 'i_root'])
  assert.deepEqual(await readFamily(view, []), { parentOf: {}, starters: [] })

  const groups = groupWorking(page.data, result)
  const family = groups.find((node) => node.item.id === 'i_root')
  assert.deepEqual(family && shape([family]), [['i_root', [['i_mid', ['i_leaf']]]]])
})

test('server and page count the same running work, with old rows left out', async () => {
  const { d1, add } = database()
  const old = Date.now() - 3_600_000
  add('job', { state: 'waiting' })
  add('a', { parent_key: 'job' })
  add('b', { parent_key: 'job', observed_at: old })
  add('c', { parent_key: 'job', state: 'queued' })
  add('cron', { connection_id: 'hermes', kind: 'job' })
  add('late', { connection_id: 'hermes', kind: 'job', observed_at: old })
  const view = await loadView(d1)
  const { data } = await listItems(view, { view: 'running', limit: 100 })
  const units = await freshRunning(view)
  assert.deepEqual(units, { thread: 1, job: 1 })
  assert.equal(countRunning(data), 2)
})
