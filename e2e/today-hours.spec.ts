import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator } from '@playwright/test'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)
const headers={origin,'x-qamra-request':'1'}
const HOURS=/\d\d:\d\d–\d\d:\d\d/

// The variants share one disposable database. Take this test's own plan away again, as phase 6 does.
test.afterEach(()=>{
  const root=resolve('.wrangler/e2e',process.env.QAMRA_E2E_PORT??'','state/v3/d1/miniflare-D1DatabaseObject')
  const file=readdirSync(root).find(x=>/^[0-9a-f]{64}\.sqlite$/.test(x))
  if(!file)throw Error('Local synthetic D1 not found')
  const db=new DatabaseSync(resolve(root,file))
  try{
    db.exec('PRAGMA busy_timeout=5000')
    if(!db.prepare("SELECT 1 FROM projects WHERE id='e2e-project-0' AND name='Qamra demo'").get())throw Error('Not synthetic fixture')
    db.exec("DELETE FROM day_plans WHERE EXISTS(SELECT 1 FROM json_each(day_plans.picks_json) j JOIN tasks t ON t.id=j.value WHERE t.title LIKE 'Hours fixture %')")
  }finally{db.close()}
})

test('Today shows the hours of a task in every list, and nothing extra without them',async({page,request},info)=>{
  test.setTimeout(150_000)
  const variant=info.project.name,prefix='Hours fixture '+variant+' '
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+variant+'/today-hours-'+name+'.png',animations:'disabled'})
  const audit=async(name:string)=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    expect(severe.map(v=>[name,v.id,v.nodes.slice(0,3).map(n=>n.target)])).toEqual([])
  }
  const {date:today}=await(await request.get('/api/native/today')).json() as {date:string}
  const old=new Date(Date.parse(today+'T12:00:00Z')-3*86_400_000).toISOString().slice(0,10)
  const ids:string[]=[]
  const make=async(name:string,data:Record<string,unknown>)=>{
    const res=await request.post('/api/native/tasks',{headers,data:{title:prefix+name,projectId:'e2e-project-1',plannedForDate:today,...data}})
    expect(res.ok()).toBeTruthy()
    const task=await res.json() as {id:string;title:string}
    ids.push(task.id)
    return task
  }
  const at=(startTime:string,endTime:string)=>({startTime,endTime})
  const late=await make('late',{...at('18:00','19:30'),estimateMinutes:45}),early=await make('early',at('08:00','09:00')),plain=await make('plain',{})
  const also=await make('also with a long title that has to wrap or shorten long before it reaches the hours beside it on a phone or a desktop',{...at('15:00','16:00'),dueDate:today,priority:'high'})
  const alsoPlain=await make('also plain',{}),evening=await make('evening',{...at('20:00','21:00'),evening:true})
  const overdue=await make('overdue',{...at('10:00','11:00'),plannedForDate:old}),started=await make('started',{...at('12:00','13:00'),plannedForDate:old,status:'in_progress'})
  const done=await make('done',{...at('07:00','07:30'),status:'done'})

  const main=page.getByRole('main'),now=page.getByRole('region',{name:'Now',exact:true})
  // The hours are whole: on one line, inside the row and inside the screen.
  const whole=async(row:Locator,text:string)=>{
    const span=row.getByText(text,{exact:true})
    await expect(span).toBeVisible()
    await span.scrollIntoViewIfNeeded()
    expect(await span.evaluate(el=>{
      const box=el.getBoundingClientRect(),line=Number.parseFloat(getComputedStyle(el).lineHeight),outer=el.closest('li,section')!.getBoundingClientRect()
      return [el.scrollWidth<=el.clientWidth+1||getComputedStyle(el).display==='inline',box.height<line*1.6,box.left>=outer.left,box.right<=outer.right+1,box.right<=innerWidth]
    })).toEqual([true,true,true,true,true])
  }
  const list=(name:string|RegExp)=>main.getByRole('list',{name})
  const row=(scope:Locator,title:string)=>scope.getByRole('listitem').filter({hasText:title}).last()

  // Choosing: the suggestions, then the draft.
  await page.goto('/')
  await expect(now.getByRole('heading',{name:'What will you work on today?'})).toBeVisible()
  for(const [task,text] of [[plain,''],[late,'18:00–19:30'],[early,'08:00–09:00']] as const){
    await now.getByRole('searchbox',{name:'Find a task to pick'}).fill(task.title)
    const found=row(now.getByRole('list',{name:'Matching tasks'}),task.title)
    await expect(found).toBeVisible()
    if(text)await whole(found,text);else await expect(found).not.toContainText(HOURS)
    await found.getByRole('button',{name:new RegExp('^Pick '+task.title)}).click()
    const picked=row(now.getByRole('list',{name:'Picked for today'}),task.title)
    if(text)await whole(picked,text);else await expect(picked).not.toContainText(HOURS)
  }
  await now.getByRole('searchbox',{name:'Find a task to pick'}).fill(overdue.title)
  await expect(now.getByRole('list',{name:'Matching tasks'}).getByText(/^\w{3} \d+, 10:00–11:00$/)).toBeVisible()
  await shot('choose');await audit('choose')
  await now.getByRole('button',{name:'Save plan'}).click()

  // The plan keeps the chosen order, whatever the hours say.
  await expect(now.getByText('Next up')).toBeVisible()
  await expect(now.getByRole('button',{name:plain.title,exact:true})).toBeVisible()
  await expect(now).not.toContainText(HOURS)
  const order=list('Picks in order')
  await expect(order.getByRole('listitem')).toHaveCount(2)
  await expect(order.getByRole('listitem').nth(0)).toContainText(late.title)
  await whole(order.getByRole('listitem').nth(0),'18:00–19:30')
  await whole(order.getByRole('listitem').nth(1),'08:00–09:00')

  // Hours changed in a row below reach the draft that is open above it.
  await now.getByRole('button',{name:'Change plan',exact:true}).click()
  const draft=row(now.getByRole('list',{name:'Picked for today'}),early.title)
  await whole(draft,'08:00–09:00')
  await order.getByRole('button',{name:new RegExp('^'+early.title)}).click()
  const details=page.getByRole('dialog',{name:'Task details'})
  await details.getByLabel('Start',{exact:true}).fill('08:15');await details.getByLabel('Start',{exact:true}).blur()
  await expect(details.getByLabel('End',{exact:true})).toHaveValue('09:15')
  await details.getByRole('button',{name:'Save',exact:true}).click()
  await expect(details).toHaveCount(0)
  await whole(draft,'08:15–09:15')
  await now.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(now.getByText('Next up')).toBeVisible()

  await whole(row(list(/^Also today/),also.title),'15:00–16:00')
  await expect(row(list(/^Also today/),alsoPlain.title)).not.toContainText(HOURS)
  await whole(row(list(/^This evening/),evening.title),'20:00–21:00')
  await shot('plan')
  await row(list(/^Also today/),also.title).evaluate(el=>el.scrollIntoView({block:'center'}))
  await shot('also');await audit('plan')

  // Another day's hours never stand alone.
  const more=async(scope:Locator,title:string)=>{
    const target=scope.getByRole('listitem').filter({hasText:title}).last(),button=scope.getByRole('button',{name:/^Show \d+ more$/})
    while(!await target.isVisible()&&await button.isVisible())await button.click()
    await expect(target).toBeVisible()
    return target
  }
  const triage=page.getByRole('region',{name:'Overdue',exact:true})
  await triage.getByRole('button',{name:'Show list',exact:true}).click()
  await expect(triage.getByRole('listitem').first()).toBeVisible()
  await whole(await more(triage,overdue.title),'Planned 3 days ago, 10:00–11:00')
  await shot('overdue')
  await triage.getByRole('button',{name:'Hide list',exact:true}).click()
  await main.getByRole('button',{name:/^Started, not finished/}).click()
  const startedRow=await more(main,started.title)
  await expect(startedRow).toContainText(/\w{3} \d+, 12:00–13:00/)
  await main.getByRole('button',{name:/^Started, not finished/}).click()
  await main.getByRole('button',{name:/^Done today/}).click()
  await whole(await more(main,done.title),'07:00–07:30')
  await shot('done');await audit('lists')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()

  // The window: the next pick, then the running task, which is in no list below.
  await now.getByRole('button',{name:'Later',exact:true}).click()
  await expect(now.getByRole('button',{name:late.title,exact:true})).toBeVisible()
  await whole(now,'18:00–19:30')
  expect((await request.post('/api/native/timer/start',{headers,data:{taskId:late.id}})).ok()).toBeTruthy()
  await page.reload()
  await expect(now.getByText('Working on')).toBeVisible()
  await whole(now,'18:00–19:30')
  await shot('running')
  expect((await request.post('/api/native/timer/stop',{headers,data:{outcome:'no_change'}})).ok()).toBeTruthy()

  for(const id of ids)expect((await request.patch('/api/native/tasks/'+id,{headers,data:{archived:true}})).ok()).toBeTruthy()
})
