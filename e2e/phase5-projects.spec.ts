import {expect,test} from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const origin='http://127.0.0.1:'+(process.env.QAMRA_E2E_PORT||8787)

test.afterEach(async({request})=>{
  const projects=[]
  for(const id of ['e2e-project-78','e2e-project-79']){
    const r=await request.get('/api/native/projects/'+id);if(!r.ok())continue
    const p=(await r.json()).project
    if(p.archived)projects.push({id,revision:p.revision})
  }
  if(projects.length){
    const r=await request.post('/api/native/projects/bulk',{headers:{Origin:origin,'X-Qamra-Request':'1'},data:{action:'restore',projects}})
    expect(r.ok()).toBeTruthy()
  }
})
test('project cleanup previews, archives, restores and merges without losing tasks',async({page,request},info)=>{
  test.setTimeout(150_000)
  const phone=info.project.name.startsWith('android')
  const headers={Origin:origin,'X-Qamra-Request':'1'}
  const shot=(name:string)=>page.screenshot({path:'e2e/__screenshots__/'+info.project.name+'/phase5-'+name+'.png',animations:'disabled'})
  const audit=async(name:string)=>{
    const severe=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations.filter(v=>v.impact==='serious'||v.impact==='critical')
    console.log(info.project.name,name,'axe',JSON.stringify(severe.map(v=>({id:v.id,target:v.nodes.slice(0,2).map(n=>n.target)}))))
    expect(severe.map(v=>v.id)).toEqual([])
  }
  const post=async(path:string,data:unknown)=>{const r=await request.post('/api/native/'+path,{data,headers});expect(r.ok()).toBeTruthy();return r.json()}
  const get=async(path:string)=>{const r=await request.get('/api/native/'+path);expect(r.ok()).toBeTruthy();return r.json()}
  const name='Phase5 cleanup task '+info.project.name
  const task=await post('tasks',{title:name,projectId:'e2e-project-78',focusPin:true})
  // Today folds its list while it asks for a plan.
  const onToday=async()=>{await page.goto('/');await page.getByRole('button',{name:/^On today’s list/}).click();return page.getByRole('main').getByRole('button',{name:new RegExp('^'+name)})}
  await expect(await onToday()).toBeVisible()
  await page.goto('/settings/projects')
  await page.getByRole('checkbox',{name:'Only likely test projects'}).check()
  const qa=page.getByRole('checkbox',{name:'Select QA-project alpha',exact:true})
  const other=page.getByRole('checkbox',{name:'Select test74',exact:true})
  await qa.check();await other.check()
  await expect(page.getByText('2 selected (max 80)',{exact:true})).toBeVisible()
  await shot('cleanup');await audit('project-cleanup')
  const revisionBefore=(await (await request.get('/api/revision')).json()).revision
  await page.getByRole('button',{name:'Archive selected',exact:true}).click()
  const archive=page.getByRole('dialog',{name:'Archive projects'})
  await expect(archive.getByText('QA-project alpha',{exact:true})).toBeVisible()
  await expect(archive.getByText('test74',{exact:true})).toBeVisible()
  await archive.getByRole('button',{name:'Archive projects',exact:true}).click()
  await expect(archive).toHaveCount(0)
  await expect(qa).toHaveCount(0);await expect(other).toHaveCount(0)
  expect((await get('projects/e2e-project-78')).project.archived).toBeTruthy()
  expect((await get('projects/e2e-project-79')).project.archived).toBeTruthy()
  expect((await (await request.get('/api/revision')).json()).revision).toBeGreaterThan(revisionBefore)
  expect((await get('tasks/'+task.id)).projectId).toBe('e2e-project-78')
  const hidden=await onToday()
  await expect(page.getByRole('button',{name:/^Prepare morning plan/}).first()).toBeVisible()
  await expect(hidden).toHaveCount(0)
  if(phone)await page.getByRole('button',{name:/open Work navigation/}).click()
  const nav=page.getByRole('navigation',{name:'Workspace navigation'})
  await expect(nav.getByRole('link',{name:/^All projects \(\d+\)/})).toBeVisible()
  await nav.getByRole('button',{name:'Find a project'}).click()
  await nav.getByRole('searchbox',{name:'Filter projects'}).fill('QA-project alpha')
  await expect(nav.getByRole('link',{name:/QA-project alpha/})).toHaveCount(0)
  await shot('sidebar')
  if(phone)await page.getByRole('button',{name:'Close navigation'}).click()
  await page.getByRole('button',{name:'New task',exact:true}).click()
  const quick=page.getByRole('dialog',{name:'New task'})
  await quick.getByRole('button',{name:/^Project:/}).click()
  await quick.getByPlaceholder(/Search .*projects/).fill('QA-project alpha')
  await expect(quick.getByText('No projects match.',{exact:true})).toBeVisible()
  await shot('picker')
  await quick.getByRole('button',{name:'Close',exact:true}).click()
  const search=await request.get('/api/search?q=QA-project%20alpha')
  expect((await search.json()).groups.projects).toEqual([])

  await page.goto('/settings/projects')
  await page.getByRole('button',{name:/^Archived \(/}).click()
  await page.getByRole('checkbox',{name:'Only likely test projects'}).check()
  await qa.check();await other.check()
  await page.getByRole('button',{name:'Restore selected',exact:true}).click()
  const restore=page.getByRole('dialog',{name:'Restore projects'})
  await restore.getByRole('button',{name:'Restore projects',exact:true}).click()
  await expect(restore).toHaveCount(0)
  expect((await get('projects/e2e-project-78')).project.archived).toBeFalsy()
  expect((await get('projects/e2e-project-79')).project.archived).toBeFalsy()
  await expect(await onToday()).toBeVisible()

  if(info.project.name==='desktop-light'){
    // A real local D1 commit whose HTTP response is lost must not create a
    // duplicate when the owner submits the same project name again.
    const retryName='Phase5 lost project response'
    await page.goto('/projects')
    await page.getByRole('button',{name:'New project',exact:true}).click()
    const field=page.getByRole('textbox',{name:'Project name',exact:true})
    await field.fill(retryName)
    let lostId=''
    await page.route('**/api/native/projects',async route=>{
      if(route.request().method()!=='POST'){await route.continue();return}
      const committed=await route.fetch();expect(committed.status()).toBe(201)
      lostId=(await committed.json()).id
      await route.abort()
    })
    await page.getByRole('button',{name:'Create',exact:true}).click()
    await expect(page.getByRole('alert').filter({hasText:/Could not reach Qamra/i})).toBeVisible()
    await page.unroute('**/api/native/projects')
    expect(lostId).not.toBe('')
    await page.getByRole('button',{name:'Create',exact:true}).click()
    await expect(field).toHaveCount(0)
    const rows=(await get('projects?includeArchived=1')).data.filter((p:{name:string})=>p.name===retryName)
    expect(rows.map((p:{id:string})=>p.id)).toEqual([lostId])
    // It has no open work yet, so the app opens it instead of leaving it out of the list.
    await expect(page).toHaveURL(new RegExp('/projects/'+lostId+'$'))
  }
  const source=await post('projects',{name:'Phase5 merge source '+info.project.name})
  const target=await post('projects',{name:'Phase5 merge target '+info.project.name})
  const moving=await post('tasks',{title:'Phase5 move '+info.project.name,projectId:source.id})
  await page.goto('/settings/projects')
  await page.getByRole('textbox',{name:'Search projects'}).fill(source.name)
  await page.getByRole('checkbox',{name:'Select '+source.name,exact:true}).check()
  await page.getByRole('button',{name:'Merge into…',exact:true}).click()
  const merge=page.getByRole('dialog',{name:'Merge project'})
  await merge.getByLabel('Target project').selectOption(target.id)
  await expect(merge.getByText(source.name,{exact:true})).toBeVisible()
  await merge.getByRole('button',{name:'Merge project',exact:true}).click()
  await expect(merge).toHaveCount(0)
  expect((await get('projects/'+source.id)).project.archived).toBeTruthy()
  expect((await get('tasks/'+moving.id)).projectId).toBe(target.id)
})
