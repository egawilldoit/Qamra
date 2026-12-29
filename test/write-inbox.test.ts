import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Hono } from 'hono'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

function d1(db: DatabaseSync) {
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values.map((v) => (v === undefined ? null : v))),
    first: async () => db.prepare(sql).get(...(params as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])), success: true, meta: {} }),
    run: async () => {
      const result = db.prepare(sql).run(...(params as never[]))
      return { results: [], success: true, meta: { changes: Number(result.changes) } }
    },
    __sql: sql,
    __params: params,
  })
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: { __sql: string; __params: unknown[] }[]) => {
      db.exec('BEGIN')
      try {
        const out = statements.map((s) => ({ results: db.prepare(s.__sql).all(...(s.__params as never[])), success: true, meta: {} }))
        db.exec('COMMIT')
        return out
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

const bundled = join(mkdtempSync(join(tmpdir(), 'qamra-write-')), 'write.mjs')
execFileSync('node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/bin/esbuild', [
  'src/worker/routes/write.ts', '--bundle', '--format=esm', '--platform=node', '--outfile=' + bundled,
])
const { writeRoutes } = await import(pathToFileURL(bundled).href)

test('PUT /projects/:id cannot archive the Inbox project', async () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8').replaceAll('--> statement-breakpoint', ''))
  }
  const app = new Hono()
  app.onError((error, c) => {
    console.log('onError', error && (error as any).status, error && (error as any).name)
    if (error && typeof error === 'object' && 'status' in error) return c.json({ error: (error as { message: string }).message }, (error as { status: number }).status)
    throw error
  })
  app.route('/api', writeRoutes)
  const inbox = db.prepare('SELECT id, revision FROM projects WHERE is_inbox = 1').get() as { id: string; revision: number }
  const body = JSON.stringify({ archived: true, revision: inbox.revision })
  const response = await app.request('http://qamra.test/api/projects/' + inbox.id, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
    body,
  }, { DB: d1(db) })
  assert.notEqual(response.status, 200)
  assert.ok(response.status >= 400)
  assert.equal((db.prepare('SELECT archived FROM projects WHERE id = ?').get(inbox.id) as { archived: number }).archived, 0)
})
