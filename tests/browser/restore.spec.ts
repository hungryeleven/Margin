import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, doubleWord, exportFile, loadFile, paste, root, title } from './actions.ts'
import { annotate, createFile, now, uid } from '../../src/core/model.ts'
import { anchorAt } from '../../src/core/text.ts'

const html = pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href
async function getJSON(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), action(page, name).click()])
  const stream = await download.createReadStream()
  const bytes: Buffer[] = []
  for await (const chunk of stream) bytes.push(chunk)
  return JSON.parse(Buffer.concat(bytes).toString('utf8'))
}
test.beforeEach(async ({ page }) => {
  await page.goto(html)
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
})

test('whole shelf keeps archives, refuses a damaged batch and restores tasks as separate books', async ({ page }) => {
  await action(page, '书库').click()
  await action(page, '添加逐题练习').click()
  await action(page, '选择 A').click()
  await action(page, '下一题').click()
  await action(page, '书库').click()
  await action(page, '归档文章').click()
  await expect(root(page).locator('.book-row')).toHaveCount(1)
  const backup = await getJSON(page, '备份整库')
  expect(backup.entries).toHaveLength(2)
  expect(JSON.stringify(backup)).not.toContain('sessionId')
  await action(page, '完成').click()
  const damaged = structuredClone(backup)
  damaged.entries[1].file.version = 9
  await action(page, '导入文章').click()
  const input = root(page).locator('input[type=file]')
  const load = (obj: unknown) => input.setInputFiles({
    name: 'test.library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)),
  })
  await load(damaged)
  await expect(root(page).getByRole('alert')).toContainText('第 2 篇无效')
  await load(backup)
  await action(page, '恢复到书库').click()
  await expect(root(page).locator('.book-row')).toHaveCount(2)
  await action(page, '已归档').click()
  await expect(root(page).locator('.book-row')).toHaveCount(2)
  const after = await getJSON(page, '备份整库')
  expect(new Set(after.entries.map((e: any) => e.file.article.id)).size).toBe(4)
  for (const e of after.entries) {
    if (e.archived) expect(e.file.task).toBeNull()
    else {
      expect(e.file.task.questions[0].answer).toBe('A')
      expect(e.file.task.currentId).toBe(e.file.task.questions[1].id)
    }
  }
})

test('offline summaries, personal draft and a partial review survive reload, reopen and JSON without network', async ({ page }) => {
  const before = await exportFile(page)
  const requests: string[] = []
  page.on('request', r => { if (r.url().startsWith('http')) requests.push(r.url()) })
  before.completion = { finishedAt: new Date().toISOString(), self: '退潮让沙滩上的线索显现。' }
  for (const kind of ['quick', 'check']) before.reviews.push({
    kind, id: crypto.randomUUID(), self: kind === 'check' ? before.completion.self : '',
    message: kind === 'check' ? '你已经给出一个具体的现象。' : '观察叙述者的变化。',
    coverage: kind === 'check' ? 'complete' : 'partial', source: 'tool', createdAt: new Date().toISOString(),
    seconds: 90, progress: .72,
  })
  await loadFile(page, 'history.margin.json', JSON.stringify(before), true)
  await page.reload()
  await action(page, '已完成 · 总结').click()
  await expect(root(page).locator('.review-text')).toHaveText(before.reviews[1].message)
  await expect(root(page).locator('.own-summary')).toContainText(before.completion.self)
  await root(page).locator('.reading-evidence summary').click()
  await expect(root(page).locator('.reading-evidence')).toContainText('示例备注 · 看看上下文')
  await expect(root(page).locator('.reading-evidence')).not.toContainText('我的备注')
  await root(page).locator('.reading-evidence summary').click()
  await page.getByLabel('选择历史总结').selectOption(before.reviews[0].id)
  await expect(root(page).locator('.review-text')).toHaveText(before.reviews[0].message)
  await expect(root(page).getByText(/只读取了部分材料/)).toBeVisible()
  await action(page, '查看个人总结').click()
  await page.getByLabel('我的总结').fill('补充了自己的理由。')
  await action(page, '返回文章').click()
  await action(page, '已完成 · 总结').click()
  await expect(root(page).locator('.own-summary')).toContainText(before.completion.self)
  await action(page, '返回文章').click()
  const after = await exportFile(page)
  expect(after.reviews).toEqual(before.reviews)
  expect(after.completion.self).toBe('补充了自己的理由。')
  await action(page, '书库').click()
  await action(page, '问答与复盘').click()
  const history = root(page).getByRole('main', {name:'问答与复盘'})
  await expect(history.locator('.history-page > .own-summary')).toContainText(after.completion.self)
  await history.locator('summary').last().click()
  await expect(history.locator('.review-text').last()).toHaveText(before.reviews[0].message)
  await page.keyboard.press('Escape')
  await action(page, '继续阅读').click()
  await expect(title(page)).toHaveText(after.article.title)
  expect(requests).toEqual([])
})

test('review evidence keeps reader text separate from false claims and unverified quotations', async ({ page }) => {
  const sentence = 'The key inside the box was bent.'
  const anchor = anchorAt(sentence, 4, 7)
  const doc = annotate(createFile('A parcel', sentence), anchor, 'word', '', '钥匙就是盒子吗？')
  doc.completion = { finishedAt: now(), self: '后来补写的总结' }
  const feedback = { id: uid(), anchor, annotationId: doc.annotations[0].id, turnId: uid(), parentId: null,
    kind: 'hint' as const, decision: 'infer' as const, question: '它在哪里？', message: '只看 inside。', source: 'tool' as const, createdAt: now() }
  doc.feedback = [feedback, { ...feedback, id: uid(), message: '再看主语。' }]
  for (const quote of ['The key is the box.', sentence]) {
    doc.reviews.push({ id: uid(), kind: 'personal', self: '当时我还不确定。', seconds: 35, progress: .8,
      message: '原文摘录\n' + quote + '\n\n读者已确认\n你已经改对了。<img src=x>',
      source: 'tool', coverage: 'complete', createdAt: now() })
  }
  await loadFile(page, 'case.json', JSON.stringify(doc), true)
  await action(page, '已完成 · 总结').click()
  const view = root(page)
  await expect(view.locator('.source-quote p')).toHaveText(sentence)
  await expect(view.locator('.own-summary p')).toHaveText(doc.reviews[1].self)
  await view.locator('.reading-evidence summary').click()
  await expect(view.locator('.reading-evidence')).toContainText('手动提问 1 轮')
  await expect(view.locator('.reading-evidence p').filter({ hasText: '我的提问 · 它在哪里？' })).toHaveCount(1)
  await expect(view.locator('.reading-evidence')).toContainText('我的理解 · 钥匙就是盒子吗？')
  await expect(view.locator('.reading-evidence')).not.toContainText('改对')
  await expect(view.locator('.ai-attribution')).toContainText('不代表你已确认')
  await expect(view.locator('.review-text')).toContainText('你已经改对了。<img src=x>')
  await expect(view.locator('.review-text h4, .review-text img')).toHaveCount(0)
  await page.getByLabel('选择历史总结').selectOption(doc.reviews[0].id)
  await expect(view.locator('.source-quote')).toHaveCount(0)
  await expect(view.locator('.review-record')).toContainText('未能唯一定位')
  await action(page, '返回文章').click()
  await action(page, '书库').click()
  await action(page, '问答与复盘').click()
  const history = view.locator('.history-page')
  await history.locator('summary').filter({ hasText: '个性化复盘' }).first().click()
  await expect(history.locator('.source-quote p')).toHaveText(sentence)
  await expect(history.locator(':scope > .own-summary p')).toHaveText(doc.completion.self)
  await expect(history.locator('.review-record:visible .own-summary p')).toHaveText(doc.reviews[1].self)
})

test('two real tabs cannot silently overwrite one another, conflict keeps an independent local copy', async ({ page, context }) => {
  await paste(page, 'Shared', 'The volunteers were about to leave.\n\nWe waited for them to come back.')
  const second = await context.newPage()
  await second.goto(html)
  await expect(title(second)).toHaveText('Shared')
  await doubleWord(page, 5)
  await page.keyboard.press('1')
  await expect(root(page).locator('.sync')).toContainText('已保存')
  await doubleWord(second, 22)
  await second.keyboard.press('2')
  await expect(root(second).getByRole('alert')).toContainText('在别处有更新')
  await action(second, '另存副本').click()
  await expect(root(second).getByRole('alert')).toHaveCount(0)
  const kept = await exportFile(second)
  const original = await exportFile(page)
  expect(original.annotations[0].anchor.quote).toBe('volunteers')
  expect(kept.annotations[0].type).toBe('key') // Fresh profiles use the intuitive second key.
  expect(kept.article.id).not.toBe(original.article.id)
  await action(second, '书库').click()
  await expect(root(second).locator('.book-row')).toHaveCount(3)
  await second.close()
})
