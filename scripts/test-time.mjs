import { chromium, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, exportFile, paste, root } from '../tests/browser/actions.ts'

const browser = await chromium.launch({ channel: process.env.MARGIN_BROWSER || 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'zh-CN' })
  await page.goto(pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href)
  await paste(page, 'Two minutes at the window', 'Two robins shared a low branch. I finished my tea.')
  await expect(action(page, '开始阅读')).toBeVisible()
  const start = performance.now()
  await page.waitForTimeout(120_100)
  const doc = await exportFile(page)
  expect(doc.reading.seconds).toBe(0)
  expect(doc.reading.startedAt).toBeUndefined()
  expect(doc.completion.finishedAt).toBeNull()
  console.log('PASS real idle time', Math.floor((performance.now() - start)/1000), 's, recorded', doc.reading.seconds, 's')
  await action(page, '开始阅读').click()
  await expect(root(page).locator('.time')).toHaveText(/00:0[2-8]/, { timeout: 8500 })
  await action(page, '暂停计时').click()
  console.log('PASS explicit start and pause')
} finally { await browser.close() }
