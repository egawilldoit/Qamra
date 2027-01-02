import { expect, test, type Page } from '@playwright/test'
import { severeViolations } from './axe'

const isPhone = (name: string) => name.startsWith('android')
const tree = (page: Page) => page.getByRole('main').getByRole('tree', { name: 'Working now' }).filter({ visible: true })
const row = (page: Page, name: RegExp) => tree(page).getByRole('treeitem', { name })

test('running work stays visible beside what needs the owner, in families', async ({ page }, testInfo) => {
  const phone = isPhone(testInfo.project.name)
  const shot = (name: string, fullPage = false) =>
    page.screenshot({ path: `e2e/__screenshots__/${testInfo.project.name}/phase9-${name}.png`, animations: 'disabled', fullPage })
  const audit = async () => expect(await severeViolations(page)).toEqual([])
  const main = page.getByRole('main')
  await page.goto('/agents')
  await expect(tree(page)).toBeVisible()

  // Both lists are there. The long one is cut, with its total and a way to the rest.
  const needs = main.getByRole('list', { name: 'Needs me' }).filter({ visible: true })
  await expect(needs.getByRole('listitem')).toHaveCount(5)
  await expect(needs.getByText('Pick the new logo')).toBeVisible()
  if (phone) {
    await shot('agents-top')
    await main.getByRole('button', { name: /^\d+ running$/ }).click()
    await expect(row(page, /^Make the shop faster/)).toBeInViewport()
    await expect(row(page, /^Make the shop faster/)).toBeFocused()
    // Its heading is not hidden behind the top bar.
    const bar = await page.getByRole('banner').boundingBox()
    const title = await main.getByRole('heading', { name: 'Working now' }).filter({ visible: true }).boundingBox()
    expect(bar && title && title.y >= bar.y + bar.height).toBeTruthy()
  } else {
    await expect(main.getByRole('heading', { name: 'Working now' }).filter({ visible: true })).toBeInViewport()
    await expect(row(page, /^Make the shop faster/)).toBeInViewport()
    await expect(main.getByRole('link', { name: /^See all 7/ })).toBeVisible()
  }
  await shot('agents')
  if (!phone) await shot('agents-full', true)
  await audit()

  // The family, with its real states. The helper that asks comes first.
  const shop = row(page, /^Make the shop faster/)
  await expect(shop).toHaveAttribute('aria-level', '1')
  await expect(shop.getByText('Waiting on work · 5 helpers: 1 needs you, 3 running, 1 waiting · Claude · Gym demo')).toBeVisible()
  const first = shop.getByRole('treeitem').first()
  await expect(first).toContainText('Choose the picture size')
  await expect(first).toContainText('Input requested')
  await expect(row(page, /^Small phones/)).toHaveAttribute('aria-level', '3')
  // What only waits for the owner is not shown as working.
  await expect(row(page, /^Pick the new logo/)).toHaveCount(0)
  // An ended job, a helper without its job, and old news each say what they are.
  await expect(row(page, /^Write the help texts/).getByText(/^Completed · 1 helper running/)).toBeVisible()
  await expect(row(page, /^Compare two fonts/)).toContainText('helper, main job not listed · OpenCode')
  await expect(row(page, /^Morning summary/)).toContainText('Running · e2e bot')
  await expect(row(page, /^Yesterday’s export/)).toContainText('Last known: running')

  // Many helpers fold, and the button works from the keyboard without losing the place.
  await expect(row(page, /^Page 5/)).toBeVisible()
  await expect(row(page, /^Page 6/)).toHaveCount(0)
  const more = row(page, /^Show 4 more helpers/)
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(row(page, /^Page 9/)).toBeVisible()
  await expect(row(page, /^Show fewer helpers/)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(row(page, /^Page 9/)).toHaveCount(0)
  // Left folds a family and Right opens it again.
  await shop.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(shop).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('ArrowRight')
  await expect(shop).toHaveAttribute('aria-expanded', 'true')

  // One number everywhere.
  const overview = await (await page.request.get('/api/overview')).json()
  const running = await main.getByText(/^\d+ running$/).filter({ visible: true }).last().textContent()
  expect(running).toBe(`${overview.running.count.value} running`)
  if (phone) await page.getByRole('button', { name: /open Agents navigation/i }).click()
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' }).filter({ visible: true })
  await expect(nav.getByRole('link', { name: `Working ${overview.running.count.value}` })).toBeVisible()
  await expect(nav.getByRole('link', { name: `Needs me ${overview.attention.count.value}` })).toBeVisible()
  await expect(nav.getByRole('link', { name: `Agents ${overview.attention.count.value}` })).toBeVisible()
  const side = nav.getByRole('tree', { name: 'Working now' })
  await expect(side.getByRole('treeitem', { name: /^Make the shop faster/ }).getByRole('treeitem', { name: /^Product page/ })).toBeVisible()
  await side.scrollIntoViewIfNeeded()
  await shot('sidebar')
  await audit()
  await side.getByRole('treeitem', { name: /^Product page/ }).getByText('Product page').click()
  await expect(page).toHaveURL(/\/items\/e2e-shop-product$/)
  if (phone) await expect(page.getByRole('dialog', { name: 'Workspace navigation' })).toHaveCount(0)
  else await expect(side.getByRole('treeitem', { name: /^Product page/ })).toHaveAttribute('aria-selected', 'true')

  // Enter opens a row where a click does.
  await page.goto('/agents')
  await row(page, /^Morning summary/).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/items\/e2e-job$/)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide).toBe(0)
})

test('with nothing running one calm line says so, and a failed read is not called idle', async ({ page }, testInfo) => {
  const main = page.getByRole('main')
  const seen = (text: string) => main.getByText(text).filter({ visible: true })
  let broken = false
  await page.route(/\/api\/items\?.*view=running/, async (route) =>
    broken ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
      : route.fulfill({ json: { revision: 1, data: [], coverage: [], nextCursor: null, family: { parentOf: {}, starters: [] } } }))
  const overview = await (await page.request.get('/api/overview')).json()
  overview.running = { count: { value: 0, exact: true, units: {} }, items: [] }
  await page.route('**/api/overview', (route) => route.fulfill({ json: overview }))
  await page.goto('/agents')
  await expect(seen('No agent is working now.')).toBeVisible()
  await expect(tree(page)).toHaveCount(0)
  await seen('No agent is working now.').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `e2e/__screenshots__/${testInfo.project.name}/phase9-idle.png`, animations: 'disabled' })
  broken = true
  await page.reload()
  await expect(seen('Running work could not be loaded.')).toBeVisible()
  await expect(seen('No agent is working now.')).toHaveCount(0)
})
