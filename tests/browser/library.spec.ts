import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, exportFile, loadFile, paste, root, title } from './actions.ts'
import { createFile, now } from '../../src/core/model.ts'

const html = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href
const pad = (n: number) => String(n).padStart(2, '0')
function localStamp(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const rows = (page: Page, name: string) => root(page).locator('.book-row').filter({ hasText: name })
const meta = (page: Page, name: string) => rows(page, name).locator('.book-main .meta')
const sample = 'What the Tide Leaves Behind'

test.beforeEach(async ({ page }) => {
  await page.goto(html)
  await expect(title(page)).toHaveText(sample)
})

test('the shelf labels the original creation time and keeps it through archive, restore and a copied import', async ({ page }) => {
  const name = 'Harbor Notes'
  await paste(page, name, 'The harbor was quiet. A single boat rested against the stone quay.')
  const exported = await exportFile(page)
  const expected = '创建 ' + localStamp(exported.article.createdAt)
  await action(page, '书库').click()
  await expect(meta(page, name)).toContainText(expected)
  await expect(meta(page, name)).not.toContainText('上次阅读')

  // Make another article current so the archive action is offered for this one.
  await rows(page, sample).locator('.book-main').click()
  await action(page, '书库').click()
  await rows(page, name).getByRole('button', { name: '归档文章' }).click()
  await expect(rows(page, name)).toHaveCount(0)
  await action(page, '已归档').click()
  await expect(meta(page, name)).toContainText(expected)
  await rows(page, name).getByRole('button', { name: '恢复到书库' }).click()
  await expect(rows(page, name)).toHaveCount(0)
  await action(page, '阅读中').click()
  await expect(meta(page, name)).toContainText(expected)

  // The same file imported again becomes a copy with its own identity but the same creation instant.
  await action(page, '完成').click()
  await loadFile(page, 'copy.margin.json', JSON.stringify(exported), true)
  await action(page, '书库').click()
  await expect(rows(page, name)).toHaveCount(2)
  for (const item of await meta(page, name).all()) await expect(item).toContainText(expected)
})

test('an older article edited today shows the day it was created, not the day it was last touched', async ({ page }) => {
  const doc = createFile('Old Draft', 'An old draft that was edited much later than it was written.')
  doc.article.createdAt = '2025-01-05T10:00:00.000Z'
  doc.updatedAt = now()
  await loadFile(page, 'old.margin.json', JSON.stringify(doc), true)
  await action(page, '书库').click()
  await expect(meta(page, 'Old Draft')).toContainText('创建 ' + localStamp('2025-01-05T10:00:00.000Z'))
  await expect(meta(page, 'Old Draft')).not.toContainText('创建 ' + localStamp(doc.updatedAt))
})

test('the offline shelf offers no session link and still archives by hand when storage is blocked', async ({ page }) => {
  await action(page, '书库').click()
  await action(page, '添加示例副本').click()
  await action(page, '书库').click()
  await expect(root(page).getByLabel(/一并归档|一并恢复/)).toHaveCount(0)
  await expect(root(page).locator('dialog')).toHaveCount(0)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    const holder = window as unknown as { restore?: () => void }
    Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError') }
    holder.restore = () => { Storage.prototype.setItem = original }
  })
  try {
    await root(page).locator('.book-row:not([aria-current])').getByRole('button', { name: '归档文章' }).click()
    await expect(root(page).locator('.book-row')).toHaveCount(1)
    await action(page, '已归档').click()
    await expect(root(page).locator('.book-row')).toHaveCount(1)
    await action(page, '恢复到书库').click()
    await expect(root(page).locator('.book-row')).toHaveCount(0)
    await expect(root(page).getByRole('alert')).toHaveCount(0)
  } finally { await page.evaluate(() => (window as unknown as { restore: () => void }).restore()) }
})

test('a long title on a narrow screen keeps the creation time visible inside the shelf', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 850 })
  const long = 'A Rather Long Title About The Slow Arrival Of Spring Along The Northern Coast And What It Meant'
  await paste(page, long, 'Spring came slowly to the northern coast. The fields stayed cold for another week.')
  await action(page, '书库').click()
  await expect(meta(page, 'A Rather Long Title')).toContainText('创建 ')
  const box = await meta(page, 'A Rather Long Title').boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(431)
})
