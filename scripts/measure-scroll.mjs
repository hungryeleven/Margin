import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { paste } from '../tests/browser/actions.ts'

const browser = await chromium.launch({ channel: process.env.MARGIN_BROWSER || 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put, stringify = JSON.stringify
    const stats = window.stats = { writes: 0, pending: 0, peak: 0, fullSerializations: 0, scrolls: 0, statusChanges: 0 }
    IDBObjectStore.prototype.put = function (...args) {
      stats.writes++
      stats.peak = Math.max(stats.peak, ++stats.pending)
      this.transaction.addEventListener('complete', () => { stats.pending-- })
      return put.apply(this, args)
    }
    JSON.stringify = function (...args) {
      if (args[0]?.article?.text?.length > 100000) stats.fullSerializations++
      return stringify.apply(this, args)
    }
  })
  await page.goto(pathToFileURL(resolve(process.argv[2] || 'dist/Margin.html')).href)
  await page.locator('.headline h1').waitFor()
  const body = ('Every day we watched the birds return to the old station by the sea. '.repeat(5) + '\n\n').repeat(1200).trim()
  await paste(page, 'Scrolling measurement', body)
  const scrolling = await page.evaluate(async () => {
    const el = document.querySelector('.reading-area')
    const status = document.querySelector('.sync')
    const stats = window.stats
    for (const key of Object.keys(stats)) stats[key] = 0
    const observer = new MutationObserver(() => { stats.statusChanges++ })
    observer.observe(status, { childList: true, subtree: true, characterData: true })
    el.addEventListener('scroll', () => { stats.scrolls++ })
    const t0 = performance.now()
    await new Promise(done => {
      const update = time => {
        const f = Math.max(0, Math.min(1, (time - t0) / 5000))
        el.scrollTop = f * (el.scrollHeight - el.clientHeight) * .70
        if (f < 1) requestAnimationFrame(update)
        else done()
      }
      requestAnimationFrame(update)
    })
    return { ...stats }
  })
  await page.waitForTimeout(1700)
  const settled = await page.evaluate(() => ({ ...window.stats, progress: document.querySelector('.percent').textContent }))
  console.log(JSON.stringify({ units: body.length, scrolling, settled }))
} finally { await browser.close() }
