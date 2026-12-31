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

function d1(db: DatabaseSync, beforeBatch?:()=>void) {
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
      beforeBatch?.()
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

test('both source assignment routes reject a destination archived after the precheck',async()=>{
  const db=new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON')
  const dir=new URL('../migrations/',import.meta.url)
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL(file,dir),'utf8').replaceAll('--> statement-breakpoint',''))
  db.exec("INSERT INTO projects(id,name) VALUES ('p_source','Source'),('p_target','Target')")
  db.exec("UPDATE connections SET auth_state='connected' WHERE id='hermes'")
  db.exec("INSERT INTO project_links(id,connection_id,identity_type,native_id,label,project_id) VALUES ('link','hermes','hermes_bot','example','Bot','p_target')")
  db.exec("INSERT INTO items(id,connection_id,kind,native_key,title,native_state,state,observed_at,digest,project_id,container_key) VALUES ('fixture','hermes','bot','example','Bot','online','online',1,'fixture','p_target','example')")
  const app=new Hono()
  writeRoutes.onError((error,c)=>{if(error&&typeof error==='object'&&'status' in error)return c.json({error:error.message},(error as {status:number}).status);throw error})
  app.route('/api',writeRoutes)
  const call=async(path:string,payload:unknown, beforeBatch?:()=>void)=>{
    const body=JSON.stringify(payload)
    return app.request('http://qamra.test'+path,{method:'PUT',headers:{'content-type':'application/json','content-length':String(body.length)},body},{DB:d1(db,beforeBatch)})
  }
  const archive=()=>db.exec("UPDATE projects SET archived=1,status='archived',revision=revision+1 WHERE id='p_source'")
  const reset=()=>db.exec("UPDATE projects SET archived=0,status='active' WHERE id='p_source'")
  const link=()=>db.prepare("SELECT project_id,revision FROM project_links WHERE id='link'").get() as {project_id:string;revision:number}
  const rev=link().revision
  assert.equal((await call('/api/project-links/link',{projectId:'p_source',revision:rev},archive)).status,409)
  assert.equal(link().project_id,'p_target');assert.equal(link().revision,rev)
  reset()
  assert.equal((await call('/api/items/fixture/project',{projectId:'p_source'},archive)).status,409)
  assert.equal((db.prepare("SELECT project_id FROM items WHERE id='fixture'").get() as {project_id:string}).project_id,'p_target')
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM project_links WHERE identity_type='item'").get() as {n:number}).n,0)
  assert.equal((await call('/api/items/fixture/project',{projectId:'p_source',inherit:true})).status,200)
  assert.equal((await call('/api/project-links/link',{projectId:null,revision:rev})).status,200)
})
