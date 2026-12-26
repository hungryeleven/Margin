// Opt in explicitly. This runs two user turns with a real DSH model, without a model fixture.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { importJSON } from '../src/core/model.ts'
import { openPanel, startHost } from './dsh-runtime.mjs'
import { overlay } from './overlay.mjs'
import { action, exportFile, linkSoThat, loadFile, nested, paste, root, title } from '../tests/browser/actions.ts'

const flags = process.argv.slice(2)
const live = flags.includes('--confirm-two-turns')
if (!live && !flags.includes('--preflight')) throw Error('请先阅读费用和隐私说明。可使用 --preflight 验证面板，不提交问题。')
const parent = resolve('.work/live')
await mkdir(parent, { recursive: true })
const dir = await mkdtemp(join(parent, 'check-'))
const patch = join(dir, 'launch.yml')
const env = { ...process.env, MARGIN_LIBRARY_DIR: join(dir, 'library'), DSH_AGENTS_HOME: join(dir, 'empty-agents') }
if (flags.includes('--desktop-account-flash')) env.MARGIN_VERIFY_ACCOUNT = '1'
assert.ok(!env.MARGIN_TEST_HOME, 'Not available inside an isolated fixture')
await overlay(patch, '.', { test: 'live', desktopAccount: flags.includes('--desktop-account-flash') })
console.log('Local results:', dir)
const heading = 'The Station at Low Water'
const body = (await readFile('examples/' + heading + '.txt', 'utf8')).trim().replaceAll('\r\n', '\n')
const sentence = 'On the desk, for example, a small brass bell was so tarnished that the painted flowers had almost disappeared.'
const prompts = ['我刚才标红的这句话有必要弄懂吗？', '我把句子里的两个词联合标成了搭配。它们是什么关系？请给我一条线索，先别翻译。']
let saved
let host = await startHost(env, patch, false)
try {
  await openPanel(host, async page => {
    const panel = root(page)
    await expect(title(page)).toHaveText('What the Tide Leaves Behind')
    await paste(page, heading, body, '我想弄清作者的主要观点，判断哪些细节可以略读。')
    await linkSoThat(page, body)
    await nested(page, body, 'tarnished', sentence)
    await panel.locator('.entry.sentence button[aria-label="编辑标注"]').click()
    await panel.getByLabel('我的理解').fill('这句话在描写铃铛的外观，我不确定它是不是重点。')
    await action(page, '保存').click()
    await expect(panel.locator('.sync')).toContainText('已保存')
    await panel.locator('.rail-head button').nth(1).click()
    await expect(panel.locator('.subject-label')).toHaveText('难句')
    assert.ok(!host.info().includes('[margin-test] tool'))
    assert.ok(!host.info().includes('stream ready'))
    console.log('Preflight OK: article, nested word, sentence and interpretation, no prompt yet.')
    if (!live) return
    if (flags.includes('--desktop-account-flash')) assert.ok(host.info().includes('DSH account ready=true'), '请先在 DSH 确认登录。尚未提交任何问题。')
    const replies = panel.locator('.reply')
    const alert = panel.getByRole('alert')
    for (const [i, question] of prompts.entries()) {
      if (i === 1) {
        if (await panel.locator('.subject-label').textContent() !== '追问') {
          await replies.first().getByRole('button', { name: '追问', exact: true }).click()
        }
        await expect(panel.locator('.subject-label')).toHaveText('追问')
      }
      const before = await replies.count()
      const start = Date.now()
      await panel.getByLabel('伴读问题').fill(question)
      await writeFile(join(dir, 'submitted-' + (i + 1) + '.txt'), new Date().toISOString(), { flag: 'wx' })
      console.log('Submitting turn', i + 1)
      await action(page, '发送问题').click()
      await replies.nth(before).or(alert).first().waitFor({ timeout: 191_000 })
      if (await alert.count()) throw Error(await alert.first().innerText())
      await expect(action(page, '停止回答')).toHaveCount(0, { timeout: 190_000 })
      if (await alert.count()) throw Error(await alert.first().innerText())
      saved = await exportFile(page)
      const latest = saved.feedback.at(-1)
      assert.equal(latest.question, question)
      console.log('Turn', i + 1, 'ms', Date.now() - start, 'source', latest.source, 'decision', latest.decision,
        'message length', latest.message.length)
      await writeFile(join(dir, 'turn-' + (i + 1) + '.json'), JSON.stringify(saved, null, 2))
      await page.mouse.move(1, 1)
      await panel.screenshot({ path: join(dir, 'turn-' + (i + 1) + '.png') })
    }
    const calls = host.info().match(/\[margin-test\] tool margin_\w+/g) ?? []
    await writeFile(join(dir, 'calls.txt'), calls.join('\n'))
    assert.ok(calls.includes('[margin-test] tool margin_read'))
    await expect(panel.locator('.pin')).not.toHaveCount(0)
    await panel.locator('.reading-area').evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) * .4 })
    await expect(panel.locator('.percent')).not.toHaveText('0%')
    await expect(panel.locator('.sync')).toContainText('已保存')
    saved = importJSON(JSON.stringify(await exportFile(page)))
    await writeFile(join(dir, 'export.margin.json'), JSON.stringify(saved, null, 2))
    assert.equal(saved.article.text, body)
    assert.equal(saved.annotations.length, 3)
    assert.equal(saved.annotations[0].anchor.quote, 'so … that')
    assert.equal(saved.annotations[1].anchor.quote, 'tarnished')
    assert.equal(saved.annotations[2].anchor.quote, sentence)
    const first = saved.feedback.find(f => f.question === prompts[0])
    assert.equal(first.anchor.quote, sentence)
    assert.equal(first.annotationId, saved.annotations[2].id)
    assert.ok(saved.feedback.some(f => f.question === prompts[1] && saved.feedback.find(p => p.id === f.parentId)?.question === prompts[0]))
  }, { fixture: false })
} finally { await host.stop() }

if (live && saved) {
  host = await startHost(env, patch, false)
  try {
    await openPanel(host, async page => {
      await expect(title(page)).toHaveText(heading)
      const current = await exportFile(page)
      assert.deepEqual(current.annotations, saved.annotations)
      assert.deepEqual(current.feedback, saved.feedback)
      assert.ok(Math.abs(current.reading.progress - saved.reading.progress) < .07)
      await loadFile(page, 'station.margin.json', JSON.stringify(saved), true)
      const imported = await exportFile(page)
      assert.notEqual(imported.article.id, saved.article.id)
      assert.deepEqual(imported.feedback, saved.feedback)
      assert.deepEqual(imported.annotations, saved.annotations)
      assert.equal(imported.article.text, saved.article.text)
      console.log('PASS live DSH two turns, restart, progress, JSON recovery.')
    }, { fixture: false })
  } finally { await host.stop() }
}
