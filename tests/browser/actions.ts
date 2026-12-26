import { expect, type Page } from '@playwright/test'

export const action = (page: Page, name: string) => page.locator('.mg-root').getByRole('button', { name, exact: true })
export const title = (page: Page) => page.locator('.mg-root .headline h1')
export const root = (page: Page) => page.locator('.mg-root')

export async function paste(page: Page, heading: string, body: string, goal = '') {
  await action(page, '导入文章').click()
  await page.getByLabel('文章标题', { exact: true }).fill(heading)
  await page.getByLabel('英文正文', { exact: true }).fill(body)
  if (goal) await page.getByLabel('阅读目标', { exact: true }).fill(goal)
  await action(page, '导入并打开').click()
  await expect(title(page)).toHaveText(heading)
  await page.evaluate(() => document.fonts.ready)
}

export async function loadFile(page: Page, name: string, text: string, backup = false) {
  await action(page, '导入文章').click()
  await root(page).locator('input[type=file]').setInputFiles({ name, mimeType: backup ? 'application/json' : 'text/plain', buffer: Buffer.from(text) })
  if (!backup) {
    await expect(root(page).getByLabel('文章标题', { exact: true })).toHaveValue(name.replace(/\.txt$/i, ''))
    await action(page, '导入并打开').click()
  } else await action(page, '恢复并阅读').click()
  await expect(root(page).locator('dialog')).toHaveCount(0)
}

export async function exportFile(page: Page) {
  await action(page, '更多操作').click()
  const button = root(page).getByRole('menuitem', { name: '导出 JSON' })
  await expect(button).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), button.click({ timeout: 5000 })])
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Compute viewport coordinates only. Native browser mouse events create the actual selection. */
export async function screenPoints(page: Page, start: number, end: number) {
  return page.locator('.mg-root [data-article]').evaluate((article, [start, end]) => {
    function point(pos: number, tail: boolean) {
      const line = [...article.querySelectorAll<HTMLElement>('[data-line]')].find(line => {
        const left = Number(line.dataset.start)
        return pos >= left && pos < left + line.textContent!.length
      })!
      let offset = pos - Number(line.dataset.start)
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      let text
      while ((text = walk.nextNode())) {
        const n = text.textContent!.length
        if (offset < n) {
          const range = new Range()
          range.setStart(text, offset); range.setEnd(text, offset + 1)
          const rect = range.getBoundingClientRect()
          return { x: rect.x + rect.width * (tail ? 0.88 : 0.12), y: rect.y + rect.height / 2 }
        }
        offset -= n
      }
      throw Error('no text')
    }
    return [point(start, false), point(end - 1, true)]
  }, [start, end])
}

export async function doubleWord(page: Page, index: number, append = false) {
  const [p] = await screenPoints(page, index, index + 1)
  if (append) await page.keyboard.down('Control')
  try { await page.mouse.dblclick(p.x, p.y) }
  finally { if (append) await page.keyboard.up('Control') }
  await expect(root(page).getByRole('toolbar', { name: '划词标注' })).toBeVisible()
}

export async function drag(page: Page, start: number, end: number, backwards = false) {
  const points = await screenPoints(page, start, end)
  if (backwards) points.reverse()
  const [a, b] = points
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 11 })
  await page.mouse.up()
  await expect(root(page).getByRole('toolbar', { name: '划词标注' })).toBeVisible()
}

export async function appendDrag(page: Page, start: number, end: number, backwards = false) {
  await page.keyboard.down('Control')
  try { await drag(page, start, end, backwards) }
  finally { await page.keyboard.up('Control') }
}

export async function linkSoThat(page: Page, body: string) {
  await doubleWord(page, body.indexOf('so tarnished') + 1)
  await doubleWord(page, body.indexOf('that the painted') + 2, true)
  await expect(root(page).locator('.pick-list button')).toHaveText(['so', 'that'])
  await page.keyboard.press('4')
  await expect(root(page).locator('.entry.phrase .excerpt')).toHaveText('so … that')
}

export async function nested(page: Page, source: string, word: string, sentence: string) {
  const start = source.indexOf(sentence)
  const at = source.indexOf(word, start)
  await drag(page, at, at + word.length)
  await page.keyboard.press('1')
  await expect(root(page).locator('mark.word')).toHaveText(word)
  await drag(page, start, start + sentence.length)
  await page.keyboard.press('2')
  await expect(root(page).locator('.entry.sentence .excerpt')).toHaveText(sentence)
  await expect(root(page).locator('mark.word.line-sentence')).toHaveText(word)
  await expect(root(page).locator('.sync')).toContainText('已保存')
}
