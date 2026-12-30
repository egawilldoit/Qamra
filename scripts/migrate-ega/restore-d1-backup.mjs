#!/usr/bin/env node
// Reorders a `wrangler d1 export` SQL dump so it can be loaded into an empty
// SQLite / local D1 database without "no such table" errors (wrangler emits
// tables alphabetically and interleaves INSERTs before referenced tables exist).
//
//   node scripts/migrate-ega/restore-d1-backup.mjs backup.sql --out restored.sql
//   node scripts/migrate-ega/restore-d1-backup.mjs backup.sql --sqlite path/to.db

import { readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

/** Splits a SQL dump into top-level statements, respecting single-quoted strings and -- comments. */
/**
 * Splits a SQL dump into top-level statements, respecting single-quoted strings, -- comments,
 * and CREATE TRIGGER bodies (whose statements end with semicolons of their own, up to END;).
 */
export function splitSqlStatements(sql) {
  const statements = []
  let current = ''
  let inString = false
  let inLineComment = false
  let inTrigger = false
  let triggerDepth = 0
  let triggerSawBegin = false
  let word = ''

  const finishWord = () => {
    if (!inTrigger && /^CREATE$/i.test(current.trim()) === false) {
      // handled below via statement text
    }
    if (inTrigger) {
      const w = word.toUpperCase()
      if (w === 'BEGIN' || w === 'CASE') {
        triggerDepth++
        if (w === 'BEGIN') triggerSawBegin = true
      } else if (w === 'END' && triggerDepth > 0) {
        triggerDepth--
      }
    }
    word = ''
  }

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    const next = sql[i + 1]
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false
        current += ch
      }
      continue
    }
    if (!inString && ch === '-' && next === '-') {
      finishWord()
      inLineComment = true
      i++
      continue
    }
    if (ch === "'") {
      finishWord()
      current += ch
      if (inString && next === "'") {
        current += next
        i++
      } else {
        inString = !inString
      }
      continue
    }
    if (!inString && /[A-Za-z_]/.test(ch)) word += ch
    else finishWord()

    if (!inString && !inTrigger && /^\s*CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(current + ch)) {
      inTrigger = true
      triggerDepth = 0
      triggerSawBegin = false
    }

    if (!inString && ch === ';') {
      const triggerDone = !inTrigger || (triggerSawBegin && triggerDepth === 0)
      if (triggerDone) {
        const trimmed = current.trim()
        if (trimmed) statements.push(trimmed + ';')
        current = ''
        inTrigger = false
        continue
      }
    }
    current += ch
  }
  const tail = current.trim()
  if (tail) statements.push(tail + (tail.endsWith(';') ? '' : ';'))
  return statements
}

/**
 * Reorder statements so the dump loads with wrangler d1 execute --local:
 * PRAGMA defer_foreign_keys = TRUE (wrangler rejects foreign_keys OFF/ON), CREATE TABLEs,
 * DELETE FROM sqlite_sequence, INSERTs (including the dump's sqlite_sequence rows), indexes/triggers.
 */
export function reorderD1Export(sql) {
  const statements = splitSqlStatements(sql)
  const tables = []
  const inserts = []
  const sequenceInserts = []
  let sawSequenceDelete = false
  const indexesAndTriggers = []
  const other = []

  for (const stmt of statements) {
    const upper = stmt.replace(/^\s+/, '').toUpperCase()
    if (upper.startsWith('PRAGMA ')) continue
    if (/^DELETE\s+FROM\s+["'`\[]?SQLITE_SEQUENCE\b/.test(upper)) {
      sawSequenceDelete = true
      continue
    }
    if (upper === 'BEGIN TRANSACTION;' || upper === 'BEGIN;' || upper === 'COMMIT;') continue
    if (upper.startsWith('CREATE TABLE ')) {
      tables.push(stmt)
    } else if (/^INSERT\s+(OR\s+\w+\s+)?INTO\s+["'\x60\[]?SQLITE_SEQUENCE\b/.test(upper)) {
      sequenceInserts.push(stmt)
    } else if (upper.startsWith('INSERT ')) {
      inserts.push(stmt)
    } else if (
      upper.startsWith('CREATE INDEX ') ||
      upper.startsWith('CREATE UNIQUE INDEX ') ||
      upper.startsWith('CREATE TRIGGER ') ||
      upper.startsWith('CREATE VIEW ')
    ) {
      indexesAndTriggers.push(stmt)
    } else {
      other.push(stmt)
    }
  }

  return [
    '-- Reordered by scripts/migrate-ega/restore-d1-backup.mjs for clean restore into empty D1/SQLite.',
    'PRAGMA defer_foreign_keys = TRUE;',
    'BEGIN TRANSACTION;',
    ...tables,
    ...(sequenceInserts.length > 0 || sawSequenceDelete ? ['DELETE FROM sqlite_sequence;'] : []),
    ...inserts,
    // Inserting explicit ids into AUTOINCREMENT tables adds sqlite_sequence rows, so reset it
    // after the inserts and then restore the dump's own sequence values.
    ...(sequenceInserts.length > 0 || sawSequenceDelete ? ['DELETE FROM sqlite_sequence;'] : []),
    ...sequenceInserts,
    ...indexesAndTriggers,
    ...other,
    'COMMIT;',
    '',
  ].join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const option = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback
  }
  const input = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
  if (!input) {
    console.error('Usage: node scripts/migrate-ega/restore-d1-backup.mjs backup.sql [--out restored.sql] [--sqlite file.db]')
    process.exit(2)
  }
  const raw = readFileSync(input, 'utf8')
  const reordered = reorderD1Export(raw)
  const outPath = option('--out', null)
  const sqlitePath = option('--sqlite', null)
  if (!outPath && !sqlitePath) {
    process.stdout.write(reordered)
    return
  }
  if (outPath) {
    writeFileSync(outPath, reordered)
    console.log('Wrote reordered backup to ' + outPath)
  }
  if (sqlitePath) {
    const db = new DatabaseSync(sqlitePath)
    db.exec(reordered)
    const fk = db.prepare('SELECT COUNT(*) AS n FROM pragma_foreign_key_check').get()
    db.close()
    if (Number(fk.n) > 0) {
      console.error('Foreign key check found ' + fk.n + ' violations after restore.')
      process.exit(1)
    }
    console.log('Restored cleanly into ' + sqlitePath + ' (0 foreign key violations).')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
