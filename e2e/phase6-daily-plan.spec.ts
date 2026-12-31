import {expect,test} from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)

const headers={Origin:origin,'X-Qamra-Request':'1'}
// The four browser variants share one disposable DB. Remove only our synthetic
// ritual receipt between variants; no test endpoint or production binding.
function resetSyntheticPlan(){
  const root=resolve('.wrangler/e2e',process.env.QAMRA_E2E_PORT??'','state/v3/d1/miniflare-D1DatabaseObject')
  const file=readdirSync(root).find(x=>/^[0-9a-f]{64}\.sqlite$/.test(x))
  if(!file)throw Error('Local synthetic D1 not found')
  const db=new DatabaseSync(resolve(root,file))
  try{
    db.exec('PRAGMA busy_timeout=5000')
    if(!db.prepare("SELECT 1 FROM projects WHERE id='e2e-project-0' AND name='Qamra demo'").get())throw Error('Not synthetic fixture')
    db.exec("DELETE FROM day_plans WHERE picks_json<>'[]' AND NOT EXISTS(SELECT 1 FROM json_each(day_plans.picks_json) j LEFT JOIN tasks t ON t.id=j.value WHERE t.id IS NULL OR t.title NOT LIKE 'Phase6 fixture %')")
  }finally{db.close()}
}

test.afterEach(()=>resetSyntheticPlan())
test('morning triage, disjoint lists, ordered picks, and remembered shutdown',async({page,request},info)=>{
  test.setTimeout(180_000)
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+info.project.name+'/phase6-'+name+'.png',animations:'disabled'})
  const audit=async(name:string)=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    console.log(info.project.name,name,'axe',JSON.stringify(severe.map(v=>({id:v.id,targets:v.nodes.slice(0,2).map(n=>n.target)}))))
    expect(severe.map(v=>v.id)).toEqual([])
  }
  const get=async(path:string)=>{const res=await request.get('/api/native/'+path);expect(res.ok()).toBeTruthy();return res.json()}
  const post=async(path:string,data:unknown)=>{const res=await request.post('/api/native/'+path,{headers,data});expect(res.ok()).toBeTruthy();return res.json()}
  const today=(await get('today')).date
  const date=(n:number)=>new Date(Date.parse(today+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)
  const prefix='Phase6 fixture '+info.project.name+' '
  const tasks=[]
  for(let i=0;i<7;i++)tasks.push(await post('tasks',{title:prefix+String(i),projectId:'e2e-project-0',...(i<5||i===6?{dueDate:date(-40)}:{}),estimateMinutes:30}))
  const f=tasks[5],extra=tasks[6]
  const recur=await request.patch('/api/native/tasks/'+f.id,{headers,data:{revision:f.revision,recurrence:{rule:'daily',anchorDate:today,timezone:'Africa/Casablanca'}}})
  expect(recur.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('region',{name:'Now',exact:true})).toBeVisible()
  await expect(page.getByRole('heading',{name:'What will you work on today?',exact:true})).toBeVisible()
  const overdue=page.getByRole('region',{name:'Overdue',exact:true})
  await expect(overdue.getByRole('heading',{name:'Overdue',exact:true})).toBeVisible()
  await shot('today');await audit('today-plan')
  await overdue.getByRole('button',{name:'Show list',exact:true}).click()
  // Real bulk operation: both selected move out of triage into Also today.
  await page.getByRole('checkbox',{name:'Select '+tasks[0].title,exact:true}).check()
  await page.getByRole('checkbox',{name:'Select '+tasks[1].title,exact:true}).check()
  await shot('triage');await audit('overdue-selection')
  await page.getByRole('button',{name:'Do today selected',exact:true}).click()
  await page.getByRole('dialog').getByRole('button',{name:'Confirm Do today'}).click()
  await expect(page.getByRole('checkbox',{name:'Select '+tasks[0].title,exact:true})).toHaveCount(0)
  // Single decisions live in the row menu: no confirmation, but an Undo.
  const menu=async(i:number,label:string)=>{
    await overdue.getByRole('button',{name:'Actions for '+tasks[i].title,exact:true}).click()
    // A menu under a mouse, a bottom sheet of buttons under a finger.
    const sheet=page.getByRole('dialog',{name:'Actions for '+tasks[i].title})
    await page.getByRole('menuitem',{name:label,exact:true}).or(sheet.getByRole('button',{name:label,exact:true})).click()
    await expect(overdue.getByRole('checkbox',{name:'Select '+tasks[i].title,exact:true})).toHaveCount(0)
  }
  await menu(2,'Tomorrow')
  await page.getByRole('button',{name:'Undo',exact:true}).click()
  await expect(overdue.getByRole('checkbox',{name:'Select '+tasks[2].title,exact:true})).toBeVisible()
  expect((await get('tasks/'+tasks[2].id)).plannedForDate).toBeNull()
  await menu(2,'Tomorrow');await menu(3,'Someday');await menu(4,'Drop')
  expect((await get('tasks/'+tasks[2].id)).plannedForDate).toBe(date(1))
  expect((await get('tasks/'+tasks[2].id)).dueDate).toBe(date(-40))
  expect((await get('tasks/'+tasks[4].id)).status).toBe('canceled')
  const someday=await get('tasks?view=someday&q='+encodeURIComponent(tasks[3].title))
  expect(someday.data.map((t:{id:string})=>t.id)).toEqual([tasks[3].id])
  await page.goto('/someday')
  await expect(page.getByRole('heading',{name:'Someday',exact:true})).toBeVisible()
  await page.getByRole('searchbox',{name:'Filter Someday'}).fill(tasks[3].title)
  await expect(page.getByRole('button',{name:new RegExp('^'+tasks[3].title)})).toBeVisible()
  await shot('someday');await audit('someday')
  await page.goto('/anytime')
  await page.getByRole('searchbox',{name:'Filter Anytime'}).fill(f.title)
  await expect(page.getByRole('button',{name:new RegExp('^'+f.title)})).toBeVisible()
  await shot('anytime');await audit('anytime')
  await page.goto('/')
  // Plan in place: search, pick in order, reorder, save.
  const now=page.getByRole('region',{name:'Now',exact:true})
  for(const task of [extra,tasks[0],f]){
    await now.getByRole('searchbox',{name:'Find a task to pick'}).fill(task.title)
    await now.getByRole('button',{name:new RegExp('^Pick '+task.title)}).click()
    await expect(now.getByRole('button',{name:'Remove '+task.title,exact:true})).toBeVisible()
  }
  await now.getByRole('button',{name:'Move '+tasks[0].title+' up',exact:true}).click()
  await shot('planning');await audit('planning')
  await now.getByRole('button',{name:'Save plan',exact:true}).click()
  await expect(now.getByText('Next up',{exact:true})).toBeVisible()
  await expect(now.getByRole('heading',{name:tasks[0].title,exact:true})).toBeVisible()
  await expect(now.getByText('0 of 3 done',{exact:true})).toBeVisible()
  expect((await get('today')).sections.picks.map((t:{id:string})=>t.id)).toEqual([tasks[0].id,extra.id,f.id])
  // Confirm the plan survives a full navigation/reload, and lists stay disjoint.
  await page.reload()
  await expect(now.getByText('Next up',{exact:true})).toBeVisible()
  await expect(page.getByRole('list',{name:'Picks in order'}).getByRole('listitem')).toHaveCount(2)
  await shot('planned');await audit('planned')
  expect((await get('tasks?view=anytime&q='+encodeURIComponent(f.title))).data).toEqual([])
  // Rows stay live while the plan is being changed. The draft follows them, and Undo restores the same order.
  await now.getByRole('button',{name:'Change plan',exact:true}).click()
  const inDraft=now.getByRole('button',{name:'Remove '+extra.title,exact:true})
  await expect(inDraft).toBeVisible()
  await page.getByRole('list',{name:'Picks in order'}).getByRole('button',{name:'Actions for '+extra.title,exact:true}).click()
  await page.getByRole('menuitem',{name:'Take out of the plan',exact:true}).or(page.getByRole('dialog',{name:'Actions for '+extra.title}).getByRole('button',{name:'Take out of the plan',exact:true})).click()
  await expect(inDraft).toHaveCount(0)
  await page.getByRole('button',{name:'Undo',exact:true}).click()
  await expect(inDraft).toBeVisible()
  expect((await get('today')).sections.picks.map((t:{id:string})=>t.id)).toEqual([tasks[0].id,extra.id,f.id])
  await now.getByRole('button',{name:'Cancel',exact:true}).click()
  await page.getByRole('button',{name:'Shut down the day',exact:true}).click()
  const shutdown=page.getByRole('dialog',{name:'Shutdown review'})
  for(const [task,label] of [[tasks[0],'Tomorrow'],[extra,'Someday'],[f,'Done']] as const){
    await shutdown.getByRole('button',{name:label+' for '+task.title,exact:true}).click()
  }
  await shot('shutdown');await audit('shutdown')
  await shutdown.getByRole('button',{name:'Next',exact:true}).click()
  await expect(shutdown.getByText('No running timer.',{exact:true})).toBeVisible()
  await expect(shutdown.getByRole('link',{name:/Close the money day/})).toBeVisible()
  await expect(shutdown.getByRole('link',{name:/Glance at Needs me/})).toBeVisible()
  await shutdown.getByRole('button',{name:'Next',exact:true}).click()
  await shutdown.getByLabel('Shutdown note').fill('Finished synthetic picks')
  if(info.project.name==='desktop-light'){
    let submitted:Record<string,unknown>|undefined
    await page.route('**/api/native/day-plan/shutdown',async route=>{
      submitted=route.request().postDataJSON()
      const committed=await route.fetch();expect(committed.ok()).toBeTruthy();await route.abort()
    })
    await shutdown.getByRole('button',{name:'Finish shutdown',exact:true}).click()
    await expect(shutdown.getByRole('alert')).toBeVisible()
    expect((await get('today')).plan.shutdownAt).not.toBeNull()
    await page.unroute('**/api/native/day-plan/shutdown')
    const retry=page.waitForRequest(r=>r.url().endsWith('/api/native/day-plan/shutdown')&&r.method()==='POST')
    await shutdown.getByRole('button',{name:'Finish shutdown',exact:true}).click()
    expect((await retry).postDataJSON()).toEqual(submitted)
  }else await shutdown.getByRole('button',{name:'Finish shutdown',exact:true}).click()
  await expect(shutdown).toHaveCount(0)
  await page.reload()
  await expect(now.getByRole('heading',{name:'The day is closed',exact:true})).toBeVisible()
  await expect(now.getByText('Finished synthetic picks',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Shut down the day',exact:true})).toHaveCount(0)
  const done=await get('today')
  expect(done.plan.note).toBe('Finished synthetic picks')
  expect(done.plan.shutdownAt).not.toBeNull()
  expect(done.sections.picks).toEqual([])
  expect((await get('tasks/'+f.id)).status).toBe('done')
  const occurrence=await get('tasks?view=all_open&q='+encodeURIComponent(f.title))
  expect(occurrence.data.filter((t:{title:string})=>t.title===f.title)).toHaveLength(1)
})
