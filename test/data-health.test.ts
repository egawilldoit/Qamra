import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveEmpty, scopeIssue, healthSources } from '../src/ui/lib/data-health.ts'
import { isApplePlatform, shortcutHint } from '../src/ui/lib/platform.ts'
import type { CoverageDto, ConnectionDto } from '../src/shared/api.ts'

const partial: CoverageDto={connectionId:'t3',scopeId:'ended',label:'Recently finished or stopped threads',freshness:'fresh',extent:'partial',lastSuccessAt:100,errorCode:null}
test('partial source coverage does not replace a successfully loaded empty list',()=>{
  assert.equal(resolveEmpty([partial]),'empty')
  assert.equal(resolveEmpty([partial],undefined,true),'filtered')
  assert.equal(scopeIssue(partial),'partial coverage')
  assert.equal(resolveEmpty([{...partial,errorCode:'forbidden'}]),'expired')
  assert.equal(resolveEmpty([{...partial,extent:'complete'}]),'all-clear')
})
test('only Apple platforms show command shortcut hints',()=>{
  for(const platform of ['Win32','Linux x86_64','Linux armv8l','Android']){
    assert.equal(isApplePlatform(platform),false)
    assert.equal(shortcutHint(platform),'Ctrl K')
  }
  assert.equal(shortcutHint('MacIntel'),'⌘K')
  assert.equal(shortcutHint('iPad'),'⌘K')
})

test('newer failed scope wins over cached healthy connection coverage; equal read retains issue',()=>{
  const healthy={...partial,extent:'complete' as const,observedAt:100}
  const failed={...healthy,observedAt:200,errorCode:'timeout'}
  const connection={id:'t3',label:'T3 Code',state:'connected',freshness:'fresh',errorCode:null,coverage:[healthy]} as ConnectionDto
  assert.equal(healthSources([connection],[failed])[0]?.scopes[0]?.issue,'sync failed')
  assert.equal(healthSources([{...connection,coverage:[{...healthy,observedAt:200}]}],[failed])[0]?.scopes[0]?.issue,'sync failed')
  assert.equal(healthSources([{...connection,coverage:[{...healthy,observedAt:300}]}],[failed])[0]?.scopes[0]?.issue,null)
})
