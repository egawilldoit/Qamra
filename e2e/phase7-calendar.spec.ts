import {expect,test} from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

/** Synthetic calendar rows in the disposable local database. Google is never contacted. */
function withDb(work:(db:DatabaseSync)=>void){
  const root=resolve('.wrangler/e2e',process.env.QAMRA_E2E_PORT??'','state/v3/d1/miniflare-D1DatabaseObject')
  const file=readdirSync(root).find(x=>/^[0-9a-f]{64}\.sqlite$/.test(x))
  if(!file)throw Error('Local synthetic D1 not found')
  const db=new DatabaseSync(resolve(root,file))
  try{
    db.exec('PRAGMA busy_timeout=5000')
    if(!db.prepare("SELECT 1 FROM projects WHERE id='e2e-project-0' AND name='Qamra demo'").get())throw Error('Not synthetic fixture')
    work(db)
  }finally{db.close()}
}
const clear=()=>withDb(db=>db.exec("DELETE FROM calendar_feed;DELETE FROM calendar_events;DELETE FROM calendar_task_links;UPDATE calendar_account SET state='disconnected',calendars='[]',task_calendar_id=NULL,last_success_at=NULL,error_code=NULL WHERE id=1"))
test.beforeEach(clear)
test.afterEach(clear)

test('calendar events beside tasks, and the Google Calendar connection',async({page,request},info)=>{
  test.setTimeout(120_000)
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+info.project.name+'/phase7-'+name+'.png',animations:'disabled'})
  const audit=async()=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    expect(severe.map(v=>({id:v.id,targets:v.nodes.slice(0,2).map(n=>n.target)}))).toEqual([])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0)
  }
  const google=page.getByRole('region',{name:'Google Calendar two-way sync'})

  await page.goto('/settings/connections')
  await expect(page.getByRole('region',{name:'Google Calendar',exact:true})).toBeVisible()
  await expect(page.getByRole('heading',{name:'EGA House'})).toBeVisible()
  // This deployment has no Google client, so its setup stays out of sight.
  await expect(google).toHaveCount(0)

  const today=(await (await request.get('/api/native/today')).json()).date as string
  const day=(n:number)=>new Date(Date.parse(today+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)
  const at=(n:number,hour:number)=>Date.parse(day(n)+'T00:00:00Z')+hour*3600000
  withDb(db=>{
    const add=db.prepare('INSERT INTO calendar_events(calendar_id,event_id,title,all_day,starts_at,ends_at,first_date,last_date,url,task_id) VALUES(?,?,?,?,?,?,?,?,?,?)')
    add.run('personal','e1','Family visit',1,null,null,day(0),day(0),'https://calendar.google.com/',null)
    add.run('personal','e2','Call with the accountant about the yearly summary',0,at(0,9),at(0,10),day(0),day(0),'https://calendar.google.com/',null)
    add.run('qamra','e3','Review design notes',0,at(0,23),at(0,23.5),day(0),day(0),null,'e2e-task-1')
    add.run('personal','e4','Train to Rabat',0,at(1,8),at(1,9),day(1),day(1),'https://calendar.google.com/',null)
    db.prepare("UPDATE calendar_account SET state='connected',calendars=?,task_calendar_id='qamra',last_success_at=? WHERE id=1")
      .run(JSON.stringify([{id:'personal',name:'Personal',shown:true,syncedAt:1},{id:'qamra',name:'Qamra',shown:true,syncedAt:1},{id:'x@group.v.calendar.google.com',name:'Holidays in Morocco',shown:false,syncedAt:0}]),Date.now())
  })

  await page.goto('/')
  const agenda=page.getByRole('list',{name:'Calendar events'})
  await expect(agenda.getByRole('listitem')).toHaveCount(3)
  await expect(agenda.getByText('All day')).toBeVisible()
  await expect(agenda.getByRole('link',{name:/Family visit/})).toHaveAttribute('href','https://calendar.google.com/')
  await agenda.scrollIntoViewIfNeeded()
  await audit();await shot('today')
  await agenda.getByRole('button',{name:/Review design notes/}).click()
  await expect(page).toHaveURL(/task=e2e-task-1/)
  await page.getByRole('button',{name:'Close task details'}).click()

  await page.goto('/upcoming')
  await expect(page.getByRole('heading',{name:'Tomorrow'})).toBeVisible()
  await expect(page.getByRole('list',{name:'Calendar events '+day(1)}).getByText('Train to Rabat')).toBeVisible()
  await audit();await shot('upcoming')

  await page.goto('/settings/connections')
  await expect(google.getByText('Connected',{exact:true})).toBeVisible()
  await expect(google.getByLabel('Put my tasks in')).toHaveValue('qamra')
  await expect(google.getByRole('checkbox',{name:'Personal'})).toBeChecked()
  await expect(google.getByRole('checkbox',{name:'Holidays in Morocco'})).not.toBeChecked()
  await audit();await shot('connection')
  await google.getByRole('checkbox',{name:'Personal'}).click()
  await expect(google.getByRole('checkbox',{name:'Personal'})).not.toBeChecked()
  // Access ended and the Google client is gone: only leaving is possible.
  withDb(db=>db.exec("UPDATE calendar_account SET state='expired' WHERE id=1"))
  await page.reload()
  await expect(google.getByRole('button',{name:'Connect again'})).toBeDisabled()
  await google.getByRole('button',{name:'Disconnect'}).click()
  await page.getByRole('button',{name:'Disconnect',exact:true}).last().click()
  await expect(google).toHaveCount(0)
  expect((await (await request.get(`/api/calendar/events?from=${day(0)}&to=${day(7)}`)).json()).data).toEqual([])
  await page.goto('/')
  await expect(page.getByRole('heading',{level:1,name:'Today'})).toBeVisible()
  await expect(agenda).toHaveCount(0)
})

test('the private calendar link: get it, copy it, replace it and turn it off',async({page,request,context},info)=>{
  test.setTimeout(120_000)
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+info.project.name+'/phase7-'+name+'.png',animations:'disabled'})
  const audit=async()=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    expect(severe.map(v=>({id:v.id,targets:v.nodes.slice(0,2).map(n=>n.target)}))).toEqual([])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0)
  }
  const card=page.getByRole('region',{name:'Google Calendar',exact:true})
  const link=card.getByRole('textbox',{name:'Your private link'})

  await page.goto('/settings/connections')
  await expect(card.getByText('Off',{exact:true})).toBeVisible()
  await audit();await shot('link-off')
  await card.getByRole('button',{name:'Get my link'}).click()
  await expect(link).toHaveValue(/\/calendar-feed\/[A-Za-z0-9_-]{43}\.ics$/)
  const first=await link.inputValue()
  await expect(card.getByText(/one way/)).toBeVisible()
  // Every step can be read in full, also on a phone.
  expect(await card.getByRole('listitem').evaluateAll(items=>items.flatMap(item=>[item,...item.querySelectorAll('*')]).filter(x=>x.scrollWidth>x.clientWidth+1&&getComputedStyle(x).textOverflow==='ellipsis').length)).toBe(0)
  await audit();await shot('link-on')
  await card.getByRole('button',{name:'Copy link'}).click()
  await expect(card.getByRole('button',{name:'Copied'})).toBeVisible()
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(first)

  const feed=await request.get(first)
  expect(feed.status()).toBe(200)
  expect(feed.headers()['content-type']).toBe('text/calendar; charset=utf-8')
  expect(feed.headers()['cache-control']).toBe('private, no-store')
  const text=await feed.text()
  expect(text).toContain('UID:e2e-task-1@qamra\r\n')
  expect(text).toContain('SUMMARY:Review design notes\r\n')
  expect(text).not.toContain('Waiting for synthetic review')
  expect((await request.head(first)).status()).toBe(200)

  await page.reload()
  await expect(link).toHaveValue(first)
  await card.getByRole('button',{name:'Make a new link'}).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await shot('link-replace')
  await page.getByRole('alertdialog').getByRole('button',{name:'Make a new link'}).click()
  await expect(link).not.toHaveValue(first)
  const second=await link.inputValue()
  expect((await request.get(first)).status()).toBe(404)
  expect((await request.get(second)).status()).toBe(200)
  // The change went through but its answer was lost. The dead link must not stay on screen.
  await page.route('**/api/calendar/feed',async route=>{if(route.request().method()!=='POST')return route.continue();await route.fetch();await route.abort()})
  await card.getByRole('button',{name:'Make a new link'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Make a new link'}).click()
  await expect(card.getByRole('alert')).toBeVisible()
  await expect(link).toHaveValue(/\.ics$/)
  await expect(link).not.toHaveValue(second)
  const third=await link.inputValue()
  expect((await request.get(second)).status()).toBe(404)
  expect((await request.get(third)).status()).toBe(200)
  await page.unroute('**/api/calendar/feed')
  await card.getByRole('button',{name:'Turn off'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Turn off'}).click()
  await expect(card.getByText('Off',{exact:true})).toBeVisible()
  expect((await request.get(third)).status()).toBe(404)
})
