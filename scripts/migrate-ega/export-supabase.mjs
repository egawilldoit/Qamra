#!/usr/bin/env node
// Read-only export of EGA House data from Supabase Postgres into ega-export.json.
//
//   DATABASE_URL=postgres://... node scripts/migrate-ega/export-supabase.mjs [--out ega-export.json] [--zone Africa/Casablanca]
//
// Uses the psql client. The whole read runs in one REPEATABLE READ, READ ONLY
// transaction, so every table comes from the same snapshot and nothing is written.
// The connection string is read from the environment and never printed.

import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { FORMAT, TABLES, VERSION, computeChecksums, normalizeRow } from './lib.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const out = option('--out', 'ega-export.json')
const zone = option('--zone', 'Africa/Casablanca')
const url = process.env.DATABASE_URL

if (!url) {
  console.error('Set DATABASE_URL to the Supabase Postgres connection string (read access is enough).')
  process.exit(2)
}
try {
  new Intl.DateTimeFormat('en-CA', { timeZone: zone })
} catch {
  console.error('Unknown time zone: ' + zone)
  process.exit(2)
}

function psql(sql) {
  const result = spawnSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url], {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 1024,
    env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    // psql errors can quote the connection string host; strip anything that looks like credentials.
    throw new Error('psql failed: ' + String(result.stderr).replace(/postgres(ql)?:\/\/\S+/g, '[connection]').trim())
  }
  return result.stdout
}

const selects = TABLES.filter((t) => t.name !== 'money_category_caps').map((table) => {
  const cols = table.columns.map(([c]) => '"' + c + '"').join(', ')
  return "SELECT '" + table.name + "', COALESCE(json_agg(row_to_json(t) ORDER BY t.id), '[]'::json) FROM (SELECT " +
    cols + ' FROM public."' + table.name + '") t;'
})

const sql = [
  'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;',
  "SELECT 'exported_at', to_json(now());",
  ...selects,
  "SELECT 'money_category_caps', COALESCE((SELECT jsonb_object_agg(key, value) FROM public.user_preferences, jsonb_each(category_caps) WHERE category_caps IS NOT NULL), '{}'::jsonb);",
  'COMMIT;',
].join('\n')

const lines = psql(sql).split('\n').filter((line) => line.length > 0)
const raw = {}
let exportedAt = null
for (const line of lines) {
  const split = line.indexOf('|')
  const key = line.slice(0, split)
  const value = JSON.parse(line.slice(split + 1))
  if (key === 'exported_at') exportedAt = value
  else raw[key] = value
}

const tables = {}
for (const table of TABLES) {
  if (table.name === 'money_category_caps') {
    const caps = raw.money_category_caps ?? {}
    tables.money_category_caps = Object.entries(caps)
      .map(([category, cap]) => ({ category, cap_minor: cap }))
      .sort((a, b) => (a.category < b.category ? -1 : 1))
    continue
  }
  if (!Array.isArray(raw[table.name])) throw new Error('missing table in export: ' + table.name)
  tables[table.name] = raw[table.name]
}

const normalized = {}
for (const table of TABLES) normalized[table.name] = tables[table.name].map((row) => normalizeRow(table, row))

const file = {
  format: FORMAT,
  version: VERSION,
  exportedAt,
  planningZone: zone,
  source: 'ega-house-supabase',
  tables,
  checksums: computeChecksums(normalized, zone),
}
writeFileSync(out, JSON.stringify(file, null, 2) + '\n')

console.log('Wrote ' + out)
for (const [name, count] of Object.entries(file.checksums.rowCounts)) console.log('  ' + name + ': ' + count)
console.log('  tracked seconds: ' + file.checksums.timer.totalSeconds)
for (const [id, p] of Object.entries(file.checksums.money.periods)) {
  console.log('  period ' + id + ' (' + p.startDate + ' to ' + p.endDate + '): cash ' + p.cashMinor + ' centimes')
}
