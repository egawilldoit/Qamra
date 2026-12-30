import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test('real Worker, migrated D1 and Astryx static theme load', async ({page,request},testInfo)=>{
  const response=await request.get('/api/native/tasks?limit=200')
  expect(response.ok()).toBeTruthy()
  const data=await response.json()
  expect(data.data.length).toBeGreaterThan(20)
  if (testInfo.project.name.startsWith('android')) {
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
  }
  await page.addInitScript(()=>{
    const metrics={lcpMs:0,cls:0,longestTaskMs:0}
    Object.assign(globalThis,{__qamraMetrics:metrics})
    for(const type of ['largest-contentful-paint','layout-shift','longtask']){
      if(!PerformanceObserver.supportedEntryTypes.includes(type)) continue
      new PerformanceObserver(list=>{
        for(const entry of list.getEntries()){
          if(type==='largest-contentful-paint') metrics.lcpMs=entry.startTime
          if(type==='layout-shift' && 'hadRecentInput' in entry && !entry.hadRecentInput && 'value' in entry && typeof entry.value==='number') metrics.cls+=entry.value
          if(type==='longtask') metrics.longestTaskMs=Math.max(metrics.longestTaskMs,entry.duration)
        }
      }).observe({type,buffered:true})
    }
  })
  const errors:string[]=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await expect(page.getByText('Prepare morning plan',{exact:true}).first()).toBeVisible()
  await expect(page.locator('[data-astryx-theme="qamra"]').first()).toBeAttached()
  await expect(page.locator('html')).toHaveAttribute('data-theme',testInfo.project.name.endsWith('dark')?'dark':'light')
  await page.screenshot({path:'e2e/__screenshots__/'+testInfo.project.name+'/today.png',fullPage:false})
  expect(errors).toEqual([])
  const metrics=await page.evaluate(()=>Reflect.get(globalThis,'__qamraMetrics'))
  console.log(testInfo.project.name,JSON.stringify(metrics))
  await testInfo.attach('performance-baseline',{body:JSON.stringify(metrics),contentType:'application/json'})
  // Report the foundation baseline. Later phase-specific tests make the axe
  // findings a gate as their screens are migrated; don't pretend legacy UI is clean.
  const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
  const severe=axe.violations.filter(v=>v.impact==='critical'||v.impact==='serious')
  console.log(testInfo.project.name,'axe severe:',JSON.stringify(severe.map(v=>({id:v.id,nodes:v.nodes.length}))))
  await testInfo.attach('axe-baseline',{body:JSON.stringify(severe.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length}))),contentType:'application/json'})
})
