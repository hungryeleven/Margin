import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { action, doubleWord, root, title } from '../tests/browser/actions.ts'

await mkdir('docs/images', { recursive: true })
const browser = await chromium.launch({ channel: process.env.MARGIN_BROWSER || 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  await page.goto(pathToFileURL(resolve(process.env.MARGIN_HTML || 'dist/Margin.html')).href)
  await title(page).waitFor()
  await page.evaluate(() => document.fonts.ready)
  const shot = async name => {
    await page.mouse.move(2, 2)
    await page.screenshot({ animations: 'disabled', path: 'docs/images/' + name + '.png' })
  }
  await shot('reader')
  await action(page,'跳过引导').click()
  const paragraph = root(page).locator('[data-line="2"]')
  const start = Number(await paragraph.getAttribute('data-start'))
  const text = await paragraph.textContent()
  await doubleWord(page, start + text.indexOf('so slowly'))
  await doubleWord(page, start + text.indexOf('that') + 1, true)
  await shot('selection')
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await page.keyboard.press('Escape')
  await action(page, '排版与主题').click()
  await action(page, '深色').click()
  await page.keyboard.press('Escape')
  await shot('night')
  await action(page, '排版与主题').click()
  await action(page, '恢复默认外观').click()
  await page.keyboard.press('Escape')
  await action(page, '书库').click()
  await action(page, '添加逐题练习').click()
  await action(page, '选择 C').waitFor()
  await shot('task-tabs')
  await page.setViewportSize({ width: 2048, height: 1100 })
  await root(page).locator('.independent').waitFor()
  await action(page,'选择 C').click()
  const source = await root(page).locator('[data-line="0"]').textContent()
  const volunteers = source.indexOf('volunteers') + 2
  await doubleWord(page,volunteers)
  await page.keyboard.press('e')
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await action(page,'关闭提示').click()
  await root(page).locator('mark').first().click()
  await root(page).locator('.sync').filter({ hasText: '已保存' }).waitFor()
  await shot('labels')
  await page.keyboard.press('Escape')
  await shot('task')
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.waitForFunction(() => document.querySelector('.mg-root').clientWidth > 2400)
  await page.screenshot({ animations: 'disabled', path: '.work/task-large.png' })
  await page.setViewportSize({ width: 946, height: 680 })
  await page.waitForFunction(() => document.querySelector('.mg-root').clientWidth < 960)
  await page.screenshot({ animations: 'disabled', path: '.work/task-smaller.png' })
  await page.setViewportSize({ width: 460, height: 678 })
  await action(page, '显示页边栏').click()
  await action(page, '选择 D').waitFor()
  await page.screenshot({ animations: 'disabled', path: '.work/task-compact.png' })
  await action(page, '编辑练习题').click()
  await page.screenshot({ animations: 'disabled', path: '.work/edit-compact.png' })
  await action(page, '取消').click()
  await page.setViewportSize({ width: 1440, height: 960 })
  const add = async (name, body, group, words) => {
    await action(page, '导入文章').click()
    await page.getByLabel('文章标题').fill(name)
    await page.getByLabel('英文正文').fill(body)
    await page.getByText('分组与标签', { exact: true }).click()
    await page.getByLabel('来源分组').fill(group)
    await action(page, '导入并打开').click()
    await root(page).locator('.headline h1').filter({ hasText: name }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    for (const word of words) {
      await doubleWord(page, body.indexOf(word) + 1)
      await page.keyboard.press('1')
    }
  }
  await add('A Path Along the Shore',
    'The tide receded before dawn, leaving a narrow strip of sand between the boats and the wall. It was the first time we had seen the old steps.\n\n' +
    'As we followed the path, the sound of traffic receded into the distance. All we could hear now was a soft tapping under the pier.',
    '大学英语教材 / Unit 1 / Text A', ['receded before', 'receded into'])
  await action(page, '展开词义').click()
  await shot('dictionary')
  await add('The Water at Our Feet',
    'How long would it take for the water to recede? The question mattered more to the bus driver than to the visitors who stood taking pictures.',
    '四级练习 / 原创模拟', ['recede'])
  await action(page, '书库').click()
  await root(page).locator('.book-main').first().waitFor()
  await shot('library')
  await action(page, '词汇本').click()
  await page.getByRole('checkbox', { name: '四级词表' }).check()
  await page.getByRole('checkbox', { name: '六级词表' }).check()
  await page.getByLabel('词条来源').selectOption('both')
  await action(page, '展开词条 recede').click()
  await shot('vocabulary')
  await page.setViewportSize({ width: 460, height: 678 })
  await page.screenshot({ animations: 'disabled', path: '.work/words-compact.png' })
} finally { await browser.close() }
