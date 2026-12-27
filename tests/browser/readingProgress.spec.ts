import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, doubleWord, exportFile, paste, root, screenPoints, title } from './actions.ts'

const html = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href
const view = (page: Page) => root(page)
const percent = (page: Page) => view(page).locator('footer.status .percent')
const status = (page: Page) => view(page).locator('footer.status')
const area = (page: Page) => view(page).locator('.reading-area')
const longBody = Array.from({ length: 90 }, (_, i) =>
  `Paragraph ${i + 1}. The path ran beside the canal for a while, then turned uphill toward a small stone bridge where the wind was colder. ` +
  'We stopped there to look back at the town, and the roofs below us were still wet from the night of rain.').join('\n\n')

async function scrollTo(page: Page, ratio: number) {
  await area(page).evaluate((el, r) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * r }, ratio)
  await expect(view(page).locator('.sync')).toContainText('已保存到本地')
}
const ratio = (page: Page) => area(page).evaluate(el => el.scrollTop / (el.scrollHeight - el.clientHeight))

test.beforeEach(async ({ page }) => {
  await page.goto(html)
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
})

test('a one-screen article finishes without a contradictory zero percent', async ({ page }) => {
  const name = 'One Screen'
  await paste(page, name, 'The rain stopped before we reached the gate.')
  await expect(percent(page)).toHaveText('全文一屏')
  await expect(status(page)).not.toContainText('0%')

  await action(page, '完成阅读').click()
  const dialog = view(page).locator('dialog')
  await expect(dialog).toContainText('全文一屏')
  await expect(dialog).not.toContainText('已浏览 0%')
  await action(page, '直接完成').click()
  await expect(view(page).locator('dialog')).toHaveCount(0)
  await expect(status(page)).toContainText('已完成 · 总结')
  await expect(percent(page)).toHaveText('全文一屏')
  await expect(status(page)).not.toContainText('0%')

  // Finishing by hand is not a scroll to the bottom: the stored scroll ratio stays what it was.
  const exported = await exportFile(page)
  expect(exported.completion.finishedAt).toBeTruthy()
  expect(exported.reading.progress).toBe(0)

  await page.reload()
  await expect(title(page)).toHaveText(name)
  await expect(percent(page)).toHaveText('全文一屏')
  await expect(status(page)).toContainText('已完成 · 总结')
  await expect(status(page)).not.toContainText('0%')
  await action(page, '已完成 · 总结').click()
  await expect(view(page).locator('dialog')).toContainText('全文一屏')
  await expect(view(page).locator('dialog')).not.toContainText('已浏览 0%')
  await action(page, '返回文章').click()
  await action(page, '书库').click()
  const row = view(page).locator('.book-row').filter({ hasText: name })
  await expect(row.locator('.book-main .meta')).toContainText('已完成')
  await expect(row.locator('.book-main .meta')).not.toContainText('0%')
})

test('reaching the bottom of a long article is still not a manual finish', async ({ page }) => {
  const name = 'Long Walk'
  await paste(page, name, longBody)
  await scrollTo(page, 1)
  await expect(percent(page)).toHaveText('100%')
  await page.waitForTimeout(1300)
  const exported = await exportFile(page)
  expect(exported.completion.finishedAt).toBeNull()
  expect(exported.reading.progress).toBeGreaterThan(0.99)
  await expect(status(page)).not.toContainText('已完成')
  await page.reload()
  await expect(title(page)).toHaveText(name)
  await expect(status(page)).not.toContainText('已完成')
  await action(page, '书库').click()
  const row = view(page).locator('.book-row').filter({ hasText: name })
  await expect(row.locator('.book-main .meta')).toContainText('阅读中 · 估算 100%')
  await expect(row.locator('.book-main .meta')).not.toContainText('已完成')
})

test('a long article finished at about thirty percent reopens in place with bookmark, furthest point and time', async ({ page }) => {
  const name = 'Keep My Place'
  await paste(page, name, longBody)
  await action(page, '开始阅读').click()
  await action(page, '读到这里 · 第 25 段').click()
  await expect(action(page, '取消第 25 段书签')).toBeAttached()
  await page.waitForTimeout(2200)
  const first = await exportFile(page)
  expect(first.reading.progress).toBeGreaterThan(0.2)
  expect(first.reading.progress).toBeLessThan(0.4)
  expect(first.reading.bookmark).toBeGreaterThan(0)
  expect(first.reading.seconds).toBeGreaterThanOrEqual(1)

  // Finish from the menu, not from the end-of-article button, so the reading place is untouched.
  await action(page, '更多操作').click()
  await page.getByRole('menuitem', { name: '完成阅读' }).click()
  await action(page, '直接完成').click()
  await expect(view(page).locator('dialog')).toHaveCount(0)
  const done = await exportFile(page)
  expect(done.completion.finishedAt).toBeTruthy()
  expect(done.reading.progress).toBeCloseTo(first.reading.progress, 3)
  expect(done.reading.position).toBe(first.reading.position)
  expect(done.reading.furthest).toBe(first.reading.furthest)
  expect(done.reading.bookmark).toBe(first.reading.bookmark)
  expect(done.reading.seconds).toBeGreaterThanOrEqual(first.reading.seconds)
  await expect(percent(page)).not.toHaveText('全文一屏')

  // Width and font changes re-anchor the same place; they never invent a new reading progress.
  await page.setViewportSize({ width: 900, height: 920 })
  await expect(view(page).locator('.sync')).toContainText('已保存到本地')
  await page.setViewportSize({ width: 1360, height: 920 })
  await expect(view(page).locator('.sync')).toContainText('已保存到本地')
  const resized = await exportFile(page)
  expect(Math.abs(resized.reading.progress - first.reading.progress)).toBeLessThan(0.06)

  await page.reload()
  await expect(title(page)).toHaveText(name)
  await expect(status(page)).toContainText('已完成 · 总结')
  await expect(status(page).getByRole('button', { name: '返回书签' })).toBeAttached()
  expect(await ratio(page)).toBeGreaterThan(0.18)
  expect(await ratio(page)).toBeLessThan(0.42)

  // Reading again keeps the finished round as a record.
  await action(page, '已完成 · 总结').click()
  await action(page, '重新阅读').click()
  await expect(view(page).locator('dialog')).toHaveCount(0)
  const again = await exportFile(page)
  expect(again.completion.finishedAt).toBeNull()
  expect(again.completion.previous).toHaveLength(1)
  expect(again.completion.previous![0].finishedAt).toBe(done.completion.finishedAt)
  expect(again.completion.previous![0].seconds).toBeGreaterThanOrEqual(first.reading.seconds)
  await expect(status(page)).not.toContainText('已完成')
})

test('help and settings explain the compact menu and the old compact keys the same way', async ({ page }) => {
  await action(page, '查看快捷键').click()
  const help = view(page).locator('dialog')
  await expect(help).toContainText('「直觉标注」')
  await expect(help).toContainText('3 存疑')
  await action(page, '关闭').click()

  await action(page, '更多操作').click()
  await page.getByRole('menuitem', { name: '阅读设置' }).click()
  const settings = view(page).locator('dialog')
  await settings.getByLabel('划词菜单', { exact: true }).selectOption('simple')
  await settings.getByLabel('快捷键方案', { exact: true }).selectOption('simple')
  await expect(settings).toContainText('「精简」只收起划词菜单里的部分动作')
  await expect(settings).toContainText('「更多标注」可展开全部')
  await expect(settings).toContainText('「旧精简」只有 1 不懂、2 重点两个数字键，按 3 不会新增标注')
  await settings.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(view(page).locator('dialog')).toHaveCount(0)

  await action(page, '查看快捷键').click()
  await expect(help).toContainText('「精简」只收起划词菜单里的部分动作')
  await expect(help).toContainText('按 3 不会新增标注')
  await expect(help.locator('kbd')).toHaveText(['1', '2', 'E', 'Ctrl + 拖选 / 双击', 'Alt + 拖选', 'A', 'F', 'B', 'Ctrl Z / Ctrl Y', 'Ctrl Enter', 'Esc', '?'])
  await action(page, '关闭').click()

  // Old compact keys: 3 adds nothing; 1 still marks through the compact menu.
  const text = (await exportFile(page)).article.text
  const marks = view(page).locator('[data-article] mark')
  const before = await marks.count()
  await doubleWord(page, text.indexOf('lighthouse'))
  await expect(view(page).getByRole('button', { name: '更多标注', exact: true }).first()).toBeAttached()
  await page.keyboard.press('3')
  await page.waitForTimeout(300)
  expect(await marks.count()).toBe(before)
  await page.keyboard.press('1')
  await expect(marks).toHaveCount(before + 1)
  await page.keyboard.press('Escape')

  await setControls(page, { menu: 'simple', keys: 'intuitive' })
  await doubleWord(page, text.indexOf('bucket'))
  await page.keyboard.press('3')
  await expect(marks).toHaveCount(before + 2)
  await page.keyboard.press('Escape')

  await setControls(page, { menu: 'simple', keys: 'classic' })
  await doubleWord(page, text.indexOf('string'))
  await page.keyboard.press('3')
  await expect(marks).toHaveCount(before + 3)
  await page.keyboard.press('Escape')

  // A hidden menu still accepts native selections and shortcut marks.
  await setControls(page, { menu: 'hidden', keys: 'intuitive' })
  await action(page, '查看快捷键').click()
  await expect(help).toContainText('「隐藏」不弹出划词菜单')
  await action(page, '关闭').click()
  const [p] = await screenPoints(page, text.indexOf('seaweed') + 1, text.indexOf('seaweed') + 2)
  await page.mouse.dblclick(p.x, p.y)
  await expect(view(page).getByRole('toolbar', { name: '划词标注' })).toHaveCount(0)
  await page.keyboard.press('1')
  await expect(marks).toHaveCount(before + 4)
})

async function setControls(page: Page, controls: { menu: 'full' | 'simple' | 'hidden'; keys: 'classic' | 'simple' | 'intuitive' }) {
  await action(page, '更多操作').click()
  await page.getByRole('menuitem', { name: '阅读设置' }).click()
  const dialog = view(page).locator('dialog')
  await dialog.getByLabel('划词菜单', { exact: true }).selectOption(controls.menu)
  await dialog.getByLabel('快捷键方案', { exact: true }).selectOption(controls.keys)
  await dialog.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(view(page).locator('dialog')).toHaveCount(0)
}
