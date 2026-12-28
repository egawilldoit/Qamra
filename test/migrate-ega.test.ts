import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { convert, ConvertError } from '../scripts/migrate-ega/convert-to-d1.mjs'
import { computeChecksums, normalizeRow, TABLES } from '../scripts/migrate-ega/lib.mjs'
import { toEpochMs } from '../scripts/migrate-ega/lib.mjs'
import { fixture, ID } from './fixtures/ega-export.fixture.mjs'

function migratedDb() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  return db
}

function withLinkedQamraProject(db) {
  db.exec("INSERT INTO projects (id, name) VALUES ('" + ID.qamraLinked + "', 'Qamra app');" +
    "INSERT INTO project_links (id, connection_id, identity_type, native_id, project_id) VALUES ('l1', 'ega', 'ega_project', '" + ID.projectA + "', '" + ID.qamraLinked + "');" +
    "INSERT INTO project_links (id, connection_id, identity_type, native_id, project_id) VALUES ('l2', 't3', 't3_project', 'thread-project', '" + ID.qamraLinked + "');")
}

const count = (db, where) => Number(db.prepare('SELECT COUNT(*) AS n FROM ' + where).get().n)

function dump(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
  return JSON.stringify(tables.map((t) => [t.name, db.prepare('SELECT * FROM "' + t.name + '"').all()]))
}

test('timestamps, including Postgres text form, become epoch milliseconds', () => {
  assert.equal(toEpochMs('2026-12-15 23:00:00+00'), Date.parse('2026-12-15T23:00:00Z'))
  assert.equal(toEpochMs('2026-12-15T23:45:00.000+00:00'), Date.parse('2026-12-15T23:45:00Z'))
})

test('converter output loads, maps linked projects, and is idempotent', () => {
  const db = migratedDb()
  withLinkedQamraProject(db)
  const { sql, checksums } = convert(fixture())
  db.exec(sql)

  const linked = db.prepare('SELECT ega_project_id, area_id FROM projects WHERE id = ?').get(ID.qamraLinked)
  assert.equal(linked.ega_project_id, ID.projectA)
  assert.equal(linked.area_id, ID.area)
  assert.equal(count(db, "projects WHERE id = '" + ID.projectA + "'"), 0)
  assert.equal(db.prepare("SELECT project_id FROM project_links WHERE id = 'l2'").get().project_id, ID.qamraLinked)
  const other = db.prepare('SELECT status, archived FROM projects WHERE id = ?').get(ID.projectB)
  assert.equal(other.status, 'archived')
  assert.equal(other.archived, 1)
  assert.equal(db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(ID.taskA).project_id, ID.qamraLinked)
  assert.equal(db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(ID.taskC).project_id, ID.projectB)

  assert.equal(db.prepare('SELECT focus_pin FROM tasks WHERE id = ?').get(ID.taskA).focus_pin, 1)
  assert.match(String(db.prepare('SELECT recurrence FROM tasks WHERE id = ?').get(ID.taskB).recurrence), /weekly:monday/)
  assert.equal(count(db, 'task_subtasks'), 2)
  assert.equal(db.prepare('SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ?').get(ID.taskB).depends_on_task_id, ID.taskA)
  assert.equal(db.prepare('SELECT work_block_id FROM task_sessions WHERE id = ?').get('00000000-0000-4000-8000-000000000092').work_block_id, ID.block)

  const daily = db.prepare('SELECT local_date, project_id, total_seconds, session_count FROM time_daily ORDER BY local_date').all()
  assert.deepEqual(daily.map((r) => [r.local_date, r.project_id, r.total_seconds, r.session_count]), [
    ['2026-11-10', ID.projectB, 600, 1],
    ['2026-12-15', ID.qamraLinked, 5400, 2],
    ['2026-12-16', ID.qamraLinked, 2700, 1],
  ])
  assert.equal(checksums.timer.totalSeconds, 1800 + 2700 + 3600 + 600)

  const p1 = checksums.money.periods[ID.period1]
  assert.equal(p1.cashMinor, 500000 - 4550 + 120000 - 50000)
  const p2 = checksums.money.periods[ID.period2]
  assert.equal(p2.cashMinor, 565450 - 1800 + 250)
  assert.equal(checksums.money.unassigned.cashMinor, -3000)
  assert.equal(checksums.money.deletedMovements, 1)
  assert.equal(db.prepare('SELECT successor_period_id FROM money_periods WHERE id = ?').get(ID.period1).successor_period_id, ID.period2)
  assert.equal(count(db, 'money_category_caps'), 2)

  const before = dump(db)
  db.exec(sql)
  assert.equal(dump(db), before)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pragma_foreign_key_check').get().n, 0)
})

test('converter output is deterministic', () => {
  const a = convert(fixture())
  const shuffled = fixture()
  shuffled.tables.tasks.reverse()
  shuffled.tables.personal_expenses.reverse()
  const b = convert(shuffled)
  assert.equal(a.sql, b.sql)
})

test('converter refuses broken foreign keys, fractional money and checksum drift', () => {
  const broken = fixture()
  broken.tables.tasks[0].project_id = 'missing-project'
  assert.throws(() => convert(broken), (e) => e instanceof ConvertError && /not in projects/.test(e.message))

  const fractional = fixture()
  fractional.tables.personal_expenses[1].amount_minor = 45.5
  assert.throws(() => convert(fractional), /whole number/)

  const drift = fixture()
  const rows = {}
  for (const table of TABLES) rows[table.name] = drift.tables[table.name].map((r) => normalizeRow(table, r))
  drift.checksums = { ...computeChecksums(rows, 'Africa/Casablanca'), timer: { totalSeconds: 1 } }
  assert.throws(() => convert(drift), /checksums do not match/)
})

test('retention cleanup never deletes permanent native rows', () => {
  const cleanup = readFileSync(new URL('../src/worker/sync/cleanup.ts', import.meta.url), 'utf8')
  const permanent = ['areas', 'tasks', 'task_subtasks', 'task_dependencies', 'task_sessions', 'time_daily',
    'routine_blocks', 'daily_work_blocks', 'daily_work_block_tasks', 'personal_expenses', 'money_']
  for (const name of permanent) assert.ok(!cleanup.includes(name), 'cleanup mentions ' + name)
  const db = migratedDb()
  db.exec(convert(fixture()).sql)
  assert.throws(() => db.exec("DELETE FROM projects WHERE id = '" + ID.projectB + "'"))
})
