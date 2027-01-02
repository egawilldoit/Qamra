import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)
const headers={origin,'x-qamra-request':'1'}

test('a new task has a day, a start and an end, and they reach the details, the lists and the calendar link',async({page,request},testInfo)=>{
  test.setTimeout(150_000)
  const variant=testInfo.project.name,touch=variant.startsWith('android')
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+variant+'/phase8-'+name+'.png',animations:'disabled'})
  const audit=async(name:string)=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    expect(severe.map(v=>[name,v.id,v.nodes.slice(0,3).map(n=>n.target)])).toEqual([])
  }
  const made:string[]=[]
  const find=async(title:string)=>{
    const row=(await(await request.get('/api/native/tasks?limit=5&q='+encodeURIComponent(title))).json()).data[0]
    if(row&&!made.includes(row.id))made.push(row.id)
    return row
  }
  const {date:today}=await(await request.get('/api/native/today')).json() as {date:string}
  const tomorrow=new Date(Date.parse(today+'T12:00:00Z')+86_400_000).toISOString().slice(0,10)
  const popup=page.getByRole('dialog',{name:'New task'})
  const title=popup.getByRole('textbox',{name:'Task title'}),day=popup.getByLabel('Day',{exact:true}),start=popup.getByLabel('Start',{exact:true}),end=popup.getByLabel('End',{exact:true})
  const minutes=(clock:string)=>Number(clock.slice(0,2))*60+Number(clock.slice(3))

  // Keyboard only: open, type, Enter.
  await page.goto('/')
  await expect(page.getByRole('main').getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await page.keyboard.press('n')
  await expect(title).toBeFocused()
  await expect(start).toHaveValue(/^\d\d:[03]0$/)
  const [from,to]=[await start.inputValue(),await end.inputValue()]
  expect(minutes(to)-minutes(from)===60||to==='23:59').toBeTruthy()
  await shot('new-task');await audit('new task')
  await page.keyboard.type('Phase8 quick '+variant)
  await page.keyboard.press('Enter')
  await expect(popup).toHaveCount(0)
  await expect(page.getByText(new RegExp('^Task added: (today|tomorrow), '+from+'–'+to+'$')).first()).toBeVisible()
  const quick=await find('Phase8 quick '+variant)
  expect([[today,tomorrow].includes(quick.plannedForDate),quick.startTime,quick.endTime]).toEqual([true,from,to])

  // Every field is needed, and says so itself.
  await page.keyboard.press('n')
  await expect(start).toHaveValue(/\d/)
  await page.keyboard.press('Enter')
  await expect(popup.getByText('Give the task a title.')).toBeVisible()
  await expect(title).toBeFocused()
  await title.fill('Phase8 planned '+variant)
  await start.fill('');await start.blur()
  await popup.getByRole('button',{name:'Add task'}).click()
  await expect(popup.getByText('Choose a start time.')).toBeVisible()
  await start.fill('14:00');await start.blur()
  await expect(end).toHaveValue('15:00')
  await end.fill('13:00');await end.blur()
  await expect(popup.getByText('The end must be after the start, on the same day.')).toBeVisible()
  await popup.getByRole('button',{name:'Add task'}).click()
  await expect(popup).toBeVisible()
  await shot('new-task-error');await audit('new task error')
  await end.fill('14:45');await end.blur()
  // The length stays when the start moves.
  await start.fill('16:00');await start.blur()
  await expect(end).toHaveValue('16:45')
  await popup.getByRole('button',{name:'Tomorrow',exact:true}).click()
  if(!touch){
    // The calendar opens above the popup, and Escape closes only the calendar.
    await popup.getByRole('button',{name:/calendar|date/i}).first().click()
    await expect(page.getByRole('grid').first()).toBeVisible()
    await shot('new-task-calendar')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('grid')).toHaveCount(0)
    await expect(popup).toBeVisible()
    expect(await popup.evaluate(el=>el.contains(document.activeElement))).toBeTruthy()
  }
  await popup.getByRole('button',{name:'Add task'}).click()
  await expect(popup).toHaveCount(0)
  const planned=await find('Phase8 planned '+variant)
  expect([planned.plannedForDate,planned.startTime,planned.endTime]).toEqual([tomorrow,'16:00','16:45'])

  // From a list without days the task still gets one, and a project keeps its own tasks.
  for(const [path,project] of [['/inbox','p_inbox'],['/someday','p_inbox'],['/projects/e2e-project-1','e2e-project-1']] as const){
    await page.goto(path)
    await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible()
    if(project!=='p_inbox')await expect(page.getByRole('main').getByRole('heading',{name:'Gym demo',exact:true})).toBeVisible()
    await page.keyboard.press('n')
    await expect(start).toHaveValue(/\d/)
    await expect(day).not.toHaveValue('')
    await expect(popup.getByText(/no day|someday/i)).toHaveCount(0)
    await title.fill('Phase8 from '+path+' '+variant);await title.press('Enter')
    await expect(popup).toHaveCount(0)
    const row=await find('Phase8 from '+path+' '+variant)
    expect([row.projectId,row.someday,Boolean(row.plannedForDate&&row.startTime&&row.endTime)]).toEqual([project,false,true])
  }
  // The day on screen is the day of the new task.
  const later=new Date(Date.parse(today+'T12:00:00Z')+5*86_400_000).toISOString().slice(0,10)
  await page.goto('/?date='+later)
  await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible()
  await page.keyboard.press('n')
  await expect(start).toHaveValue(/\d/)
  await title.fill('Phase8 later '+variant);await title.press('Enter')
  await expect(popup).toHaveCount(0)
  expect((await find('Phase8 later '+variant)).plannedForDate).toBe(later)

  // The row shows the hours beside the day, and the details change them.
  await page.goto('/upcoming')
  const row=page.getByRole('main').getByRole('button',{name:new RegExp('^Phase8 planned '+variant)})
  await expect(row).toContainText('16:00–16:45')
  await row.click()
  const details=page.getByRole('dialog',{name:'Task details'})
  await expect(details.getByLabel('Start',{exact:true})).toHaveValue('16:00')
  // Hours changed elsewhere arrive while the details are open, with their length.
  expect((await request.patch('/api/native/tasks/'+planned.id,{headers,data:{endTime:'18:00'}})).ok()).toBeTruthy()
  const item=details.getByRole('textbox',{name:'Add a step'})
  await item.fill('Bring the papers');await item.press('Enter')
  await expect(details.getByLabel('End',{exact:true})).toHaveValue('18:00')
  await details.getByLabel('Start',{exact:true}).fill('09:00');await details.getByLabel('Start',{exact:true}).blur()
  await expect(details.getByLabel('End',{exact:true})).toHaveValue('11:00')
  await details.getByLabel('Planned for').fill(later)
  await details.getByLabel('Estimate (minutes)').scrollIntoViewIfNeeded()
  await shot('details');await audit('details')
  await details.getByRole('button',{name:'Save',exact:true}).click()
  await expect(details).toHaveCount(0)
  const changed=await find('Phase8 planned '+variant)
  expect([changed.plannedForDate,changed.startTime,changed.endTime]).toEqual([later,'09:00','11:00'])

  // The calendar link gives it those hours, and a task without hours its whole day.
  const plain=await(await request.post('/api/native/tasks',{headers,data:{title:'Phase8 plain '+variant,plannedForDate:later}})).json()
  made.push(plain.id)
  const feed=(await(await request.post('/api/calendar/feed',{headers,data:{replace:false}})).json()).url as string
  const event=async(id:string)=>(await(await request.get(feed)).text()).split('BEGIN:VEVENT').find(e=>e.replaceAll('\r\n ','').includes('UID:'+id+'@qamra'))??''
  const compact=later.replaceAll('-','')
  expect(await event(changed.id)).toContain('DTSTART;TZID=Africa/Casablanca:'+compact+'T090000')
  expect(await event(changed.id)).toContain('DTEND;TZID=Africa/Casablanca:'+compact+'T110000')
  expect(await event(plain.id)).toContain('DTSTART;VALUE=DATE:'+compact)
  await request.delete('/api/calendar/feed',{headers})

  // Without its day a task has no hours.
  await row.click()
  await details.getByRole('button',{name:'Clear date'}).click()
  await expect(details.getByLabel('Start',{exact:true})).toHaveCount(0)
  await details.getByRole('button',{name:'Save',exact:true}).click()
  await expect(details).toHaveCount(0)
  const cleared=await find('Phase8 planned '+variant)
  expect([cleared.plannedForDate,cleared.startTime,cleared.endTime]).toEqual([null,null,null])

  for(const id of made)expect((await request.patch('/api/native/tasks/'+id,{headers,data:{archived:true}})).ok()).toBeTruthy()
})
