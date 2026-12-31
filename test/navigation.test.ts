import assert from 'node:assert/strict'
import test from 'node:test'
import {breadcrumbs,shortcutAction} from '../src/ui/lib/navigation.ts'
import {parseSearch} from '../src/ui/lib/search.ts'
test('breadcrumbs identify the entity and avoid duplicate space names',()=>{
  assert.deepEqual(breadcrumbs('/agents',{}),[{label:'Agents'}])
  assert.deepEqual(breadcrumbs('/projects/p1',{tab:'time'},'A real project'),[{label:'Work',href:'/'},{label:'Projects',href:'/projects'},{label:'A real project'}])
  assert.deepEqual(breadcrumbs('/items/bot1',{},'My bot'),[{label:'Agents',href:'/agents'},{label:'My bot'}])
  assert.equal(parseSearch({task:'abc-123',tab:'tasks'}).task,'abc-123')
  assert.equal(parseSearch({task:'../../invalid'}).task,undefined)
})
test('shortcuts ignore editable targets and open dialogs',()=>{
  for(const key of ['n','/','?','g','t','k']){
    assert.equal(shortcutAction(key,false,false,true,false,true),null)
    assert.equal(shortcutAction(key,false,false,false,true,true),null)
  }
  assert.equal(shortcutAction('k',true,false,false,false,false),'search')
  assert.equal(shortcutAction('U',false,false,false,false,true),'/upcoming')
  assert.equal(shortcutAction('?',false,false,false,false,false),'help')
})
