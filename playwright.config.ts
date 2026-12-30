import { defineConfig } from '@playwright/test'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
export default defineConfig({
  testDir:'e2e',
  outputDir:'test-results',
  fullyParallel:false,
  workers:1,
  retries:0,
  reporter:'list',
  timeout:60_000,
  expect:{timeout:15_000},
  use:{baseURL:'http://127.0.0.1:8787',browserName:'chromium',trace:'retain-on-failure',
    launchOptions:executablePath?{executablePath}:undefined},
  projects:['light','dark'].flatMap(colorScheme=>[
    {name:'desktop-'+colorScheme,use:{viewport:{width:1440,height:900},colorScheme:colorScheme as 'light'|'dark'}},
    {name:'android-'+colorScheme,use:{viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1,colorScheme:colorScheme as 'light'|'dark'}},
  ]),
  webServer:{command:'node scripts/start-e2e.mjs',url:'http://127.0.0.1:8787/api/native/today',reuseExistingServer:false,timeout:180_000,stdout:'pipe',stderr:'pipe'},
})
