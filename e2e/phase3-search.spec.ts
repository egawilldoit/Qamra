import { expect,test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)
test('server-backed global search, actions and recent results',async({page,request},testInfo)=>{
  test.setTimeout(120_000)
  const requests:string[]=[]
  page.on('request',r=>{if(r.url().includes('/api/'))requests.push(r.url())})
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+testInfo.project.name+'/phase3-'+name+'.png',animations:'disabled'})
  const palette=page.getByRole('dialog',{name:'Command palette'})
  const input=palette.getByRole('combobox',{name:'Search tasks, projects, expenses, bots and sessions'})
  const open=async()=>{await page.getByRole('button',{name:/^Search( |$)/}).click();await expect(input).toBeFocused()}
  const find=async(query:string,name:RegExp)=>{await input.fill(query);const option=palette.getByRole('option',{name}).first();await expect(option).toBeVisible();return option}
  const audit=async()=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    console.log(testInfo.project.name,'palette axe',JSON.stringify(severe.map(v=>({id:v.id,target:v.nodes.slice(0,3).map(n=>n.target)}))))
    expect(severe.map(v=>v.id)).toEqual([])
  }
  await page.goto('/')
  await expect(page.getByRole('button',{name:/^Pick Prepare morning plan/})).toBeVisible()
  requests.length=0
  await open()
  await expect(palette.getByRole('option',{name:/^New task/})).toBeVisible()
  await shot('empty')
  await input.fill('x'.repeat(120))
  await expect(palette.getByRole('option',{name:/Prepare morning plan/})).toHaveCount(0)
  const longSearch=await request.get('/api/search?q='+('x'.repeat(120)))
  expect(longSearch.ok()).toBeTruthy()
  await find('Prepare morning plan',/Prepare morning plan/)
  await shot('task')
  await audit()
  expect(requests.some(url=>url.includes('/api/search?q='))).toBeTruthy()
  expect(requests.some(url=>url.includes('/api/items')&&url.includes('limit=100'))).toBeFalsy()
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(page).toHaveURL(/task=e2e-task-0/)
  await expect(page.getByRole('dialog',{name:'Task details'}).getByRole('textbox',{name:'Title'})).toHaveValue('Prepare morning plan')
  await page.getByRole('button',{name:'Close task details'}).click()
  await expect(page).not.toHaveURL(/task=/)

  await open()
  await expect(palette.getByRole('option',{name:/Prepare morning plan/}).first()).toBeVisible()
  await (await find('Synthetic coffee',/Synthetic coffee/)).click()
  await expect(page).toHaveURL(/money.*movement=/)
  await expect(page.getByRole('region',{name:'Selected expense'}).getByText('Synthetic coffee',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Close expense'}).click()
  await expect(page).not.toHaveURL(/movement=/)

  await open()
  await (await find('Synthetic Bot',/Synthetic Bot/)).click()
  await expect(page).toHaveURL(/items\/e2e-bot/)
  await page.getByRole('button',{name:'Back',exact:true}).click()
  await open()
  await input.fill('Gym demo')
  await palette.getByRole('group',{name:'Projects'}).getByRole('option',{name:/^Gym demo/}).click()
  await expect(page).toHaveURL(/projects\/e2e-project-1/)
  await expect(page.getByRole('main').getByRole('heading',{name:'Gym demo',exact:true})).toBeVisible()

  await open()
  await input.fill('>archive a')
  await expect(palette.getByRole('group',{name:'Pages'})).toHaveCount(0)
  await find('>archive current project',/^Archive current project/)
  await find('>',/^New task/)
  await shot('actions')
  await palette.getByRole('option',{name:/^New expense/}).click()
  await expect(page.getByRole('dialog',{name:'Add expense'})).toBeVisible()
  await page.getByRole('dialog',{name:'Add expense'}).getByRole('button',{name:'Close',exact:true}).click()

  await open()
  await (await find('>start timer',/Start timer/)).click()
  const timerPicker=page.getByRole('dialog',{name:/^(Start|Switch) timer$/})
  await expect(timerPicker).toBeVisible()
  const taskSearch=timerPicker.getByRole('searchbox',{name:'Find a task'})
  const longQuery=page.waitForResponse(r=>r.url().includes('/api/native/tasks?')&&new URL(r.url()).searchParams.get('q')?.length===120)
  await taskSearch.fill('x'.repeat(180))
  expect((await longQuery).ok()).toBeTruthy()
  await taskSearch.fill('Prepare morning plan')
  await timerPicker.getByRole('button',{name:/Prepare morning plan/}).first().click()
  await expect(timerPicker).toHaveCount(0)
  await open()
  await (await find('>stop timer',/Stop timer/)).click()
  const stop=page.getByRole('dialog',{name:'Stop timer'})
  await stop.getByRole('button',{name:'Stop & save'}).click()
  await expect(stop).toHaveCount(0)

  if(testInfo.project.name==='desktop-light'){
    // Commit a start on synthetic D1 but lose its HTTP response. Closing a
    // failed operation then starting again must allocate a fresh retry key.
    let lostSession=''
    await page.route('**/api/native/timer/start',async route=>{
      const committed=await route.fetch()
      expect(committed.ok()).toBeTruthy()
      lostSession=(await committed.json()).session.id
      await route.abort()
    },{times:1})
    await open()
    await (await find('>start timer',/Start timer/)).click()
    await timerPicker.getByRole('searchbox',{name:'Find a task'}).fill('Prepare morning plan')
    await timerPicker.getByRole('button',{name:/Prepare morning plan/}).first().click()
    await expect(timerPicker.getByText('The timer could not be started. Try again.',{exact:true})).toBeVisible()
    expect(lostSession).not.toBe('')
    await timerPicker.getByRole('button',{name:'Cancel',exact:true}).click()
    await page.getByRole('banner').getByRole('button',{name:'Stop timer for Prepare morning plan'}).click()
    await stop.getByRole('button',{name:'Stop & save'}).click()
    await expect(stop).toHaveCount(0)
    await open();await (await find('>start timer',/Start timer/)).click()
    await timerPicker.getByRole('searchbox',{name:'Find a task'}).fill('Prepare morning plan')
    await timerPicker.getByRole('button',{name:/Prepare morning plan/}).first().click()
    await expect(timerPicker).toHaveCount(0)
    const running=(await (await request.get('/api/native/timer')).json()).running
    expect(running?.id).toBeTruthy();expect(running.id).not.toBe(lostSession)
    await open();await (await find('>stop timer',/Stop timer/)).click()
    await stop.getByRole('button',{name:'Stop & save'}).click()
    await expect(stop).toHaveCount(0)
  }

  // Disposable synthetic project; confirmation is required before its archive.
  const name='Phase3 disposable '+testInfo.project.name
  const created=await request.post('/api/native/projects',{data:{name},headers:{Origin:origin,'X-Qamra-Request':'1'}})
  expect(created.ok()).toBeTruthy()
  await open()
  await (await find('>archive '+name,new RegExp('Archive '+name))).click()
  const archive=page.getByRole('dialog',{name:'Archive project'})
  await expect(archive.getByText(name,{exact:true})).toBeVisible()
  await archive.getByRole('button',{name:'Archive project',exact:true}).click()
  await expect(archive).toHaveCount(0)
  const after=await request.get('/api/search?q='+encodeURIComponent(name))
  expect((await after.json()).groups.projects).toEqual([])
})
