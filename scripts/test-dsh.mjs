import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, relative, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { command, isolatedEnv, openPanel, startHost } from './dsh-runtime.mjs'
import { overlay } from './overlay.mjs'
import { runPractice, verifyRestart } from './practice.mjs'
import { action, drag, exportFile, linkSoThat, loadFile, nested, paste, root, title } from '../tests/browser/actions.ts'

const parent = resolve('.work/dsh-tests')
await mkdir(parent, { recursive: true })
const home = await mkdtemp(join(parent, 'home-'))
const env = isolatedEnv(home)
const overlayMode = process.argv.includes('--overlay')
const patch = join(home, 'temporary.yml')
const screenshot = resolve('.work/dsh-failure.png')
const plugin = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || '.')
console.log('DSH', await command(['--version'], env))
await command(['web', '--help'], env)
if (overlayMode) await overlay(patch, plugin, { test: 'fixture' })
else if (process.argv.includes('--installer')) {
  assert.equal(process.platform, 'win32')
  execFileSync('cmd.exe', ['/d', '/c', 'Install-Margin.cmd', '--web', '--batch'], {
    env, cwd: plugin, windowsHide: true, timeout: 60_000,
  })
  console.log('Installer completed in isolated Web profile')
}
else await command(['plugin', '--profile', 'web', 'add', plugin], env)
if (!overlayMode) {
  // fixture.yml pins the default model to the local fixture adapter and loads
  // the two-path fixture: direct adapter for plain questions, stream
  // interception for conversations.
  const fixture = await readFile('tests/dsh/fixture.yml', 'utf8')
  const file = './' + relative(home, resolve('tests/dsh/fixture.js')).replaceAll('\\', '/')
  await writeFile(patch, fixture.replace('./fixture.js', JSON.stringify(file)))
}
await appendFile(patch, '\n- id: workspace-controller\n  config:\n    documentsDirectory: ' +
  JSON.stringify(join(home, 'documents')) + '\n')
const binding = async id => JSON.parse(await readFile(join(home, 'margin/library', id + '.json'), 'utf8')).sessionId
const sentence = 'On the desk, for example, a small brass bell was so tarnished that the painted flowers had almost disappeared.'
const body = 'Some objects in the old station had lost their original purpose.\n\n' + sentence +
  '\n\nA visitor would have to wait before the old clock began to strike again.\n\n' +
  'The next morning was entirely different. A gentle rain had fallen overnight.\n\n'.repeat(32)
const heading = 'The Station at Low Water'

// Counters read from the isolated host log. "Direct" requests reached the
// fixture adapter without a session; "turns" are conversation turns that were
// offered the Margin tools.
const direct = host => host.info().split('[margin-test] direct call').length - 1
const turns = host => host.info().split('calling margin_read').length - 1
const packet = (host, question) => host.info().match(new RegExp('direct call \\d+ q="' + question + '"[^\\n]*'))?.[0] ?? ''
const rows = []
function measure(host, name, before, extra = {}) {
  const row = { 场景: name, 直连请求: direct(host) - before.direct, 会话工具轮: turns(host) - before.turns, ...extra }
  rows.push(row)
  console.log('[measure] ' + JSON.stringify(row))
  return { direct: direct(host), turns: turns(host) }
}
const table = () => {
  console.log('\n实测表（隔离 DSH_HOME，本地夹具适配器，无真实模型）')
  console.log('场景'.padEnd(30, '　') + '直连请求  会话工具轮  其他')
  for (const row of rows) {
    const { 场景, 直连请求, 会话工具轮, ...rest } = row
    console.log(场景.padEnd(30, '　') + String(直连请求).padStart(6) + String(会话工具轮).padStart(10) +
      '  ' + Object.entries(rest).map(([k, v]) => k + '=' + v).join(' '))
  }
  console.log('不可观察：DSH 与适配器内部的网络请求、重试次数、真实首字延时与缓存命中（夹具日志中的 cacheReadTokens=8 为合成值）')
}

async function ask(page, text) {
  const entry = root(page).getByLabel('伴读问题')
  await entry.fill(text)
  await action(page, '发送问题').click()
}
const more = async (page, item) => {
  await action(page, '更多操作').click()
  await root(page).getByRole('menuitem', { name: item, exact: true }).click()
}

async function sidebar(page) {
  const collapsed = page.locator('[data-sidebar-collapsed]')
  const margin = page.locator('nav button[aria-label="Margin"]')
  const other = page.locator('nav button[aria-describedby]:not([aria-label="Margin"])').first()
  const leave = async () => { await other.click(); await expect(root(page)).toHaveCount(0) }
  const enter = async () => { await margin.click(); await expect(title(page)).toBeVisible() }
  const toggle = async () => page.keyboard.press('Control+Alt+b')
  await expect(collapsed).toHaveCount(1)
  await leave()
  await expect(collapsed).toHaveCount(0)
  await toggle()
  await expect(collapsed).toHaveCount(1)
  await enter()
  await expect(collapsed).toHaveCount(1)
  await toggle()
  await expect(collapsed).toHaveCount(0)
  await action(page, '书库').click()
  await action(page, '完成').click()
  await expect(collapsed).toHaveCount(0)
  await leave()
  await expect(collapsed).toHaveCount(1)
  await toggle()
  await enter()
  await expect(collapsed).toHaveCount(1)
  const option = async () => {
    await root(page).locator('button.mode').click()
    await root(page).getByLabel(/进入 Margin 时收起/).click()
    await action(page, '保存设置').click()
    await expect(root(page).locator('.sync')).toContainText('已保存')
  }
  await option()
  await leave()
  await enter()
  await expect(collapsed).toHaveCount(0)
  await option()
  await leave()
  await enter()
  await expect(collapsed).toHaveCount(1)
  console.log('PASS native sidebar: expanded, collapsed, manual override, re-entry and opt-out')
}

let saved, originalSession, practice
let host = await startHost(env, patch)
try {
  await openPanel(host, async page => {
    const guide = root(page).locator('.first-read')
    await expect(guide).toContainText('Q')
    await expect(action(page,'本篇智能伴读设置')).toContainText('关')
    await action(page,'跳过引导').click()
    await sidebar(page)
    await expect(guide).toHaveCount(0)
    await root(page).locator('button.mode').click()
    await root(page).getByLabel('快捷键方案').selectOption('classic')
    await action(page, '保存设置').click()
    await page.screenshot({ path: '.work/dsh-first.png' })
    await paste(page, heading, body, '弄清作者的主要观点，判断例子是否必要。')
    await linkSoThat(page, body)
    await nested(page, body, 'tarnished', sentence)
    await root(page).locator('.entry.sentence button[aria-label="编辑标注"]').click()
    await page.getByLabel('我的理解').fill('钟的用途发生变化')
    await action(page, '保存').click()
    await expect(root(page).locator('.sync')).toContainText('已保存')
    let before = measure(host, '基线（标注与编辑理解）', { direct: 0, turns: 0 }, { 会话: 0, 反馈: 0 })
    assert.equal(before.direct, 0, 'No model calls on annotation')
    assert.equal(before.turns, 0, 'No model calls on annotation')
    const replies = root(page).locator('.reply')
    // ① A plain question in the companion column: one direct request, no tool, no conversation.
    await root(page).locator('.rail-head button').nth(1).click()
    await ask(page, '我刚才标红的这句话有必要弄懂吗？')
    await replies.first().or(root(page).getByRole('alert')).first().waitFor({ timeout: 20_000 })
    assert.equal(await root(page).getByRole('alert').count(), 0, 'alert: ' + (await root(page).getByRole('alert').allInnerTexts()).join(' | '))
    await expect(replies).toHaveCount(1, { timeout: 20_000 })
    await expect(replies.first().locator('.excerpt')).toHaveText(sentence)
    await expect(replies.first().locator('.advice')).toContainText('先略过')
    await expect(action(page, '停止回答')).toHaveCount(0)
    assert.match(packet(host, '我刚才标红的这句话有必要弄懂吗？'), /follow=false .*sessions=0/u, packet(host, '我刚才标红的这句话有必要弄懂吗？'))
    const first = await exportFile(page)
    assert.equal(await binding(first.article.id), null, 'a plain question opens no conversation')
    assert.equal(first.feedback.length, 1)
    assert.equal(first.feedback[0].source, 'assistant')
    assert.equal(first.feedback[0].annotationId, first.reading.lastAnnotationId)
    before = measure(host, '右栏普通提问', before, { 会话: 0, 反馈: '+1', 绑定: 'null', 来源: 'assistant' })
    // ② Expanding a saved answer is free.
    await replies.first().getByRole('button', { name: '展开原答' }).click()
    await expect(replies.first().locator('.advice')).toContainText('回看时可以对照')
    await replies.first().getByRole('button', { name: '收起详解' }).click()
    before = measure(host, '只展开原答 / 收起详解', before, { 会话: 0, 反馈: 0 })
    // ③ A follow-up on that answer: direct again, with the earlier turn as material.
    await ask(page, '哪两个词是线索？')
    await expect(replies).toHaveCount(2, { timeout: 20_000 })
    await expect(replies.first().locator('.advice')).toContainText('for instance')
    await expect(action(page, '停止回答')).toHaveCount(0)
    assert.match(packet(host, '哪两个词是线索？'), /follow=true/u, packet(host, '哪两个词是线索？'))
    before = measure(host, '右栏追问', before, { 会话: 0, 反馈: '+1' })
    await root(page).locator('.reading-area').evaluate(el => { el.scrollTop = el.scrollHeight * .34 })
    await expect(root(page).locator('.percent')).not.toHaveText('0%')
    await expect(root(page).locator('.sync')).toContainText('已保存')
    saved = await exportFile(page)
    assert.equal(await binding(saved.article.id), null)
    assert.equal(saved.feedback.length, 2)
    assert.equal(saved.feedback[1].parentId, saved.feedback[0].id)
    assert.equal(saved.feedback[0].annotationId, saved.reading.lastAnnotationId)
    assert.ok(saved.feedback.every(f => f.source === 'assistant' && f.decision === 'reply'))
    assert.equal(saved.annotations[0].anchor.quote, 'so … that')
    assert.equal(saved.annotations[1].type, 'word')
    assert.equal(saved.annotations[2].type, 'sentence')
    assert.ok(saved.reading.progress > 0.2)
    await page.screenshot({ path: '.work/dsh-fixture.png' })
    // ④ The first complex task opens this article's conversation.
    await more(page, '完成阅读')
    await action(page, '直接完成').click()
    await expect(root(page).locator('dialog')).toHaveCount(0)
    await more(page, '阅读总结')
    await action(page, '快速总结').click()
    await action(page, '请 AI 总结').click()
    await expect(root(page).locator('.review-text')).toContainText('回看最后一段', { timeout: 20_000 })
    assert.ok(host.info().includes('checked station review with two direct replies as history'))
    await action(page, '返回文章').click()
    originalSession = await binding(saved.article.id)
    assert.ok(originalSession, 'the review created the conversation')
    const reviewed = await exportFile(page)
    assert.deepEqual(reviewed.reviews.map(r => [r.kind, r.source]), [['quick', 'tool']])
    assert.deepEqual(reviewed.feedback, saved.feedback)
    before = measure(host, '快速总结（复杂任务，首次建会话）', before, { 会话: '+1', 反馈: '总结 +1', 绑定: originalSession })
    practice = await runPractice(page, host, binding, originalSession)
    await action(page, '书库').click()
    await root(page).locator('.book-main').filter({ hasText: 'What the Tide' }).click()
    await action(page, '书库').click()
    const row = root(page).locator('.book-row').filter({ hasText: heading })
    await expect(row).toContainText('会话未归档')
    const unaffected = root(page).locator('.book-row').filter({ hasText: practice.book.article.title })
    await expect(unaffected).toContainText('会话未归档')
    await root(page).getByLabel(/归档文章时一并/).check()
    await row.getByRole('button', { name: '归档文章' }).click()
    // Articles with a conversation ask for confirmation first.
    const confirmArchive = root(page).getByRole('dialog', { name: '归档文章' })
    await expect(confirmArchive).toContainText(heading)
    await confirmArchive.getByRole('button', { name: '确认归档' }).click()
    await expect(row).toHaveCount(0)
    await action(page, '已归档').click()
    await expect(row).toContainText('会话已归档')
    await row.getByRole('button', { name: '恢复到书库' }).click()
    const confirmRestore = root(page).getByRole('dialog', { name: '恢复文章' })
    await expect(confirmRestore).toContainText(heading)
    await confirmRestore.getByRole('checkbox').check()
    await confirmRestore.getByRole('button', { name: '确认恢复' }).click()
    await expect(row).toHaveCount(0)
    await action(page, '阅读中').click()
    await expect(row).toContainText('会话未归档')
    await expect(unaffected).toContainText('会话未归档')
    await row.locator('.book-main').click()
    await expect(title(page)).toHaveText(heading)
    console.log('PASS native archive and unarchive in isolated DSH')
  }, { screenshot })
} finally { await host.stop() }

host = await startHost({ ...env, MARGIN_TEST_DETACH: '1' }, patch)
try {
  await openPanel(host, async page => {
    await expect(title(page)).toHaveText(heading)
    await expect(root(page).locator('.percent')).not.toHaveText('0%')
    const restart = await exportFile(page)
    assert.deepEqual(restart.feedback, saved.feedback)
    assert.deepEqual(restart.annotations, saved.annotations)
    assert.ok(Math.abs(restart.reading.progress - saved.reading.progress) < .06)
    await root(page).locator('.rail-head button').nth(1).click()
    await expect(root(page).locator('.reply')).toHaveCount(2)
    let before = measure(host, '重启后回看（无请求）', { direct: 0, turns: 0 }, { 会话: 0, 反馈: 0 })
    assert.equal(before.direct, 0)
    // ⑤ A slow direct answer: the article stays readable and a stop control appears.
    await ask(page, 'delay-check')
    await expect(action(page, '停止回答')).toHaveCount(1)
    await root(page).locator('.reading-area').evaluate(el => { el.scrollTop = 0 })
    await expect(root(page).locator('.percent')).toHaveText('0%')
    await drag(page, 0, 12)
    await root(page).getByLabel('伴读问题').fill('这是另一个选区的问题')
    await expect(root(page).locator('.reply')).toHaveCount(3, { timeout: 15_000 })
    await expect(root(page).locator('.subject-label')).toHaveText('选区')
    await expect(root(page).locator('.subject')).toContainText('Some objects')
    await expect(root(page).getByLabel('伴读问题')).toHaveValue('这是另一个选区的问题')
    await expect(action(page, '停止回答')).toHaveCount(0)
    before = measure(host, '右栏普通提问（慢答，期间继续阅读）', before, { 会话: 0, 反馈: '+1' })
    // ⑥ A stream that breaks halfway: the error says it was sent, nothing is written.
    await ask(page, 'offline-check')
    await expect(root(page).getByRole('alert')).toContainText('已发送但未完成，未写入', { timeout: 20_000 })
    assert.equal((await exportFile(page)).feedback.length, 3)
    before = measure(host, '直连中途断开', before, { 会话: 0, 反馈: '+0' })
    // ⑦ Asking about an annotation from the annotations column: a joint selection goes direct too.
    await root(page).locator('.rail-head button').first().click()
    await root(page).locator('.entry.phrase .excerpt').click()
    await root(page).locator('.entry.phrase').getByRole('button', { name: '问伴读' }).click()
    await ask(page, 'linked-check')
    await expect(root(page).locator('.reply')).toHaveCount(4, { timeout: 20_000 })
    await expect(root(page).locator('.reply .excerpt').first()).toHaveText('so … that')
    await expect(action(page, '停止回答')).toHaveCount(0)
    assert.match(packet(host, 'linked-check'), /follow=false fragments=2/u, packet(host, 'linked-check'))
    const linked = await exportFile(page)
    assert.equal(await binding(linked.article.id), originalSession, 'direct answers never touch the binding')
    assert.ok(host.info().includes('workspace registration removed'))
    assert.deepEqual(linked.feedback.at(-1).anchor, linked.annotations[0].anchor)
    assert.equal(linked.feedback.at(-1).annotationId, linked.annotations[0].id)
    assert.equal(linked.feedback.at(-1).source, 'assistant')
    before = measure(host, '标注栏「问伴读」（联合标注）', before, { 会话: 0, 反馈: '+1' })
    await action(page, '已完成 · 总结').click()
    await action(page, '写总结或重新复盘').click()
    await action(page, '快速总结').click()
    await action(page, '请 AI 总结').click()
    await expect(root(page).locator('.review-text')).toContainText('回看最后一段', { timeout: 20_000 })
    await action(page, '返回文章').click()
    assert.equal(await binding(linked.article.id), originalSession)
    assert.equal((await exportFile(page)).reviews.length, 2)
    before = measure(host, '重启后的车站复盘', before, { 会话: 0, 反馈: '总结 +1' })
    // An imported copy keeps the direct answers and asks again without a conversation.
    await loadFile(page, 'test.margin.json', JSON.stringify(saved), true)
    const restored = await exportFile(page)
    assert.notEqual(restored.article.id, saved.article.id)
    assert.deepEqual(restored.feedback, saved.feedback)
    assert.deepEqual(restored.annotations, saved.annotations)
    assert.equal(restored.article.text, body)
    assert.equal(await binding(restored.article.id), null)
    await root(page).locator('.rail-head button').nth(1).click()
    const parent = root(page).locator('.reply').first()
    await parent.getByRole('button', { name: /追问/ }).click()
    await ask(page, 'copy-follow')
    await expect(root(page).locator('.reply')).toHaveCount(3, { timeout: 20_000 })
    const copy = await exportFile(page)
    assert.equal(copy.feedback.at(-1).parentId, restored.feedback.at(-1).id)
    assert.equal(await binding(copy.article.id), null)
    assert.match(packet(host, 'copy-follow'), /follow=true/u)
    before = measure(host, '导入副本后追问', before, { 会话: 0, 反馈: '+1' })
    const raw = await readFile('examples/station.margin.json', 'utf8')
    await loadFile(page, 'station.margin.json', raw, true)
    await root(page).locator('.rail-head button').nth(1).click()
    await expect(root(page).locator('.reply .details')).toHaveCount(2)
    await root(page).locator('.reading-area').evaluate(el => { el.scrollTop = 0 })
    await expect(root(page).locator('.percent')).toHaveText('0%')
    await page.mouse.move(2, 2)
    await expect(root(page).locator('.sync')).toContainText('已保存')
    await root(page).screenshot({ path: '.work/companion.png' })
    const original = JSON.parse(raw)
    await root(page).locator('.reply .details').first().click()
    await expect(root(page).locator('.reply .advice').first()).toHaveText(original.feedback[1].message)
    assert.deepEqual((await exportFile(page)).feedback, original.feedback)
    await verifyRestart(page, host, practice, binding)
    // ⑧ After the restart the conversations still serve complex tasks with tools.
    await action(page, '已完成 · 总结').click()
    await action(page, '写总结或重新复盘').click()
    await action(page, '检查我的总结').click()
    await action(page, '请 AI 总结').click()
    await expect(root(page).locator('.review-text')).toContainText('亲手', { timeout: 20_000 })
    await action(page, '返回文章').click()
    assert.ok(host.info().includes('workspace reading sessions=2'), 'both conversations survived the restart')
    if (overlayMode) assert.ok(host.info().includes('tool margin_read'))
    measure(host, '重启后的复盘（复杂任务，复用会话）', { direct: before.direct, turns: before.turns }, { 会话: 0, 反馈: '总结 +1' })
    // A reconnection is explicit, retains notes, and is lazy even when the
    // previous chat still exists. Do not delete a host conversation.
    await root(page).locator('button.mode').click()
    await action(page, '重连伴读会话').click()
    await action(page, '保持原会话').click()
    assert.equal(await binding(practice.book.article.id), practice.secondSession)
    await action(page, '重连伴读会话').click()
    await action(page, '确认断开旧会话').click()
    await expect(root(page).locator('dialog')).toContainText('已断开旧会话')
    await action(page, '保存设置').click()
    await expect(root(page).locator('.sync')).toContainText('已保存')
    assert.equal(await binding(practice.book.article.id), null)
    assert.equal(await binding(linked.article.id), originalSession)
    assert.deepEqual((await exportFile(page)).feedback, practice.book.feedback)
    console.log('PASS explicit reconnect preserved notes, did not replace another binding or create a conversation')
    await loadFile(page, 'practice.margin.json', JSON.stringify(practice.book), true)
    const taskCopy = await exportFile(page)
    assert.deepEqual(taskCopy.reviews, practice.book.reviews)
    assert.deepEqual(taskCopy.task, practice.book.task)
    assert.notEqual(taskCopy.article.id, practice.book.article.id)
    assert.equal(await binding(taskCopy.article.id), null)
    assert.equal(direct(host), before.direct + 0, 'no plain request in this stretch')
    console.log('PASS DSH ' + (overlayMode ? 'overlay' : 'install') + ' → direct plain questions → review creates the conversation → practice → restart → delayed → broken → linked → JSON')
  }, { screenshot })
} finally { await host.stop() }
table()
