import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, doubleWord, exportFile, paste, root, screenPoints, title } from './actions.ts'

const html = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href
const text = 'They paid little attention to the notice. Then they paid attention to the tide.'
const at = text.indexOf('attention')
const setup = async (page: Page) => {
  await page.goto(html)
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
  await paste(page, 'A small notice', text + ('\n\n' + text).repeat(25))
}
test('pressing the same label at the same occurrence cancels it instead of duplicating', async ({ page }) => {
  await setup(page)
  for (let i = 0; i < 2; i++) {
    await doubleWord(page, at + 1)
    await page.keyboard.press('1')
  }
  const file = await exportFile(page)
  expect(file.annotations.map((m: { type: string }) => m.type)).toEqual([])
})

test('upgrading a v3 browser shelf is lazy, backs up the exact original and preserves conflicting notes', async ({ page }) => {
  await setup(page)
  await doubleWord(page, at+2)
  await page.keyboard.press('1')
  await expect(root(page).locator('.sync')).toContainText('已保存到本地')
  const old = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(ok => {const request = indexedDB.open('margin-reader');request.onsuccess = () => ok(request.result)})
    const tx = db.transaction('articles','readwrite')
    const store = tx.objectStore('articles')
    const id = localStorage.getItem('margin.v1.active.local')!
    const request = store.get(id)
    request.onsuccess = () => {
      const rec = request.result
      rec.file.version = 3
      const m = rec.file.annotations[0]
      delete m.guess
      rec.file.annotations.push({...m, id:crypto.randomUUID(), note:'另一种理解'})
      store.put(rec, id)
    }
    await new Promise<void>(ok => {tx.oncomplete=()=>ok()})
    db.close()
    localStorage.removeItem('margin.v1.keys')
    return request.result.file
  })
  const current = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(ok => {const req=indexedDB.open('margin-reader');req.onsuccess=()=>ok(req.result)})
    const req = db.transaction('articles').objectStore('articles').get(localStorage.getItem('margin.v1.active.local')!)
    await new Promise<void>(ok => {req.onsuccess=()=>ok()})
    db.close()
    return req.result
  })
  await page.reload()
  await expect(root(page).locator('.entry')).toHaveCount(2)
  expect(await page.evaluate(()=>localStorage.getItem('margin.v1.keys'))).toBe('classic')
  expect((await current()).file).toEqual(old)
  await root(page).locator('mark').first().click()
  const chooser = root(page).getByRole('toolbar', { name:'重叠标注' })
  await expect(chooser).toBeVisible()
  await page.keyboard.press('1')
  await chooser.getByText('另一种理解').click()
  await page.keyboard.press('3')
  await expect.poll(async () => (await current()).file.version).toBe(4)
  await page.reload()
  await expect(root(page).locator('.entry')).toHaveCount(2)
  const updated = await current()
  expect(JSON.parse(updated.previousV3)).toEqual(old)
  expect(updated.file.annotations[0]).toEqual(old.annotations[0])
  expect(updated.file.annotations[1]).toMatchObject({also:['key'], note:'另一种理解'})
})

test('after scrolling a full page, toggling panels leaves the line in place and resizing keeps it in view', async ({page}) => {
  await page.setViewportSize({width:2048,height:850})
  await setup(page)
  const area = root(page).locator('.reading-area')
  await area.evaluate(el=>{el.scrollTop=1050})
  await expect(root(page).locator('.status')).not.toContainText(' 0%')
  await expect.poll(async() => (await exportFile(page)).reading.position).toBeGreaterThan(0)
  const doc = await exportFile(page)
  const position = doc.reading.position
  expect(position).toBeGreaterThan(0)
  const atLine = async()=> (await screenPoints(page,position,position+1))[0]
  const start = await atLine()
  await action(page,'显示题目栏').click()
  expect(await atLine()).toEqual(start)
  for (const key of ['b','f','f','b']) {
    await page.keyboard.press(key)
    expect(await atLine()).toEqual(start)
  }
  await page.setViewportSize({width:590,height:670})
  await expect.poll(async()=>Math.abs((await atLine()).y - start.y)).toBeLessThan(70)
  await page.setViewportSize({width:2048,height:850})
  await expect.poll(async()=>Math.abs((await atLine()).y - start.y)).toBeLessThan(70)
})

test('intuitive 1 → 2 → 1, repeated keydown, click, undo, IME and retained notes', async ({ page }) => {
  await setup(page)
  await doubleWord(page, at + 1)
  const toolbar = root(page).getByRole('toolbar', { name: '划词标注' })
  await expect(toolbar.getByRole('button', { name: '不懂' })).toContainText('1')
  await page.keyboard.down('1')
  await page.keyboard.down('1')
  await page.keyboard.up('1')
  await page.keyboard.press('2')
  await page.keyboard.press('1')
  await expect(root(page).locator('.entry')).toHaveCount(1)
  await expect(root(page).locator('mark.key')).toHaveText('attention')
  await page.keyboard.press('2')
  await expect(root(page).locator('mark')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await root(page).locator('mark.key').click()
  await expect(toolbar.getByRole('button', { name: '重点' })).toHaveAttribute('aria-pressed', 'true')
  await toolbar.getByRole('button', { name: '备注' }).click()
  const note = page.getByLabel('原位备注')
  await note.fill('看看动词')
  const reading = root(page).locator('.reading-area')
  await reading.evaluate(el=>{el.scrollTop=100})
  await expect(note).toHaveValue('看看动词')
  await reading.evaluate(el=>{el.scrollTop=0})
  await note.dispatchEvent('keydown', { key: 'Enter', ctrlKey:true, isComposing:true })
  await expect(note).toBeVisible()
  await page.keyboard.press('Control+Enter')
  await expect(root(page).locator('.entry .personal')).toHaveText('看看动词')
  await doubleWord(page,at+1)
  await action(page,'取消标注').click()
  await expect(root(page).locator('mark')).toHaveCount(0)
  await expect(root(page).locator('.entry')).toContainText('保留资料')
  await doubleWord(page, at+1)
  await page.keyboard.press('3')
  await doubleWord(page, text.lastIndexOf('attention')+1)
  await page.keyboard.press('1')
  const doc = await exportFile(page)
  expect(doc.annotations).toHaveLength(2)
  expect(doc.annotations[0]).toMatchObject({type:'doubt',note:'看看动词'})
  expect(doc.annotations[1].anchor.start).toBe(text.lastIndexOf('attention'))
})

test('wide independent columns, focus and narrow return preserve question, evidence and selection', async ({ page }) => {
  await page.setViewportSize({width:2048,height:810})
  await page.goto(html)
  await action(page,'书库').click()
  await action(page,'添加逐题练习').click()
  await action(page,'第 47 题').click()
  await action(page,'选择 C').click()
  const first = await root(page).locator('[data-line="0"]').innerText()
  const index = first.indexOf('volunteers') + 2
  await doubleWord(page,index)
  await page.keyboard.press('e')
  await expect(root(page).locator('.entry')).toHaveCount(0)
  await page.keyboard.press('2')
  await expect(root(page).locator('.entry.key')).toHaveCount(1)
  await page.keyboard.press('2')
  await expect(root(page).locator('.entry')).toHaveCount(0)
  await expect(root(page).locator('.evidence-group')).toHaveCount(1)
  await doubleWord(page,index)
  const point = () => screenPoints(page,index,index+1)
  const before = await point()
  await root(page).locator('.task-scroll').evaluate(el => {el.scrollTop=110})
  const scroll = await root(page).locator('.task-scroll').evaluate(el=>el.scrollTop)
  expect(scroll).toBeGreaterThan(0)
  await action(page, '隐藏页边栏').click()
  await expect(root(page).locator('.rail')).toHaveCount(1)
  expect(await point()).toEqual(before)
  await page.keyboard.press('f')
  await expect(root(page).locator('.rail')).toHaveCount(0)
  await page.keyboard.press('f')
  await expect(root(page).locator('.task-rail')).toHaveCount(1)
  await expect(root(page).locator('.rail')).toHaveCount(1)
  await action(page,'显示页边栏').click()
  await action(page,'隐藏题目栏').click()
  await expect(root(page).locator('.rail')).toHaveCount(1)
  await action(page,'显示题目栏').click()
  await expect(root(page).locator('.rail')).toHaveCount(2)
  expect(await point()).toEqual(before)
  expect(await root(page).locator('.task-scroll').evaluate(el=>el.scrollTop)).toBe(scroll)
  expect(await page.evaluate(()=>CSS.highlights.get('margin-held')?.size)).toBe(1)
  await page.setViewportSize({width:600,height:710})
  await action(page,'第 47 题').click()
  await expect(action(page,'选择 C')).toHaveAttribute('aria-pressed','true')
  await action(page,'下一题').click()
  await action(page,'返回阅读').click({position:{x:3,y:80}})
  await expect(root(page).locator('.sync')).toContainText('已保存')
  await page.reload()
  await action(page,'第 48 题').click()
  await action(page,'上一题').click()
  await expect(root(page).locator('.evidence-group')).toHaveCount(1)
  await action(page,'返回阅读').click({position:{x:3,y:80}})
  const file = await exportFile(page)
  expect(file.annotations).toHaveLength(0)
  expect(file.task.questions[1].evidence[0].quote).toBe('volunteers')
})
test('wide layout preserves actual word position and wrapping', async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1100 })
  await setup(page)
  const sample = async () => {
    await page.evaluate(() => new Promise<void>(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
    const sheet = await root(page).locator('.sheet').boundingBox()
    return { points: await screenPoints(page, at, text.length), x: sheet?.x, w: sheet?.width }
  }
  const before = await sample()
  await action(page, '阅读布局').click()
  await page.getByRole('menuitemradio', { name: '任务阅读' }).click()
  expect(await sample()).toEqual(before)
})

for (const width of [1680, 1280, 2560, 430]) test('centered reading and stable line ends at ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 })
  await page.goto(html)
  await action(page, '书库').click()
  await action(page, '添加逐题练习').click()
  await page.evaluate(() => document.fonts.ready)
  const view = root(page)
  const toggle = (label: string) => action(page, label).click()
  if (width === 430) await toggle('显示题目栏')
  await toggle('第 47 题')
  await toggle('选择 C')
  await toggle('隐藏页边栏')
  const line = view.locator('[data-line="2"]')
  const offset = await line.evaluate(el => {
    const area = el.closest('.reading-area')!
    area.scrollTop += el.getBoundingClientRect().top - area.getBoundingClientRect().top - 60
    return Number(el.getAttribute('data-start')) + el.textContent!.search(/[a-zA-Z]{4}/) + 1
  })
  await expect(view.locator('.percent')).not.toHaveText('0%')
  await doubleWord(page, offset)
  const sample = () => line.evaluate(async el => {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const sheet = el.closest('.sheet')!.getBoundingClientRect()
    const reader = el.closest('.reader')!.getBoundingClientRect()
    const range = new Range()
    range.selectNodeContents(el)
    const held = Array.from(CSS.highlights.get('margin-held') ?? [])[0] as Range
    const { x, y } = held.getBoundingClientRect()
    return { x, y, word: held.toString(), scroll: el.closest('.reading-area')!.scrollTop,
      center: sheet.x + sheet.width / 2 - reader.x - reader.width / 2,
      ends: Array.from(range.getClientRects(), r => [r.right, r.bottom]) }
  })
  const start = await sample()
  expect(start.word.length).toBeGreaterThan(0)
  expect(start.ends.length).toBeGreaterThan(1)
  await toggle('显示页边栏')
  expect(await sample()).toEqual(start)
  expect(Math.abs(start.center)).toBeLessThanOrEqual(0.5)
  const paper = (await view.locator('.sheet').boundingBox())!
  if (width === 430) {
    const panel = (await view.locator('.rail').boundingBox())!
    expect(panel.y).toBeGreaterThan(start.y + 24)
    expect(panel.width).toBe(width)
    await view.locator('.rail-head button').filter({hasText:'标注'}).click()
    expect(await sample()).toEqual(start)
    await toggle('显示题目栏')
  } else {
    const left = (await view.locator('.independent').boundingBox())!
    const right = (await view.locator('.rail:not(.independent)').boundingBox())!
    expect(left.x + left.width).toBeLessThan(paper.x)
    expect(right.x).toBeGreaterThan(paper.x + paper.width)
  }
  if (process.env.MARGIN_LAYOUT_SHOTS) await page.screenshot({ path: '.work/p0-layout/' + width + '.png' })
  for (const key of ['f', 'f']) {
    await page.keyboard.press(key)
    expect(await sample()).toEqual(start)
  }
  await expect(action(page, '第 47 题')).toHaveAttribute('aria-current', 'step')
  await expect(action(page, '选择 C')).toHaveAttribute('aria-pressed', 'true')
  await toggle('隐藏题目栏')
  expect(await sample()).toEqual(start)
  if (width !== 430) {
    await toggle('隐藏页边栏')
    expect(await sample()).toEqual(start)
  }
  await toggle('显示题目栏')
  expect(await sample()).toEqual(start)
  await expect(action(page, '选择 C')).toHaveAttribute('aria-pressed', 'true')
  if (width === 430) {
    await toggle('收起页边栏')
    await view.locator('.reading-area').evaluate(area => { area.scrollTop -= 450 })
    const lower = await sample()
    await toggle('显示题目栏')
    const drawer = (await view.locator('.rail').boundingBox())!
    expect(drawer.y + drawer.height).toBeLessThan(lower.y)
    expect(await sample()).toEqual(lower)
    await toggle('收起页边栏')
    expect(await sample()).toEqual(lower)
  }
})
