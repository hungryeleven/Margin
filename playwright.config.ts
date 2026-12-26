import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser',
  timeout: 35_000, workers: 1, retries: 0,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    channel: process.env.MARGIN_BROWSER || 'chrome',
    viewport: { width: 1360, height: 920 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
