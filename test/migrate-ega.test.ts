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

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('two EGA projects linked to one Qamra project merge without a dangling project', () => {
  const db = migratedDb()
  withLinkedQamraProject(db)
  db.exec("INSERT INTO project_links (id, connection_id, identity_type, native_id, project_id) VALUES ('l3', 'ega', 'ega_project', '" + ID.projectB + "', '" + ID.qamraLinked + "');")
  const { sql } = convert(fixture())
  db.exec(sql)

  const maps = db.prepare('SELECT ega_project_id, project_id FROM ega_project_map ORDER BY ega_project_id').all()
  assert.deepEqual(maps.map((m) => [m.ega_project_id, m.project_id]), [
    [ID.projectA, ID.qamraLinked],
    [ID.projectB, ID.qamraLinked],
  ])
  assert.equal(count(db, "projects WHERE id = '" + ID.projectA + "' OR id = '" + ID.projectB + "'"), 0)
  assert.equal(db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(ID.taskC).project_id, ID.qamraLinked)
  const linked = db.prepare('SELECT ega_project_id FROM projects WHERE id = ?').get(ID.qamraLinked)
  assert.equal(linked.ega_project_id, ID.projectA)
  const seconds = db.prepare('SELECT COALESCE(SUM(total_seconds), 0) AS n FROM time_daily WHERE project_id = ?').get(ID.qamraLinked).n
  assert.equal(Number(seconds), 8700)
})

test('replaying import.sql keeps project edits made in Qamra', () => {
  const db = migratedDb()
  withLinkedQamraProject(db)
  const { sql } = convert(fixture())
  db.exec(sql)
  db.exec("UPDATE projects SET description = 'Edited in Qamra', status = 'paused', area_id = NULL, revision = revision + 1 WHERE id = '" + ID.qamraLinked + "'")
  const revision = db.prepare('SELECT revision FROM projects WHERE id = ?').get(ID.qamraLinked).revision
  db.exec(sql)
  const row = db.prepare('SELECT description, status, area_id, revision FROM projects WHERE id = ?').get(ID.qamraLinked)
  assert.equal(row.description, 'Edited in Qamra')
  assert.equal(row.status, 'paused')
  assert.equal(row.area_id, null)
  assert.equal(row.revision, revision)
})

test('archived projects are backfilled to archived status', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../migrations/', import.meta.url)
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  for (const file of files.filter((f) => f < '0006')) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  db.exec("INSERT INTO projects (id, name, archived) VALUES ('p_old', 'Old', 1), ('p_live', 'Live', 0)")
  for (const file of files.filter((f) => f >= '0006')) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  assert.equal(db.prepare("SELECT status FROM projects WHERE id = 'p_old'").get().status, 'archived')
  assert.equal(db.prepare("SELECT status FROM projects WHERE id = 'p_live'").get().status, 'active')
})

function verifySqlite(dbPath, checksumsPath) {
  return spawnSync(process.execPath, ['scripts/migrate-ega/verify-d1.mjs', checksumsPath, '--sqlite', dbPath], { encoding: 'utf8' })
}

test('verifier checks per-project time and each daily rollup group', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ega-verify-'))
  const dbPath = join(dir, 'qamra.sqlite')
  const checksumsPath = join(dir, 'checksums.json')
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON')
  const migrations = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  withLinkedQamraProject(db)
  const { sql, checksums } = convert(fixture())
  db.exec(sql)
  db.close()
  writeFileSync(checksumsPath, JSON.stringify(checksums))

  const ok = verifySqlite(dbPath, checksumsPath)
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)

  const moved = new DatabaseSync(dbPath)
  moved.exec("UPDATE tasks SET project_id = '" + ID.projectB + "' WHERE id = '" + ID.taskA + "'")
  moved.close()
  const badProject = verifySqlite(dbPath, checksumsPath)
  assert.equal(badProject.status, 1)
  assert.match(badProject.stderr, /tracked seconds for Qamra project/)

  const restore = new DatabaseSync(dbPath)
  restore.exec(sql)
  restore.exec("UPDATE time_daily SET local_date = '2000-01-01' WHERE rowid = (SELECT MIN(rowid) FROM time_daily)")
  restore.close()
  const badDay = verifySqlite(dbPath, checksumsPath)
  assert.equal(badDay.status, 1)
  assert.match(badDay.stderr, /time_daily/)
})

import { reorderD1Export } from '../scripts/migrate-ega/restore-d1-backup.mjs'
import { buildPreImportReport } from '../scripts/migrate-ega/pre-import-report.mjs'

test('restore-d1-backup reorders wrangler d1 export dumps so empty SQLite loads cleanly', () => {
  const rawDump = [
    'PRAGMA defer_foreign_keys=TRUE;',
    'CREATE TABLE events (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id));',
    "INSERT INTO events VALUES ('e1', 'p1');",
    'CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);',
    "INSERT INTO projects VALUES ('p1', 'Alpha');",
    'CREATE INDEX idx_events_project ON events (project_id);',
  ].join('\n')

  // Raw dump fails because INSERT into events references projects before CREATE TABLE projects.
  const rawDb = new DatabaseSync(':memory:')
  rawDb.exec('PRAGMA foreign_keys = ON')
  assert.throws(() => rawDb.exec(rawDump))
  rawDb.close()

  // Reordered dump loads cleanly with 0 FK violations.
  const fixedDb = new DatabaseSync(':memory:')
  fixedDb.exec(reorderD1Export(rawDump))
  assert.equal(Number(fixedDb.prepare('SELECT COUNT(*) AS n FROM pragma_foreign_key_check').get().n), 0)
  assert.equal(Number(fixedDb.prepare('SELECT COUNT(*) AS n FROM events').get().n), 1)
  fixedDb.close()
})

test('converter refuses open timers unless allowOpenTimer is set, and import.sql refuses post-native writes', () => {
  const openFix = fixture()
  openFix.tables.task_sessions.push({
    id: '00000000-0000-4000-8000-000000000099',
    task_id: ID.taskA,
    work_block_id: null,
    started_at: '2026-12-28 17:00:00+00',
    ended_at: null,
    duration_seconds: null,
    handoff_note: null,
    actor_kind: 'owner',
    actor_label: null,
    created_at: '2026-12-28 17:00:00+00',
    updated_at: '2026-12-28 17:00:00+00',
  })
  assert.throws(() => convert(openFix), /timer is still running/)
  assert.doesNotThrow(() => convert(openFix, { allowOpenTimer: true }))

  // Post-native-write guard: after a native session is added in D1, re-running import.sql aborts.
  const db = migratedDb()
  withLinkedQamraProject(db)
  const { sql } = convert(fixture())
  db.exec(sql)
  db.exec(
    "INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, actor_kind, local_date, created_at, updated_at)" +
      " VALUES ('ts_native_1', '" + ID.taskA + "', 1798500000000, 1798500600000, 600, 'owner', '2026-12-29', 1, 1)",
  )
  assert.throws(() => db.exec(sql), /CHECK constraint failed/)
})

test('pre-import report flags merged projects, new project statuses, duplicates and warnings', () => {
  const report = buildPreImportReport(fixture(), {
    projects: [
      { id: ID.qamraLinked, name: 'Qamra app', archived: 0, is_inbox: 0 },
      { id: 'p_old_site_dup', name: 'old-site', archived: 0, is_inbox: 0 },
      { id: 'p_inbox', name: 'Inbox', archived: 0, is_inbox: 1 },
    ],
    links: [
      { connection_id: 'ega', identity_type: 'ega_project', native_id: ID.projectA, project_id: ID.qamraLinked },
    ],
    projectMap: [],
    nativeSessionCount: 0,
    nativeExpenseCount: 0,
  })
  assert.equal(report.merged.length, 1)
  assert.equal(report.created.length, 1)
  assert.equal(report.byStatus.archived, 1)
  assert.equal(report.duplicates.length, 1)
  assert.equal(report.duplicates[0].egaName, 'Old site')
  assert.equal(report.duplicates[0].candidates[0].id, 'p_old_site_dup')
})

test('import loads overlapping historical EGA sessions, while native writes still reject overlaps', () => {
  const db = migratedDb()
  withLinkedQamraProject(db)
  const file = fixture()
  const base = file.tables.task_sessions[3]
  // Two historical sessions that overlap, as the real EGA House history may contain.
  file.tables.task_sessions.push(
    { ...base, id: '00000000-0000-4000-8000-000000000094', started_at: '2026-11-10 10:05:00+00', ended_at: '2026-11-10 10:30:00+00', duration_seconds: 1500 },
  )
  const { sql } = convert(file)
  db.exec(sql)
  db.exec(sql) // replay stays safe
  assert.equal(count(db, "task_sessions WHERE id IN ('00000000-0000-4000-8000-000000000093', '00000000-0000-4000-8000-000000000094')"), 2)

  const taskId = db.prepare('SELECT task_id FROM task_sessions WHERE id = ?').get('00000000-0000-4000-8000-000000000093').task_id
  const start = Date.parse('2026-11-10T10:02:00Z')
  const insertNative = (id, s, e) =>
    db.prepare('INSERT INTO task_sessions (id, task_id, started_at, ended_at, duration_seconds, actor_kind, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(id, taskId, s, e, Math.round((e - s) / 1000), 'owner', s, e)
  // A native session overlapping the imported history is rejected.
  assert.throws(() => insertNative('ts_overlap', start, start + 60_000), /timer_overlap/)
  // A native session in a free slot is accepted, and a second native overlap is rejected.
  const free = Date.parse('2026-11-12T10:00:00Z')
  insertNative('ts_free', free, free + 600_000)
  assert.throws(() => insertNative('ts_free2', free + 300_000, free + 900_000), /timer_overlap/)
  // Moving a native session into an overlap is rejected too.
  assert.throws(() => db.prepare('UPDATE task_sessions SET started_at = ?, ended_at = ? WHERE id = ?').run(start, start + 60_000, 'ts_free'), /timer_overlap/)
})
