import assert from 'node:assert/strict'
import test from 'node:test'
import { groupByProject, overdueSince, planLoad, splitToday, suggestTasks, type PlanTask } from '../src/domain/day-plan.ts'

const today = '2026-12-31'
const now = Date.parse('2026-12-31T10:00:00Z')
const make = (id: string, over: Partial<PlanTask> = {}): PlanTask => ({
  id, title: 'Task ' + id, projectId: 'p1', projectName: 'Garden', status: 'todo', priority: 'medium', estimateMinutes: null,
  focusPin: false, plannedForDate: null, dueDate: null, startDate: null, ...over,
})

test('suggestions put the most pressing task first and say why', () => {
  const rows = suggestTasks([
    make('plain'), make('high', { priority: 'high' }), make('due', { dueDate: today }), make('old', { dueDate: '2026-11-01' }), make('slipped', { plannedForDate: '2026-12-30' }),
  ], today, [], now)
  assert.deepEqual(rows.map((r) => [r.task.id, r.reason]), [
    ['due', 'Due today'], ['slipped', 'Planned yesterday'], ['high', 'High priority'], ['old', 'Was due 60 days ago'], ['plain', 'Ready to start'],
  ])
})

test('recent work lifts a started task, and leftovers from testing sink', () => {
  const rows = suggestTasks([
    make('test', { projectName: 'test74', priority: 'urgent', dueDate: today }), make('idle', { status: 'in_progress' }), make('warm', { status: 'in_progress' }),
  ], today, [{ taskId: 'warm', lastStartedAt: now - 3_600_000 }], now)
  assert.deepEqual(rows.map((r) => r.task.id), ['warm', 'idle', 'test'])
  assert.equal(rows[0]!.reason, 'Worked on in the last day')
})

test('suggestions skip duplicates and anything that cannot be started, within the limit', () => {
  const rows = suggestTasks([make('a'), make('a'), make('b', { status: 'blocked' }), make('c', { status: 'done' }), make('d'), make('e')], today, [], now, 2)
  assert.deepEqual(rows.map((r) => r.task.id), ['a', 'd'])
})

test('a new planned day replaces an old deadline as the measure of overdue', () => {
  assert.equal(overdueSince({ plannedForDate: today, dueDate: '2026-12-01' }, today), null)
  assert.equal(overdueSince({ plannedForDate: '2026-12-29', dueDate: null }, today), '2026-12-29')
  assert.equal(overdueSince({ plannedForDate: null, dueDate: '2026-12-01' }, today), '2026-12-01')
})

test('started work without a day is told apart from what belongs to today', () => {
  const split = splitToday([
    make('planned', { plannedForDate: today }), make('stale', { status: 'in_progress' }), make('due', { status: 'in_progress', dueDate: today }), make('pinned', { status: 'in_progress', focusPin: true }),
  ], today)
  assert.deepEqual(split.today.map((t) => t.id), ['planned', 'due', 'pinned'])
  assert.deepEqual(split.started.map((t) => t.id), ['stale'])
})

test('groups keep the order in which their projects first appear', () => {
  const groups = groupByProject([make('1', { projectId: 'b', projectName: 'B' }), make('2'), make('3', { projectId: 'b', projectName: 'B' }), make('4', { projectId: 'n', projectName: null })])
  assert.deepEqual(groups.map((g) => [g.name, g.tasks.map((t) => t.id)]), [['B', ['1', '3']], ['Garden', ['2']], ['Inbox', ['4']]])
})

test('the plan load is honest about missing estimates', () => {
  assert.equal(planLoad([]), null)
  assert.equal(planLoad([make('a')])!.text, 'No estimates yet')
  assert.equal(planLoad([make('a', { estimateMinutes: 60 }), make('b', { estimateMinutes: 30 }), make('c')])!.text, 'About 1 h 30 min, 1 without an estimate')
})

test('a zero estimate is an estimate',()=>{
  assert.equal(planLoad([{estimateMinutes:60},{estimateMinutes:0}])?.text,'About 1 h')
  assert.equal(planLoad([{estimateMinutes:0}])?.text,'About 0 min')
  assert.equal(planLoad([{estimateMinutes:null}])?.text,'No estimates yet')
})
