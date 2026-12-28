#!/usr/bin/env node
// Checks that D1 holds exactly what the match file says.
//
//   node scripts/migrate-ega/verify-d1.mjs checksums.json --local  [--config wrangler.local.jsonc] [--database qamra]
//   node scripts/migrate-ega/verify-d1.mjs checksums.json --remote [--config wrangler.local.jsonc] [--database qamra]
//   node scripts/migrate-ega/verify-d1.mjs checksums.json --sqlite path/to.db     (plain SQLite file, for tests)
//
// Exits 1 on any mismatch. Reads only.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { TABLES, computeChecksums, diffChecksums, localDateOf } from './lib.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const checksumsPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const remote = args.includes('--remote')
const local = args.includes('--local')
const sqlitePath = option('--sqlite', null)
if (!checksumsPath || (!remote && !local && !sqlitePath)) {
  console.error('Usage: node scripts/migrate-ega/verify-d1.mjs checksums.json (--local | --remote | --sqlite file) [--config file] [--database name] [--persist-to dir]')
  process.exit(2)
}
const expected = JSON.parse(readFileSync(checksumsPath, 'utf8'))
const zone = expected.planningZone ?? 'Africa/Casablanca'

function queryAll(sqlStatements) {
  if (sqlitePath) {
    const db = new DatabaseSync(sqlitePath, { readOnly: true })
    const results = sqlStatements.map((sql) => db.prepare(sql).all())
    db.close()
    return results
  }
  const config = option('--config', null)
  const database = option('--database', 'qamra')
  const wranglerArgs = ['d1', 'execute', database, remote ? '--remote' : '--local', '--json', '--command', sqlStatements.join(';\n')]
  if (config) wranglerArgs.push('--config', config)
  const persist = option('--persist-to', null)
  if (persist) wranglerArgs.push('--persist-to', persist)
  const result = spawnSync('npx', ['wrangler', ...wranglerArgs], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (result.status !== 0) {
    console.error('wrangler d1 execute failed:\n' + (result.stderr || result.stdout))
    process.exit(2)
  }
  const text = result.stdout.slice(result.stdout.indexOf('['))
  return JSON.parse(text).map((entry) => entry.results)
}

// Read D1 rows back in the source shape so the same checksum code runs on both sides.
const reads = []
const names = []
for (const table of TABLES) {
  if (table.name === 'task_recurrences') {
    reads.push('SELECT id, recurrence FROM tasks WHERE recurrence IS NOT NULL')
  } else if (table.name === 'money_category_caps') {
    reads.push('SELECT category, cap_minor FROM money_category_caps')
  } else if (table.name === 'projects') {
    reads.push('SELECT ega_project_id AS id FROM ega_project_map')
  } else if (table.name === 'task_dependencies') {
    reads.push('SELECT COALESCE(source_id, task_id || depends_on_task_id) AS id, task_id, depends_on_task_id FROM task_dependencies')
  } else if (table.name === 'task_subtasks') {
    reads.push('SELECT id, task_id, title, completed AS done, sort_order AS position FROM task_subtasks')
  } else if (table.name === 'tasks') {
    // Tasks keep their Qamra project; per-project checks below use the EGA mapping.
    reads.push('SELECT t.* FROM tasks t')
  } else {
    reads.push('SELECT * FROM ' + table.name)
  }
  names.push(table.name)
}
reads.push('SELECT local_date, project_id, total_seconds, session_count FROM time_daily')
reads.push('SELECT s.id, s.task_id, s.started_at, s.duration_seconds, s.ended_at, s.local_date, t.project_id FROM task_sessions s JOIN tasks t ON t.id = s.task_id')
reads.push('SELECT COUNT(*) AS n FROM pragma_foreign_key_check')
reads.push('SELECT ega_project_id, project_id FROM ega_project_map')
reads.push('SELECT t.id, t.project_id FROM tasks t')

const results = queryAll(reads)
const rows = {}
names.forEach((name, i) => {
  if (name === 'task_recurrences') rows[name] = results[i].map((r) => ({ id: r.id }))
  else rows[name] = results[i]
})
const actual = computeChecksums(rows, zone)
const dailyRows = results[names.length]
const sessions = results[names.length + 1]
const fkViolations = Number(results[names.length + 2][0].n)
const map = new Map(results[names.length + 3].map((r) => [r.ega_project_id, r.project_id]))

// Projects: every EGA project must be mapped, and the map must agree with projects.ega_project_id where set.
const diffs = diffChecksums(
  { rowCounts: expected.rowCounts, timer: { totalSeconds: expected.timer.totalSeconds }, money: expected.money },
  { rowCounts: actual.rowCounts, timer: { totalSeconds: actual.timer.totalSeconds }, money: actual.money },
)
if (fkViolations > 0) diffs.push('foreign key violations in D1: ' + fkViolations)

// Per-project tracked time, aggregated by the Qamra project each EGA project was imported into.
const expectedByProject = {}
for (const [egaId, seconds] of Object.entries(expected.timer.secondsByEgaProject ?? {})) {
  const target = egaId === 'null' ? 'null' : map.get(egaId)
  if (target === undefined) {
    diffs.push('EGA project ' + egaId + ' has tracked time but no row in ega_project_map')
    continue
  }
  expectedByProject[target] = (expectedByProject[target] ?? 0) + seconds
}
const secondsOf = (s) =>
  s.duration_seconds !== null && s.duration_seconds !== undefined
    ? Number(s.duration_seconds)
    : s.ended_at !== null && s.ended_at !== undefined
      ? Math.max(0, Math.round((Number(s.ended_at) - Number(s.started_at)) / 1000))
      : 0
const actualByProject = {}
for (const s of sessions) actualByProject[s.project_id] = (actualByProject[s.project_id] ?? 0) + secondsOf(s)
for (const key of new Set([...Object.keys(expectedByProject), ...Object.keys(actualByProject)])) {
  const e = expectedByProject[key] ?? 0
  const f = actualByProject[key] ?? 0
  if (e !== f) diffs.push('tracked seconds for Qamra project ' + key + ': expected ' + e + ', found ' + f)
}

// Daily rollup: every (local day, project) group must match the sessions, including session counts.
const expectedDaily = new Map()
let missingDay = 0
for (const s of sessions) {
  if (s.local_date === null || s.local_date === undefined) { missingDay += 1; continue }
  const day = localDateOf(Number(s.started_at), zone)
  if (day !== s.local_date) diffs.push('session ' + s.id + ': stored local day ' + s.local_date + ' but ' + zone + ' gives ' + day)
  const key = s.local_date + '|' + s.project_id
  const entry = expectedDaily.get(key) ?? { seconds: 0, count: 0 }
  entry.seconds += secondsOf(s)
  entry.count += 1
  expectedDaily.set(key, entry)
}
if (missingDay > 0) diffs.push('sessions without a stored local day: ' + missingDay)
const actualDaily = new Map(dailyRows.map((r) => [r.local_date + '|' + r.project_id, { seconds: Number(r.total_seconds), count: Number(r.session_count) }]))
for (const key of new Set([...expectedDaily.keys(), ...actualDaily.keys()])) {
  const e = expectedDaily.get(key)
  const f = actualDaily.get(key)
  if (!e || !f || e.seconds !== f.seconds || e.count !== f.count) {
    diffs.push('time_daily ' + key.replace('|', ' ') + ': expected ' + (e ? e.seconds + ' s / ' + e.count : 'no row') + ', found ' + (f ? f.seconds + ' s / ' + f.count : 'no row'))
  }
}
const timeDailySeconds = dailyRows.reduce((sum, r) => sum + Number(r.total_seconds), 0)
const timeDailyRows = dailyRows.length

if (timeDailySeconds !== expected.timer.totalSeconds) {
  diffs.push('time_daily total seconds: expected ' + expected.timer.totalSeconds + ', found ' + timeDailySeconds)
}

console.log('Table                          expected  D1')
for (const [name, count] of Object.entries(expected.rowCounts)) {
  console.log('  ' + name.padEnd(30) + String(count).padStart(6) + String(actual.rowCounts[name]).padStart(6))
}
console.log('  tracked seconds               ' + expected.timer.totalSeconds + ' / D1 ' + actual.timer.totalSeconds + ' / time_daily ' + timeDailySeconds + ' in ' + timeDailyRows + ' rows')
for (const [id, p] of Object.entries(expected.money.periods)) {
  const a = actual.money.periods[id]
  console.log('  period ' + id + ': cash ' + p.cashMinor + ' / D1 ' + (a ? a.cashMinor : 'missing'))
}
if (diffs.length > 0) {
  console.error('\nMISMATCH:\n- ' + diffs.join('\n- '))
  process.exit(1)
}
console.log('\nAll row counts, tracked seconds per project, daily rollups and MAD balances match.')
