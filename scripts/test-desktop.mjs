// Optional Windows smoke test. Owns an isolated Electron profile and DSH_HOME only.
import { _electron as electron, expect } from '@playwright/test'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { command, isolatedEnv } from './dsh-runtime.mjs'
import { action, linkSoThat, paste, root, title } from '../tests/browser/actions.ts'

if (!process.argv.includes('--visible')) throw Error('此测试将打开独立的 DSH 桌面窗口。确认后使用 --visible，测试结束时如有额外窗口，请用 Application → Exit 退出测试实例。')
const executablePath = join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
const base = await mkdtemp(join(tmpdir(), 'margin-desktop-'))
await mkdir('.work', { recursive: true })
const home = join(base, 'dsh')
const profile = join(home, 'profiles/desktop/package.json')
const userData = join(base, 'electron')
const env = { ...isolatedEnv(home), APPDATA: join(base, 'appdata'), HOME: base, USERPROFILE: base }
await mkdir(env.APPDATA, { recursive: true })
const plugin = resolve(process.argv.slice(2).find(x => x !== '--visible') || '.')
const proxy = process.env.HTTPS_PROXY
const args = ['--user-data-dir=' + userData, '--lang=zh-CN', '--no-first-run']
if (proxy && /^http:\/\/127\.0\.0\.1:\d+$/.test(proxy)) args.push('--proxy-server=' + proxy)

async function run(test) {
  const app = await electron.launch({ executablePath, args, env, timeout: 18_000 })
  try {
    const actual = await app.evaluate(({ app }) => app.getPath('userData'))
    assert.equal(resolve(actual), resolve(userData))
    await test(app)
  } finally {
    await app.close()
  }
}
await run(async () => {
  await expect.poll(() => existsSync(profile), { timeout: 18_000 }).toBeTruthy()
  await delay(1200)
})
console.log('Isolated Desktop profile initialized')
await command(['plugin', '--profile', 'desktop', 'add', plugin], env)
const installed = async () => JSON.parse(await readFile(profile, 'utf8')).dependencies?.['dsh-margin']
assert.ok(await installed())
console.log('Installed in temporary Desktop profile')
await run(async app => {
  let panel
  for (let i = 0; i < 65 && !panel; i++) {
    for (const page of app.windows()) {
      if (page.isClosed()) continue
      const button = page.getByText('Margin', { exact: true }).first()
      if (await button.isVisible().catch(() => false)) { panel = page; break }
      for (const label of ['继续', '开始使用', 'Continue', 'Get Started']) {
        const control = page.getByText(label, { exact: true }).first()
        if (await control.isVisible().catch(() => false)) {
          await control.click({ timeout: 1000 }).catch(() => {})
          break
        }
      }
    }
    if (!panel) await delay(300)
  }
  if (!panel) {
    for (const [i, page] of app.windows().entries()) {
      await page.screenshot({ path: join(base, 'window-' + i + '.png') }).catch(() => {})
    }
    throw Error('No Margin entry. Isolated diagnostic directory ' + base)
  }
  const page = panel
  page.setDefaultTimeout(10000)
  await page.keyboard.press('Escape')
  await page.getByText('Margin', { exact: true }).first().click()
  await expect(title(page)).toHaveText('What the Tide Leaves Behind', { timeout: 15_000 })
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) { if (w.isVisible()) w.setSize(1420, 900) }
  })
  await delay(300)
  const body = 'A brass bell was so tarnished that the painted flowers had almost disappeared.'
  await paste(page, 'Desktop smoke test', body)
  await linkSoThat(page, body)
  await expect(root(page).locator('.sync')).toContainText('已保存')
  await action(page, '书库').click()
  await expect(root(page).locator('.book-row')).toHaveCount(2)
  await root(page).locator('.book-main').filter({ hasText: 'What the Tide' }).click()
  await expect(title(page)).toHaveText('What the Tide Leaves Behind')
  await page.mouse.move(1, 1)
  await page.screenshot({ path: resolve('.work/desktop.png') })
  console.log('Desktop panel, paste, Ctrl double-click and local persistence OK')
})
await command(['plugin', '--profile', 'desktop', 'remove', 'dsh-margin'], env)
assert.ok(!(await installed()))
console.log('Removed from temporary Desktop profile')
