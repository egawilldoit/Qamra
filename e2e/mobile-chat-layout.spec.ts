import { expect, test, type Locator, type Page } from '@playwright/test'
import type { ChatEvent, ChatMessage, ItemDetailDto } from '../src/shared/api'
import type { TimerOverviewDto, TimerSessionDto } from '../src/ui/components/timer'

// The normal E2E worker and cached synthetic item are real. Only the remote
// Hermes response is simulated; this suite never sends to a live agent.
const longReport = Array.from({ length: 24 }, (_, i) =>
  `- **Update ${i + 1}**: A synthetic release note with enough text to wrap on a small phone.`,
).join('\n\n') + '\n\nEnd of synthetic report.'

async function mockBot(page: Page, short = false) {
  await page.route('**/api/items/e2e-bot', async route => {
    const response = await route.fetch()
    const detail: ItemDetailDto = await response.json()
    await route.fulfill({ response, json: { ...detail, actions: [
      { id: 'ask', label: 'Ask', input: { label: 'Message', maxLength: 8000 } },
    ] } })
  })
  const at = Date.now() - 60_000
  const message: ChatMessage = {
    id: 'synthetic-report', mine: false, text: short ? 'End of synthetic report.' : longReport,
    at, cut: false, steps: [], job: 'Synthetic nightly report',
  }
  await page.route('**/api/items/e2e-bot/chat/live?*', async route => {
    const conversation = new URL(route.request().url()).searchParams.get('conversation') || 'main-demo'
    const event: ChatEvent = {
      type: 'page', conversation, open: true,
      conversations: [{ id: conversation, title: 'Synthetic chat', at, main: conversation === 'main-demo',
        open: true, pinned: false, archived: false, asked: 0, spoke: at }],
      messages: [message], more: false, moreReports: false, turn: null, queue: { held: false, items: [] },
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify(event)}\n\n` })
  })
  await page.route('**/api/items/e2e-bot/chat/seen', route => route.fulfill({ status: 204 }))
}

async function expectComposerAbove(composer: Locator, bottomBar: Locator) {
  // Use the actual form geometry rather than checking only CSS classes.
  await expect.poll(async () => {
    const form = await composer.boundingBox(), bar = await bottomBar.boundingBox()
    return form && bar ? Math.round(bar.y - form.y - form.height) : -999
  }).toBeGreaterThanOrEqual(8)
  await expect.poll(async () => {
    const form = await composer.boundingBox(), bar = await bottomBar.boundingBox()
    return form && bar ? Math.round(bar.y - form.y - form.height) : 999
  }).toBeLessThanOrEqual(18)
}

test('phone bot conversation keeps Send reachable and dock anchored while reading and at the end', async ({ page }, info) => {
  const phone = info.project.name.startsWith('android')
  await mockBot(page)
  await page.goto('/items/e2e-bot')
  const composer = page.locator('.chat-dock form')
  const field = composer.getByRole('textbox')
  const send = composer.getByRole('button', { name: 'Send', exact: true })
  const nav = page.getByRole('navigation', { name: 'Primary', exact: true })
  await expect(page.getByText('End of synthetic report.')).toBeVisible()
  await expect(field).toBeVisible()
  if (!phone) {
    await expect(page.getByRole('banner').getByRole('button', { name: 'New thread' })).toBeVisible()
    await expect(page.locator('.qamra-phone-fab')).toBeHidden()
    return
  }
  await expect(page.locator('main')).toHaveClass(/qamra-phone-conversation/)
  await expect(page.locator('.qamra-phone-fab')).toHaveCount(0)
  const screenshot = (name: string) => page.screenshot({ path: info.outputPath(`mobile-chat-${name}.png`), animations: 'disabled' })

  // A long report naturally scrolls to its latest message on open.
  await expectComposerAbove(composer, nav)
  await expect(page.getByText('End of synthetic report.')).toBeInViewport()
  await screenshot('latest')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.getByRole('button', { name: 'Go to the latest message' })).toBeVisible()
  await expectComposerAbove(composer, nav)
  await field.fill('A synthetic draft, never sent.')
  await expect(send).toBeEnabled()
  await send.click({ trial: true })
  await composer.getByRole('button', { name: 'Add images or files' }).click({ trial: true })
  await screenshot('reading-older-message')
  await page.getByRole('button', { name: 'Go to the latest message' }).click()
  await expect(page.getByText('End of synthetic report.')).toBeInViewport()
  await expectComposerAbove(composer, nav)
  await expect(field).toHaveValue('A synthetic draft, never sent.')
  await field.fill('')

  // Recreate a smaller standalone-PWA-sized viewport and nonzero safe inset.
  // Chromium emulates the layout, not Android's installed app or OS keyboard.
  await page.setViewportSize({ width: 360, height: 740 })
  await page.evaluate(() => document.documentElement.style.setProperty('--phone-bottom-safe-area', '20px'))
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expectComposerAbove(composer, nav)
  await expect(page.getByText('End of synthetic report.')).toBeInViewport()
  await screenshot('small-safe-area')

  // All workspace views retain quick-create when leaving the chat.
  await nav.getByRole('link', { name: 'Agents' }).click()
  await expect(page.locator('.qamra-phone-fab')).toBeVisible()
  await expect(page.locator('.qamra-phone-fab')).toHaveAttribute('aria-label', 'New thread')
  await nav.getByRole('link', { name: 'Work' }).click()
  await expect(page.locator('.qamra-phone-fab')).toHaveAttribute('aria-label', 'New task')
  await nav.getByRole('link', { name: 'Money' }).click()
  await expect(page.locator('.qamra-phone-fab')).toHaveAttribute('aria-label', 'Add expense')
})

test('short phone conversation and narrow detail respect running timer and safe-area space', async ({ page, request }, info) => {
  test.skip(!info.project.name.startsWith('android'), 'Phone-only case')
  await mockBot(page, true)
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  expect(manifest.display).toBe('standalone')
  // Only simulate the running timer read, leaving other suites' seeded tasks
  // and time logs untouched. The native timer itself is covered by phase4.
  const running: TimerSessionDto = { id: 'synthetic-timer', taskId: 'e2e-task-0',
    taskTitle: 'Prepare morning plan', taskStatus: 'in_progress', projectId: 'e2e-project-0',
    projectName: 'Qamra demo', startedAt: Date.now() - 60_000, endedAt: null,
    durationSeconds: null, outcome: null, handoffNote: null, localDate: null, revision: 1 }
  await page.route('**/api/native/timer', async route => {
    const response = await route.fetch()
    const overview: TimerOverviewDto = await response.json()
    await route.fulfill({ response, json: { ...overview, running } })
  })
  // The detail replaces the list and the main composer should remain in reach.
  await page.goto('/agents?item=e2e-bot')
  const composer = page.locator('.chat-dock form')
  const timer = page.getByRole('region', { name: 'Running timer', exact: true })
  await expect(page.getByText('End of synthetic report.')).toBeVisible()
  await expect(composer).toBeVisible()
  await expect(timer).toBeVisible()
  await expect(page.locator('.qamra-phone-fab')).toHaveCount(0)
  await expectComposerAbove(composer, timer)
  await page.screenshot({ path: info.outputPath('mobile-chat-narrow-detail-timer.png'), animations: 'disabled' })
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.qamra-phone-fab')).toBeVisible()
  // Secondary chats use the same bottom action area.
  await page.goto('/items/e2e-bot?chat=e2e-bot~synthetic-side')
  await expect(page.getByRole('button', { name: 'Back to the main chat' })).toBeVisible()
  await expect(composer).toBeVisible()
  await expect(page.locator('.qamra-phone-fab')).toHaveCount(0)
  await expectComposerAbove(composer, timer)
  await page.screenshot({ path: info.outputPath('mobile-chat-side-timer.png'), animations: 'disabled' })
})
