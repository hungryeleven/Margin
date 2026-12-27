// Node 24. Production React, in-memory instrumentation only. No user profile or model.
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { annotate, createFile } from '../src/core/model.ts'
import { anchorAt } from '../src/core/text.ts'
import { action, screenPoints } from '../tests/browser/actions.ts'

const bundle = await build({
  entryPoints: ['src/client/standalone.tsx'], write: false, bundle: true, minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, target: 'chrome120',
  loader: { '.txt': 'text', '.css': 'text', '.woff2': 'dataurl' },
  plugins: [{ name: 'measure-paper', setup(api) {
    api.onLoad({ filter: /Paper\.tsx$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8')
      const contents = source.replace('const { byId, parts, comments }', 'const started = performance.now(); const { byId, parts, comments }')
        .replace('splitLayers(lines, items)', "window.timeSplit(() => splitLayers(lines, items))")
        .replace('return <div className={\'prose\'', 'const result = <div className={\'prose\'')
        .replace(/<\/div>\s*}\)\s*interface MenuProps/, '</div>; window.cost.paper += performance.now()-started; return result\n})\ninterface MenuProps')
      if (!contents.includes('return result\n})') || !contents.includes('window.timeSplit')) throw Error('检查 Paper 计时点')
      return { contents, loader: 'tsx' }
    })
  }}],
})
function sample(lines, count) {
  const text = Array(lines).fill('One evening a boat came back to the old pier. '.repeat(8)).join('\n\n')
  let doc = createFile('Pier', text)
  const positions = [...text.matchAll(/boat|pier/g)]
  for (let i = 0; i < count; i++) {
    const at = positions[Math.floor(i * positions.length / count)].index
    doc = annotate(doc, anchorAt(text, at, at + 4), 'word')
  }
  return doc
}

async function measure(browser, lines, count, rail) {
  const page = await browser.newPage({ viewport: { width: 1680, height: 950 } })
  const doc = sample(lines, count)
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html',
    body: '<style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}</style><div id="root"></div>' }))
  page.on('pageerror', error => console.error(error.message))
  page.setDefaultTimeout(7000)
  await page.goto('https://margin.invalid/')
  await page.evaluate(({ count, rail, lines }) => {
    if (!rail) localStorage.setItem('margin.v1.rail', 'closed')
    const stats = window.stats = {}
    window.cost = { paper: 0, split: 0 }
    window.timeSplit = fn => {
      const t = performance.now(), data = fn()
      window.cost.split += performance.now() - t
      return data
    }
    // From actual event dispatch through the first rendering opportunity with visible DOM.
    function start(name, selector, check) {
      const t = performance.now()
      window.cost = { paper: 0, split: 0 }
      if (name === 'highlight') window.keyTime = t
      function tick() {
        const el = document.querySelector(selector)
        if (!el || !check(el) || !el.getBoundingClientRect().width) return requestAnimationFrame(tick)
        setTimeout(() => {
          stats[name] = performance.now() - t
          stats[name + 'Paper'] = window.cost.paper
          stats[name + 'Split'] = window.cost.split
        }, 0)
      }
      requestAnimationFrame(tick)
    }
    addEventListener('click', e => {
      if (e.target.closest('button')?.textContent.includes('恢复并阅读'))
        start('open', '[data-line="0"]', () => document.querySelector('h1')?.innerText === 'Pier' &&
          document.querySelectorAll('[data-line]').length === lines)
    }, true)
    addEventListener('mouseup', e => {
      if (e.detail === 2) start('menu', '.bubble', el => el.getAttribute('aria-label') === '划词标注')
    }, true)
    addEventListener('keydown', e => {
      if (e.key === '1') start('highlight', '[data-line="' + (lines - 1) + '"] mark.lit', el => el.innerText === 'evening')
    }, true)
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (record, ...rest) {
      if (window.keyTime && record.file?.article.title === 'Pier' && record.file.annotations.length === count + 1)
        this.transaction.addEventListener('complete', () => { stats.saved ??= performance.now() - window.keyTime })
      return put.call(this, record, ...rest)
    }
  }, { count, rail, lines })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.locator('.headline').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await action(page, '导入文章').click()
  await page.locator('input[type=file]').setInputFiles({ name: 'pier.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) })
  await action(page, '恢复并阅读').click()
  await page.waitForFunction(() => window.stats.open)
  if (await page.locator('.rail').count() !== Number(rail)) throw Error('页边栏状态不符')
  await page.locator('.reading-area').evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.waitForFunction(() => document.querySelector('.percent').textContent === '100%')
  const at = doc.article.text.lastIndexOf('evening')
  const [p] = await screenPoints(page, at + 1, at + 2)
  await page.mouse.dblclick(p.x, p.y)
  await page.waitForFunction(() => window.stats.menu)
  await page.keyboard.press('1')
  await page.waitForFunction(() => window.stats.highlight && window.stats.saved)
  const stats = await page.evaluate(() => window.stats)
  await page.close()
  return stats
}

const browser = await chromium.launch({ channel: process.env.MARGIN_BROWSER || 'chrome' })
try {
  console.log(process.version, process.platform, browser.version(), '1680×950, ms, min–max')
  for (const [lines, count, rail] of [[16, 5, true], [16, 160, true], [1200, 5, true], [1200, 1200, true], [1200, 1200, false]]) {
    const runs = []
    for (let i = 0; i < 3; i++) runs.push(await measure(browser, lines, count, rail))
    console.log(lines, count, rail, Object.fromEntries(Object.keys(runs[0]).map(key => {
      const values = runs.map(row => row[key])
      return [key, [Math.min(...values), Math.max(...values)].map(n => n.toFixed(1)).join('–')]
    })))
  }
} finally { await browser.close() }
