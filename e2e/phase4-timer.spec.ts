import {expect,test} from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)

test.afterEach(async({request})=>{
  const state=await (await request.get('/api/native/timer')).json()
  if(state.running&&['e2e-task-0','e2e-task-1'].includes(state.running.taskId)){
    const stopped=await request.post('/api/native/timer/stop',{headers:{Origin:origin,'X-Qamra-Request':'1'},data:{sessionId:state.running.id,revision:state.running.revision,outcome:'no_change'}})
    expect(stopped.ok()).toBeTruthy()
  }
})
test('persistent timer and project-only time across navigation',async({page,request},info)=>{
  test.setTimeout(120_000)
  const phone=info.project.name.startsWith('android')
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+info.project.name+'/phase4-'+name+'.png',animations:'disabled'})
  const audit=async(name:string)=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    console.log(info.project.name,name,'axe',JSON.stringify(severe.map(v=>({id:v.id,target:v.nodes.slice(0,2).map(n=>n.target)}))))
    expect(severe.map(v=>v.id)).toEqual([])
  }
  const picker=page.getByRole('dialog',{name:/^(Start|Switch) timer$/})
  const running=page.getByRole('region',{name:'Running timer'})
  const panel=page.getByRole('region',{name:'Timer',exact:true})
  const overview=async(projectId?:string)=>(await (await request.get('/api/native/timer'+(projectId?'?projectId='+projectId:''))).json())
  await page.goto('/')
  const start=page.getByRole('banner').getByRole('button',{name:'Start timer',exact:true})
  await expect(start).toBeEnabled();await shot('idle')
  const row=page.getByRole('main').getByRole('button',{name:'Start timer for Prepare morning plan'})
  if(!phone)await page.mouse.move(1,1)
  await expect.poll(()=>row.evaluate(node=>{let opacity=1;for(let el:Element|null=node;el;el=el.parentElement)opacity*=Number(getComputedStyle(el).opacity);return opacity})).toBe(1)
  await start.click()
  await picker.getByRole('searchbox',{name:'Find a task'}).fill('Prepare morning plan')
  await picker.getByRole('button',{name:/Prepare morning plan/}).first().click()
  await expect(running.getByRole('button',{name:'Stop timer for Prepare morning plan'})).toBeVisible()
  expect((await overview()).running.projectId).toBe('e2e-project-0')
  if(phone){
    const bar=await running.boundingBox(),nav=await page.getByRole('navigation',{name:'Primary',exact:true}).boundingBox()
    expect(bar?.width).toBeGreaterThan(350)
    expect(Math.abs((bar!.y+bar!.height)-nav!.y)).toBeLessThanOrEqual(2)
  }else await expect(page.getByRole('banner').getByRole('region',{name:'Running timer'})).toBeVisible()
  await shot('running');await audit('running-timer')

  await page.goto('/projects/e2e-project-1?tab=time')
  await expect(panel.getByText('Timer running in Qamra demo',{exact:true})).toBeVisible()
  await expect(running.getByRole('button',{name:'Stop timer for Prepare morning plan'})).toBeVisible()
  const other=await overview('e2e-project-1')
  expect(other.running).toBeNull()
  expect(other.recentSessions.every((s:any)=>s.projectId==='e2e-project-1')).toBeTruthy()
  await panel.getByRole('button',{name:'Switch timer',exact:true}).click()
  // An eligible, non-running task from a third project must also be excluded.
  const outsideSearch=page.waitForResponse(r=>r.url().includes('/api/native/tasks?')&&new URL(r.url()).searchParams.get('q')==='Write receipt tests')
  await picker.getByRole('searchbox',{name:'Find a task'}).fill('Write receipt tests')
  const outside=await outsideSearch;expect(outside.ok()).toBeTruthy();expect((await outside.json()).data).toEqual([])
  await expect(picker.getByText('No available tasks.',{exact:true})).toBeVisible()
  await picker.getByRole('searchbox',{name:'Find a task'}).fill('Review design notes')
  await picker.getByRole('button',{name:/Review design notes/}).first().click()
  await expect(running.getByRole('button',{name:'Stop timer for Review design notes'})).toBeVisible()
  expect((await overview('e2e-project-1')).running.taskId).toBe('e2e-task-1')
  expect((await overview('e2e-project-0')).running).toBeNull()
  await running.getByRole('button',{name:'Stop timer for Review design notes'}).click()
  await page.getByRole('dialog',{name:'Stop timer'}).getByRole('button',{name:'Stop & save'}).click()
  await expect(running).toHaveCount(0)
  await expect(start).toBeEnabled()
  await panel.getByRole('button',{name:'History',exact:true}).click()
  await expect(panel.getByRole('heading',{name:'All-time by task (top 50)'})).toBeVisible()
  await expect(panel.getByRole('heading',{name:'All-time by project'})).toHaveCount(0)
  await expect(panel.getByText('· In progress',{exact:true}).first()).toBeVisible()
  await expect(panel.getByText('· in_progress',{exact:true})).toHaveCount(0)
  const scoped=await overview('e2e-project-1'),global=await overview()
  expect(scoped.weekSeconds).toBeLessThan(global.weekSeconds)
  expect(scoped.recentTasks.every((r:any)=>r.projectId==='e2e-project-1'&&!['done','blocked','canceled'].includes(r.taskStatus))).toBeTruthy()
  expect(scoped.byTask.length).toBeGreaterThan(0)
  await shot('project-time');await audit('project-time')
  if(info.project.name==='desktop-light'){
    // Commit a start, drop the response, then observe/stop it. A later click
    // must use a new retry key, not replay the already-ended session.
    await page.goto('/')
    let lostSession=''
    await page.route('**/api/native/timer/start',async route=>{
      const committed=await route.fetch();expect(committed.status()).toBe(201)
      lostSession=(await committed.json()).session.id;await route.abort()
    })
    await page.getByRole('main').getByRole('button',{name:'Start timer for Prepare morning plan',exact:true}).click()
    await expect(running.getByRole('button',{name:'Stop timer for Prepare morning plan'})).toBeVisible()
    await page.unroute('**/api/native/timer/start')
    expect(lostSession).not.toBe('')
    await running.getByRole('button',{name:'Stop timer for Prepare morning plan'}).click()
    await page.getByRole('dialog',{name:'Stop timer'}).getByRole('button',{name:'Stop & save'}).click()
    await expect(running).toHaveCount(0)
    await page.getByRole('main').getByRole('button',{name:'Start timer for Prepare morning plan',exact:true}).click()
    await expect(running.getByRole('button',{name:'Stop timer for Prepare morning plan'})).toBeVisible()
    expect((await overview()).running.id).not.toBe(lostSession)
    await running.getByRole('button',{name:'Stop timer for Prepare morning plan'}).click()
    await page.getByRole('dialog',{name:'Stop timer'}).getByRole('button',{name:'Stop & save'}).click()
    await expect(running).toHaveCount(0)
  }
})
