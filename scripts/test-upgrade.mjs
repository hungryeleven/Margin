import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { command, isolatedEnv, openPanel, startHost } from './dsh-runtime.mjs'
import { action, exportFile, root, title } from '../tests/browser/actions.ts'

// First create a real v2 record on the released v0.1 plugin in a throwaway
// Web home. Re-open in v0.2, then re-install v0.1 against a pre-upgrade copy.
await mkdir('.work', { recursive: true })
const home = await mkdtemp(resolve('.work/upgrade-'))
const env = { ...isolatedEnv(home), MARGIN_TEST_LEGACY: '1' }
const old = resolve(process.argv[2] ?? 'artifacts/stable-0.1.0/dsh-margin-0.1.0.tgz')
const current = resolve(process.argv[3] ?? 'artifacts/dsh-margin-0.2.0.tgz')
const shelf = join(home, 'margin/library')
const before = join(home, 'before')
const patch = join(home, 'private.yml')
const fixture = await readFile('tests/dsh/fixture.yml', 'utf8')
const file = './' + relative(home, resolve('tests/dsh/fixture.js')).replaceAll('\\', '/')
await writeFile(patch, fixture.replace('./fixture.js', JSON.stringify(file)) +
  '\n- id: workspace-controller\n  config:\n    documentsDirectory: ' + JSON.stringify(join(home, 'documents')) + '\n')

async function install(pkg, version) {
  await command(['plugin', '--profile', 'web', 'add', pkg], env)
  const path = join(home, 'profiles/web/node_modules/dsh-margin/package.json')
  assert.equal(JSON.parse(await readFile(path, 'utf8')).version, version)
  console.log('Installed isolated DSH Web plugin ' + version)
}
async function run(settings, check) {
  const host = await startHost(settings, patch)
  try {
    await openPanel(host, async page => {
      await expect(title(page)).toHaveText('What the Tide Leaves Behind')
      assert.ok(!host.info().includes('calling margin_read'))
      await check(page)
    }, { screenshot: resolve('.work/upgrade-failure.png') })
  } finally { await host.stop() }
}
async function ask(page, count) {
  await root(page).locator('.rail-head button').filter({ hasText: '伴读' }).click()
  await root(page).getByLabel('伴读问题').fill('upgrade-check')
  await action(page, '发送问题').click()
  await expect(root(page).locator('.reply')).toHaveCount(count, { timeout: 20_000 })
  await expect(action(page, '停止回答')).toHaveCount(0)
  return exportFile(page)
}
let original
await install(old, '0.1.0')
await run(env, async page => {
  original = await ask(page, 1)
  assert.equal(original.version, 2)
  assert.equal(original.feedback[0].source, 'tool')
})
await cp(shelf, before, { recursive: true, force: false, errorOnExist: true })
const filename = original.article.id + '.json'
const filePath = join(shelf, filename)
const pre = await readFile(join(before, filename), 'utf8')
const sid = JSON.parse(pre).sessionId
assert.ok(sid)
console.log('PASS v0.1 native conversation and offline private snapshot')
await install(current, '0.2.0')
await run(env, async page => {
  const article = await exportFile(page)
  assert.equal(article.version, 3)
  assert.deepEqual(article.article, original.article)
  assert.deepEqual(article.annotations, original.annotations)
  assert.deepEqual(article.feedback, original.feedback)
  await action(page, '读到这里 · 第 3 段').click()
  await expect(root(page).locator('.sync')).toContainText('已保存')
  const next = await ask(page, 2)
  assert.deepEqual(next.feedback[0], original.feedback[0])
  assert.equal(next.feedback[1].source, 'tool')
  assert.ok(!JSON.stringify(next).includes(sid))
  assert.equal(JSON.parse(await readFile(filePath, 'utf8')).sessionId, sid)
  assert.equal(await readFile(filePath + '.pre-v3', 'utf8'), pre)
})
console.log('PASS v0.2 retained v0.1 session in its original location, annotations and pre-v3 bytes')
await install(old, '0.1.0')
const restored = join(home, 'restored')
await cp(before, restored, { recursive: true, force: false, errorOnExist: true })
await run({ ...env, MARGIN_LIBRARY_DIR: restored }, async page => {
  const article = await exportFile(page)
  assert.equal(article.version, 2)
  assert.deepEqual(article.annotations, original.annotations)
  assert.deepEqual(article.feedback, original.feedback)
  assert.equal(JSON.parse(await readFile(join(restored, filename), 'utf8')).sessionId, sid)
})
assert.equal((await readFile(join(before, filename), 'utf8')), pre)
assert.equal(JSON.parse(await readFile(filePath, 'utf8')).file.version, 3)
console.log('PASS rollback with preserved v0.1 shelf, retaining the v0.2 copy')
