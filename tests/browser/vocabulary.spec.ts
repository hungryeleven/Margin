import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, doubleWord, exportFile, loadFile, paste, root, title } from './actions.ts'

import { annotate, createFile, editMark, now, uid } from '../../src/core/model.ts'
import { anchorAt, joinAnchors } from '../../src/core/text.ts'

const url = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href
const unit = 'The tide receded before dawn. By noon, the noise receded too.'
const exam = 'Will the water recede today?'
const group = '大学英语教材 / Unit 1'
const click = (p: Page, name: string) => action(p, name).click()
async function add(page: Page, heading: string, body: string, path: string) {
  await click(page, '导入文章')
  await page.getByLabel('文章标题').fill(heading)
  await page.getByLabel('英文正文').fill(body)
  await page.getByText('分组与标签', { exact: true }).click()
  await page.getByLabel('来源分组').fill(path)
  await page.getByLabel('跨组标签').fill('沿海，复读')
  await click(page, '导入并打开')
  await expect(title(page)).toHaveText(heading)
  await page.evaluate(() => document.fonts.ready)
}
async function mark(page: Page, offset: number) {
  await doubleWord(page, offset + 2)
  await page.keyboard.press('1')
  await expect(root(page).locator('mark.word.lit')).toHaveCount(1)
}
async function getJSON(page: Page, button: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), click(page, button)])
  const stream = await download.createReadStream()
  const bytes: Buffer[] = []
  for await (const chunk of stream) bytes.push(chunk)
  return JSON.parse(Buffer.concat(bytes).toString('utf8'))
}

test.beforeEach(async ({ page }) => {
  await page.goto(url)
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
})

test('postponed and a corrected headword agree across tags, lookup, search and end review', async ({ page }) => {
  const text = 'We postponed the trip.'
  await paste(page, 'Plans', text)
  await mark(page, text.indexOf('postponed'))
  await expect(root(page).locator('.definition')).toContainText('推迟')
  await click(page, '书库')
  await click(page, '词汇本')
  for (const name of ['四级词表', '六级词表']) await page.getByRole('checkbox', { name }).check()
  const entry = action(page, '展开词条 postpone')
  await expect(entry.locator('.exam-tag')).toHaveText('四级 · 六级')
  for (const lemma of ['postpon', 'postpone']) {
    await click(page, '展开词条 ' + (lemma === 'postpon' ? 'postpone' : 'postpon'))
    await click(page, '校正词条')
    await page.getByLabel('词条原形').fill(lemma)
    await click(page, '保存词条')
    if (lemma === 'postpon') {
      await expect(action(page, '展开词条 postpon')).toContainText('待补释义')
      await expect(root(page).locator('.vocab-entry .exam-tag')).toHaveCount(0)
    }
  }
  for (const query of ['postponed', 'postpone']) {
    await page.getByLabel('搜索词汇本').fill(query)
    await expect(entry).toContainText('推迟')
    await expect(entry.locator('.exam-tag')).toHaveText('四级 · 六级')
  }
  await entry.click()
  await expect(root(page).locator('.occurrence')).toContainText(text)
  await click(page, '回到原文')
  await click(page, '本地查词')
  await expect(root(page).locator('.definition .exam-tag')).toHaveText('四级 · 六级')
  await expect(root(page).locator('.definition')).toContainText('推迟')
  await click(page, '完成阅读')
  await click(page, '集中查词')
  await expect(root(page).locator('.study-row')).toContainText('推迟')
  await expect(root(page).locator('.study-row .exam-tag')).toHaveText('四级 · 六级')
})

test('Unit and CET words, correction, filtered export, return to text, batch move and duplicate backup', async ({ page }) => {
  const view = root(page)
  const entry = action(page, '展开词条 recede')
  await add(page, 'The Tidal Path', unit, '大学英语教材 → Unit 1 → Text A')
  await doubleWord(page, unit.indexOf('receded') + 1)
  await expect(view.locator('.definition')).toHaveCount(0)
  await page.keyboard.press('1')
  await expect(view.locator('.definition')).toContainText('退去')
  await expect(action(page, '展开词义')).not.toBeFocused()
  await click(page, '展开词义')
  await expect(view.locator('.definition')).toContainText('rɪˈsiːd')
  await expect(view.locator('.definition')).toContainText('We waited')
  await mark(page, unit.lastIndexOf('receded'))
  await expect(view.locator('.entry.word')).toHaveCount(2)
  await add(page, 'A Walk in June', exam, '四级真题 / 2024 / 6 月')
  await mark(page, exam.indexOf('recede'))
  await click(page, '书库')
  await click(page, '词汇本')
  await expect(entry).toContainText('3 处 · 2 篇')
  await expect(view.locator('.vocab-entry')).toHaveCount(1)
  await page.getByLabel('词条来源').selectOption('both')
  await page.getByLabel('标注次数').selectOption('3')
  await page.getByLabel('按标签筛选').selectOption('沿海')
  await page.getByLabel('近 7 天').check()
  await entry.click()
  await expect(view.locator('.occurrence')).toHaveCount(3)
  await page.getByLabel('词条来源').selectOption('')
  await page.getByLabel('标注次数').selectOption('1')
  await page.getByLabel('按来源分组筛选').selectOption(group)
  await expect(entry).toContainText('2 处 · 1 篇')
  await entry.click()
  await expect(view.locator('.example-sentence')).toHaveCount(2)
  const second = view.locator('.occurrence').filter({ hasText: 'noise' })
  await second.getByText('校正词条').click()
  await page.getByLabel('语境释义').fill('声音渐弱')
  await page.getByRole('checkbox', { name: '加入复习', exact: true }).check()
  await click(page, '保存词条')
  await expect(second).toContainText('声音渐弱')
  await page.getByLabel('只看复习').check()
  await expect(entry).toContainText('1 处 · 1 篇')
  const saved = await getJSON(page, '导出词汇本')
  expect(saved.format).toBe('margin-vocabulary')
  expect(saved.entries[0].items[0]).toMatchObject({ gloss: '声音渐弱', form: 'receded', review: true })
  expect(JSON.stringify(saved)).not.toContain('sessionId')
  await entry.click()
  await second.getByText('回到原文').click()
  await expect(title(page)).toHaveText('The Tidal Path')
  await expect(view.locator('mark.lit')).toHaveText('receded')
  await expect(view.locator('mark.lit')).toHaveAttribute('data-ids', saved.entries[0].items[0].markId)
  const book = await exportFile(page)
  expect(book.annotations[0].vocabulary.gloss).toBe('')
  expect(book.annotations[1].vocabulary.gloss).toBe('声音渐弱')
  await click(page, '书库')
  await page.getByLabel('按标签筛选').selectOption('沿海')
  await click(page, '批量整理')
  await click(page, '全选当前列表')
  await click(page, '移动或加标签 · 2')
  await page.getByLabel('来源分组').fill('考前 / 冲刺')
  await page.getByLabel('跨组标签').fill('新标签')
  await click(page, '保存分组')
  await expect(view.locator('.book-main').filter({ hasText: '冲刺' })).toHaveCount(2)
  await page.getByLabel('按标签筛选').selectOption('新标签')
  await expect(view.locator('.book-main')).toHaveCount(2)
  const backup = await getJSON(page, '备份整库')
  await click(page, '完成')
  await click(page, '导入文章')
  await page.getByLabel('导入文件').setInputFiles({ name: 'recover.library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await click(page, '恢复到书库')
  await expect(view.locator('.book-main')).toHaveCount(6)
  await click(page, '词汇本')
  await page.getByLabel('按来源分组筛选').selectOption('考前')
  await expect(entry).toContainText('3 处 · 2 篇')
  await entry.click()
  await expect(second).toContainText('声音渐弱')
})

test('missing word still saved, explicit offline glossary, record-only preference and strict lockout', async ({ page }) => {
  const remote: string[] = []
  page.on('request', r => { if (/^https?:/.test(r.url())) remote.push(r.url()) })
  const view = root(page)
  const text = 'A shoal appeared as the water receded.'
  await paste(page, 'Hidden Rocks', text)
  await mark(page, text.indexOf('shoal'))
  await expect(view.locator('.definition')).toContainText('浅滩')
  await expect(view.locator('.definition')).not.toContainText('暂未收录')
  await click(page, '书库')
  await click(page, '词汇本')
  await expect(action(page, '展开词条 shoal')).toBeVisible()
  const file = (s: string) => page.getByLabel('导入本地词典').setInputFiles({
    name: 'mine.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(s),
  })
  await file('shoal no delimiter')
  await expect(view.getByRole('alert')).toContainText('第 1 行')
  await file('shoal\t浅滩\tn.\tʃəʊl\tWe crossed the shoal.')
  await expect(view.locator('.wordbook')).toContainText('浅滩')
  await click(page, '返回阅读')
  await click(page, '更多操作')
  await page.getByRole('menuitem', { name: '阅读设置' }).click()
  await page.getByLabel('本地词典').selectOption('off')
  await click(page, '保存设置')
  await page.reload()
  await expect(title(page)).toHaveText('Hidden Rocks')
  await click(page, '本地查词')
  await expect(view.locator('.definition')).toContainText('We crossed the shoal.')
  await mark(page, text.indexOf('receded'))
  await expect(view.locator('.definition')).toHaveCount(0)
  const saved = await exportFile(page)
  expect(saved.annotations[0].vocabulary.lookedUpAt).toBeTruthy()
  expect(saved.annotations[1].vocabulary).toBeUndefined()
  await click(page, '更多操作')
  await page.getByRole('menuitem', { name: '阅读设置' }).click()
  await page.getByLabel('本地词典').selectOption('local')
  await click(page, '保存设置')
  await click(page, '书库')
  await click(page, '添加逐题练习')
  await click(page, '编辑练习题')
  await click(page, '严格考试')
  await click(page, '保存题目')
  await mark(page, 14)
  await expect(view.locator('.definition')).toHaveCount(0)
  await view.locator('.rail-head button').filter({ hasText: '标注' }).click()
  await expect(action(page, '本地查词')).toHaveCount(0)
  await click(page, '书库')
  await expect(action(page, '词汇本')).toBeDisabled()
  await expect(action(page, '问答与复盘')).toBeDisabled()
  await click(page, '继续阅读')
  await click(page, '更多操作')
  await page.getByRole('menuitem', { name:'完成阅读' }).click()
  await expect(action(page, '集中查词')).toHaveCount(0)
  await expect(root(page).locator('dialog')).toContainText('交卷前')
  expect(remote).toEqual([])
})

test('linked answers stay local until explicit adoption, including batch excerpts and restored copies', async ({ page, browser }) => {
  const text = 'The running total rose. The running total fell.'
  const span = (i: number) => anchorAt(text, i, i + 'running total'.length)
  let file = annotate(annotate(createFile('Ledger', text), span(4), 'phrase'), span(text.lastIndexOf('running')), 'phrase')
  const [a, b] = file.annotations
  file = editMark(file, a.id, { vocabulary: { lemma: '', gloss: '原来的解释' } })
  file = editMark(file, b.id, { vocabulary: { lemma: '', gloss: '另一处' } })
  file.feedback = [{ id: uid(), turnId: uid(), anchor: a.anchor, parentId: null, annotationId: a.id,
    kind: 'comment', decision: 'reply', source: 'assistant', createdAt: now(), question: '什么意思？', message: '这里指累计数。' },
    { id: uid(), turnId: uid(), anchor: joinAnchors(text, [a.anchor, b.anchor]), parentId: null, annotationId: null,
      wordIds: [a.id, b.id], kind: 'comment', decision: 'reply', source: 'tool', createdAt: now(),
      question: '集中查词 · 本批词汇', message: '长'.repeat(601) + '\n另一段' }]
  await loadFile(page, 'ledger.margin.json', JSON.stringify(file), true)
  await click(page, '书库')
  await click(page, '词汇本')
  await page.getByLabel('搜索词汇本').fill('累计')
  await click(page, '展开词条 running total')
  const item = root(page).locator('.occurrence').filter({ hasText: '原来的解释' })
  const batch = item.locator('details').filter({ hasText: '本批原答' })
  await batch.locator('summary').click()
  const paragraph = batch.getByLabel('选取原答段落')
  await paragraph.selectOption({ index: 1 })
  await expect(batch.getByRole('button')).toBeDisabled()
  await expect(batch.getByLabel('本处摘录')).toHaveValue('长'.repeat(601))
  await paragraph.selectOption({ index: 2 })
  await expect(batch.getByLabel('本处摘录')).toHaveValue('另一段')
  await batch.locator('summary').click()
  const before = (await getJSON(page, '导出词汇本')).entries
  expect(JSON.stringify(before)).not.toMatch(/累计|viaGloss|feedbackId/)
  for (const save of [false, true]) {
    await item.getByText(/AI 原答/).click()
    await expect(item.locator('mark')).toHaveText('累计')
    await item.getByText('带入编辑框').click()
    await expect(page.getByLabel('语境释义')).toHaveValue('这里指累计数。')
    await expect(action(page, '保存词条')).toBeDisabled()
    if (!save) {
      await click(page, '取消')
      expect((await getJSON(page, '导出词汇本')).entries).toEqual(before)
    } else {
      await page.getByLabel('语境释义').fill('截至当日的累计数')
      await page.getByLabel('替换这一处的原释义').check()
      await click(page, '保存词条')
    }
  }
  await expect(root(page).locator('.occurrence .own-gloss').filter({ hasText: '截至当日' })).toHaveCount(1)
  await root(page).locator('.occurrence').filter({ hasText: '截至当日' }).getByText('回到原文').click()
  const saved = await exportFile(page)
  expect(saved.feedback).toEqual(file.feedback)
  expect(saved.annotations.map((m: typeof a) => m.vocabulary)).toEqual([
    { lemma: '', gloss: '截至当日的累计数' }, { lemma: '', gloss: '另一处' }])
  await click(page, '书库')
  const backup = await getJSON(page, '备份整库')
  for (const whole of [false, true]) {
    const fresh = await browser.newPage()
    try {
      await fresh.goto(url)
      if (whole) {
        await click(fresh, '导入文章')
        await fresh.getByLabel('导入文件').setInputFiles({ name: 'books.library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
        await click(fresh, '恢复到书库')
      } else {
        await loadFile(fresh, 'saved.margin.json', JSON.stringify(saved), true)
        await click(fresh, '书库')
      }
      await click(fresh, '词汇本')
      await fresh.getByLabel('搜索词汇本').fill('截至当日')
      await click(fresh, '展开词条 running total')
      await root(fresh).locator('.occurrence').filter({ hasText: '截至当日' }).getByText('回到原文').click()
      const ids = (await root(fresh).locator('mark.lit').getAttribute('data-ids'))?.split(' ')
      expect(ids).toContain(a.id)
      expect(ids).not.toContain(b.id)
    } finally { await fresh.close() }
  }
})

test('a stale vocabulary editor cannot overwrite a newer annotation from another tab', async ({ page, context }) => {
  await paste(page, 'Windows', unit)
  await mark(page, unit.indexOf('receded'))
  await expect(root(page).locator('.sync')).toContainText('已保存')
  const second = await context.newPage()
  await second.goto(url)
  await expect(title(second)).toHaveText('Windows')
  await click(page, '书库')
  await click(page, '词汇本')
  await click(page, '展开词条 recede')
  await click(page, '校正词条')
  await page.getByLabel('语境释义').fill('过期的改动')
  await mark(second, unit.lastIndexOf('receded'))
  await expect(root(second).locator('.sync')).toContainText('已保存')
  await click(page, '保存词条')
  await expect(root(page).getByRole('alert')).toContainText('文章已有新修改')
  const saved = await exportFile(second)
  expect(saved.annotations).toHaveLength(2)
  expect(saved.annotations[0].vocabulary.gloss).toBe('')
  await second.close()
})
