/** Only launches a disposable loopback Worker with local D1. No credentials or production bindings. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

// QAMRA_E2E_PORT moves the run off a busy 8787 and gives it its own database, so two runs can share a machine.
// Both serve dist/client. Build once first and set QAMRA_E2E_SKIP_BUILD=1, or one build empties the other's files.
const port = Number(process.env.QAMRA_E2E_PORT || 8787)
const root = resolve('.wrangler/e2e', process.env.QAMRA_E2E_PORT ?? '')
const state = resolve(root, 'state')
const config = resolve(root, 'wrangler.json')
const origin = 'http://127.0.0.1:' + port
const bin = resolve('node_modules/.bin/wrangler')
const env = { ...process.env, WRANGLER_SEND_METRICS:'false', XDG_CONFIG_HOME:resolve(root,'config'), XDG_CACHE_HOME:resolve(root,'cache') }
// Exclude credentials inherited from a developer shell, even if configured.
for (const name of Object.keys(env)) if (/^(?:CLOUDFLARE_|CF_API_|WRANGLER_API_TOKEN|T3_|HERMES_|EGA_)/.test(name)) delete env[name]
mkdirSync(root,{recursive:true})
rmSync(state,{recursive:true,force:true})
mkdirSync(state,{recursive:true})
writeFileSync(config,JSON.stringify({
  name:'qamra-local-e2e',main:resolve('src/worker/index.ts'),compatibility_date:'2026-12-01',
  workers_dev:false,preview_urls:false,assets:{ directory:resolve('dist/client'),binding:'ASSETS',not_found_handling:'single-page-application',run_worker_first:true },
  d1_databases:[{binding:'DB',database_name:'qamra-e2e',database_id:'00000000-0000-4000-8000-000000000001',migrations_dir:resolve('migrations')}],
  vars:{APP_ORIGIN:origin},observability:{enabled:false},
},null,2))
writeFileSync(resolve(root,'.dev.vars'),'QAMRA_LOCAL_E2E=1\nGRANT_KEYS='+JSON.stringify({1:Buffer.alloc(32,7).toString('base64')})+'\n',{mode:0o600})
function run(cmd,args) {
  const result = spawnSync(cmd,args,{stdio:'inherit',env})
  if (result.status!==0) process.exit(result.status??1)
}
if (!process.env.QAMRA_E2E_SKIP_BUILD) run('pnpm',['build'])
run(bin,['d1','migrations','apply','qamra-e2e','--local','--config',config,'--persist-to',state])
run(process.execPath,['scripts/seed-e2e.mjs',resolve(root,'seed.sql')])
run(bin,['d1','execute','qamra-e2e','--local','--config',config,'--persist-to',state,'--file',resolve(root,'seed.sql'),'-y'])
const child=spawn(bin,['dev','--local','--config',config,'--persist-to',state,'--ip','127.0.0.1','--port',String(port)],{stdio:'inherit',env})
for (const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>child.kill(sig))
child.on('exit',code=>process.exit(code??1))
