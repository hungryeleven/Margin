import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Backup } from '../../src/core/backup.ts'
import { createFile, parseFile, type ReadingFile } from '../../src/core/model.ts'
import { action, doubleWord, exportFile, paste, root, title } from './actions.ts'

const html = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href

async function downloadJSON(button: Locator) {
  const [download] = await Promise.all([button.page().waitForEvent('download'), button.click()])
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Abort a real transaction after put succeeds but before commit. Keep one read
// outstanding while the test interacts with the dialog, without a timed delay.
async function holdWrite(page: Page, heading: string, marked = false) {
  return page.evaluateHandle(({ heading, marked }) => {
    const put = IDBObjectStore.prototype.put
    let pending = false, abort = false
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key)
      if (this.transaction.db.name !== 'margin-reader' || this.name !== 'articles' ||
        value.file.article.title !== heading || (marked && !value.file.annotations.length)) return request
      IDBObjectStore.prototype.put = put
      request.addEventListener('success', () => {
        pending = true
        const hold = () => {
          if (abort) this.transaction.abort()
          else this.getKey(request.result).onsuccess = hold
        }
        hold()
      })
      return request
    }
    return { pending: () => pending, abort: () => { abort = true } }
  }, { heading, marked })
}

test.beforeEach(async ({ page }) => {
  await page.goto(html)
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
})

test('aborted annotation write keeps later edits for emergency export and retry on the same book', async ({ page }) => {
  const heading = 'The Last Ferry'
  const text = 'The ferry crossed the inlet. A kestrel hovered overhead.'
  await paste(page, heading, text)
  const original: ReadingFile = await exportFile(page)
  const write = await holdWrite(page, heading, true)
  await doubleWord(page, text.indexOf('inlet') + 1)
  await page.keyboard.press('1')
  await write.evaluate(w => w.abort())
  const alert = root(page).getByRole('alert')
  await expect(alert).toContainText('本地保存中断')
  await expect(root(page).locator('.sync')).toHaveText('保存失败')
  await expect(root(page).locator('mark.word')).toHaveText('inlet')

  await doubleWord(page, text.indexOf('kestrel') + 1)
  await page.keyboard.press('1')
  await expect(root(page).locator('mark.word')).toHaveText(['inlet', 'kestrel'])
  const rescue = parseFile(await downloadJSON(alert.getByRole('button', { name: '导出 JSON' })))
  expect(rescue.article).toEqual(original.article)
  expect(rescue.annotations.map(m => m.anchor.quote)).toEqual(['inlet', 'kestrel'])
  const stored = await page.evaluate(id => new Promise<ReadingFile>((resolve, reject) => {
    const open = indexedDB.open('margin-reader')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const get = open.result.transaction('articles').objectStore('articles').get(id)
      get.onsuccess = () => resolve(get.result.file)
      get.onerror = () => reject(get.error)
      open.result.close()
    }
  }), original.article.id)
  expect(stored.annotations).toEqual([])
  await alert.getByRole('button', { name: '重试' }).click()
  await expect(root(page).locator('.sync')).toContainText('已保存')
  await expect(alert).toHaveCount(0)
  await page.reload()
  await expect(title(page)).toHaveText(heading)
  await expect(action(page, '恢复为副本')).toHaveCount(0)
  const reopened = await exportFile(page)
  expect(reopened.article).toEqual(original.article)
  expect(reopened.annotations).toEqual(rescue.annotations)
})

test('slow shelf restore resists dismissal and reports only committed copies on interruption', async ({ page }) => {
  const original: ReadingFile = await exportFile(page)
  const copy = structuredClone(original)
  copy.article.title = 'An Earlier Tide'
  const blocked = createFile('The Second Crossing', 'A cloud covered the sun.')
  const backup: Backup = {
    format: 'margin-library', version: 1, createdAt: new Date().toISOString(),
    entries: [
      { archived: true, file: copy },
      { archived: false, file: blocked },
      { archived: false, file: createFile('The Last Crossing', 'We arrived late.') },
    ],
  }
  await action(page, '导入文章').click()
  const dialog = root(page).getByRole('dialog', { name: '导入文章' })
  await dialog.getByLabel('导入文件').setInputFiles({
    name: 'interrupted.library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  const write = await holdWrite(page, blocked.article.title)
  await action(page, '恢复到书库').click()
  await expect.poll(() => write.evaluate(w => w.pending())).toBe(true)
  await expect(action(page, '处理中…')).toBeDisabled()
  await expect(action(page, '取消')).toBeDisabled()
  await expect(action(page, '返回粘贴正文')).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.mouse.click(10, 10)
  await expect(dialog).toBeVisible()
  await write.evaluate(w => w.abort())
  const alert = dialog.getByRole('alert')
  await expect(alert).toContainText('已确认恢复 1 / 3 篇，在「The Second Crossing」处中断')
  await expect(alert).toContainText('重复导入会新建副本')
  await action(page, '取消').click()

  await page.reload()
  await expect(title(page)).toHaveText(original.article.title)
  await action(page, '书库').click()
  const after: Backup = await downloadJSON(action(page, '备份整库'))
  expect(after.entries).toHaveLength(2)
  const source = after.entries.find(e => e.file.article.id === original.article.id)
  const restored = after.entries.find(e => e.file.article.id !== original.article.id)
  expect(source).toEqual({ archived: false, file: original })
  expect(restored).toMatchObject({ archived: true, file: {
    article: { title: copy.article.title, text: copy.article.text }, annotations: copy.annotations,
  } })
})
