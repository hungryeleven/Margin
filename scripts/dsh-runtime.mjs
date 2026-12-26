import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { setTimeout as delay } from 'node:timers/promises'

/** Mirror the bundled Windows dsh.cmd to retain a handle on our own Web process. */
function launch(args, env) {
  const root = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness')
  const cli = ['app', 'app.asar'].map(dir => join(root, 'resources', dir, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')).find(existsSync)
  if (process.platform === 'win32' && cli && !process.env.MARGIN_DSH_BIN) {
    return spawn(join(root, 'DeepSeek Harness.exe'), ['--expose-internals', cli, ...args], {
      windowsHide: true, env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    })
  }
  const bin = process.env.MARGIN_DSH_BIN ?? 'dsh'
  if (bin.endsWith('.js')) return spawn(process.execPath, [bin, ...args], { env, windowsHide: true })
  return spawn(bin, args, { env, windowsHide: true })
}
export function isolatedEnv(home) {
  const keep = /^(systemroot|temp|tmp|userprofile|path|localappdata|appdata|comspec|pathext|homedrive|homepath|programfiles|computername|username|home|lang|http_proxy|https_proxy|all_proxy|no_proxy|node_use_env_proxy)$/i
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.test(k))),
    DSH_HOME: home, DSH_AGENTS_HOME: join(home, 'empty-agents'), MARGIN_TEST_HOME: home,
  }
}
function scrub(line) {
  return line.replace(/https?:\/\/\S+/g, '[local launch URL]').replace(/[\w-]{36,}/g, '[id]')
}
export async function command(args, env) {
  const child = launch(args, env)
  let log = ''
  child.stdout.on('data', data => { log += data })
  child.stderr.on('data', data => { log += data })
  return new Promise((ok, fail) => {
    child.once('error', fail)
    child.once('close', code => {
      if (code === 0) ok(log.trim())
      else fail(Error('dsh ' + args[0] + ' failed: ' + scrub(log).slice(-1300)))
    })
  })
}
export async function startHost(env, patch, fixture = true) {
  const child = launch(['web', '--patch', patch, '--host', '127.0.0.1', '--no-open', '--port', '0'], env)
  let info = '', issues = ''
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = new Promise(ok => child.once('close', ok))
    child.kill('SIGTERM')
    await Promise.race([closed, delay(4000, null, { ref: false })])
  }
  try {
    const url = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('DSH Web 启动超时。' + scrub(issues).slice(0, 600))), 35_000)
      child.once('error', fail)
      child.once('close', () => { clearTimeout(timer); fail(Error('DSH Web 未启动。' + scrub(issues).slice(0, 1100))) })
      child.stderr.on('data', chunk => { issues += chunk })
      child.stdout.on('data', chunk => {
        info += chunk
        for (const line of String(chunk).split(/\r?\n/)) if (line.startsWith('[margin-test]')) console.log(line)
        // Use the private, one-time entry supplied by our own local DSH process in memory only.
        const entry = info.match(/https?:\/\/127\.0\.0\.1:\d+[^\s]*[\r\n]/)?.[0].trim()
        if (entry && (!fixture || info.includes('[margin-test] stream ready'))) { clearTimeout(timer); ok(entry) }
      })
    })
    return { url, stop, info: () => info, diagnostics: () => fixture ? scrub(issues).slice(-1400) : '' }
  } catch (err) { await stop(); throw err }
}

export async function openPanel(host, run, { screenshot, fixture = true } = {}) {
  const browser = await chromium.launch({ channel: process.env.MARGIN_BROWSER || 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1610, height: 986 }, locale: 'zh-CN' })
  page.setDefaultTimeout(12_000)
  const failures = []
  page.on('pageerror', e => failures.push(scrub(e.message).slice(0, 160)))
  try {
    await page.goto(host.url, { waitUntil: 'domcontentloaded' })
    const preview = page.getByText('预览版说明', { exact: true })
    const welcome = page.getByText('开始使用', { exact: true })
    let dismissed = false
    await page.addLocatorHandler(preview, () => page.getByText('继续', { exact: true }).first().click())
    await page.addLocatorHandler(welcome, async () => {
      if (fixture) console.log('[margin-test] dismissing startup dialog')
      await page.keyboard.press('Escape')
      dismissed = true
    })
    const entry = page.locator('nav button[aria-label="Margin"]')
    await entry.click({ trial: true })
    // Let logged-out host restoration and the first-run dialog finish before entering.
    // An Escape intended for the dialog can otherwise also leave a global panel.
    if (fixture && !dismissed) await welcome.waitFor({ timeout: 15_000 }).catch(() => {})
    await entry.click()
    await page.locator('.mg-root .headline h1').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.locator('.mg-root .wordmark').click({ trial: true })
    await run(page)
    if (failures.length) throw Error('Page errors: ' + failures.join(', '))
  } catch (error) {
    if (fixture) console.error(host.diagnostics())
    if (fixture && screenshot) await page.screenshot({ path: screenshot }).catch(() => {})
    if (failures.length) console.error(failures)
    throw Error(scrub(error.message).slice(0, 1350))
  } finally { await browser.close() }
}
