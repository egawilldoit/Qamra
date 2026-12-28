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
import { TABLES, computeChecksums, diffChecksums } from './lib.mjs'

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
    reads.push('SELECT COALESCE(ega_project_id, id) AS id FROM projects WHERE ega_project_id IS NOT NULL OR id IN (SELECT project_id FROM tasks)')
  } else if (table.name === 'task_dependencies') {
    reads.push('SELECT COALESCE(source_id, task_id || depends_on_task_id) AS id, task_id, depends_on_task_id FROM task_dependencies')
  } else if (table.name === 'task_subtasks') {
    reads.push('SELECT id, task_id, title, completed AS done, sort_order AS position FROM task_subtasks')
  } else if (table.name === 'tasks') {
    reads.push("SELECT t.*, COALESCE(p.ega_project_id, p.id) AS project_id FROM tasks t JOIN projects p ON p.id = t.project_id")
  } else {
    reads.push('SELECT * FROM ' + table.name)
  }
  names.push(table.name)
}
reads.push('SELECT COUNT(*) AS n FROM time_daily')
reads.push('SELECT COALESCE(SUM(total_seconds), 0) AS s FROM time_daily')
reads.push('SELECT COUNT(*) AS n FROM pragma_foreign_key_check')

const results = queryAll(reads)
const rows = {}
names.forEach((name, i) => {
  if (name === 'task_recurrences') rows[name] = results[i].map((r) => ({ id: r.id }))
  else rows[name] = results[i]
})
const actual = computeChecksums(rows, zone)
const timeDailyRows = Number(results[names.length][0].n)
const timeDailySeconds = Number(results[names.length + 1][0].s)
const fkViolations = Number(results[names.length + 2][0].n)

// Projects: an EGA project merged into a linked Qamra project keeps its EGA id in ega_project_id.
const diffs = diffChecksums(
  { rowCounts: expected.rowCounts, timer: { totalSeconds: expected.timer.totalSeconds }, money: expected.money },
  { rowCounts: actual.rowCounts, timer: { totalSeconds: actual.timer.totalSeconds }, money: actual.money },
)
if (timeDailySeconds !== expected.timer.totalSeconds) {
  diffs.push('time_daily total seconds: expected ' + expected.timer.totalSeconds + ', found ' + timeDailySeconds)
}
if (fkViolations > 0) diffs.push('foreign key violations in D1: ' + fkViolations)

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
console.log('\nAll row counts, tracked seconds and MAD balances match.')
