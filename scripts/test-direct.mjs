// Standalone DSH capability check. No Margin installation, real provider or browser.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isolatedEnv, startHost } from './dsh-runtime.mjs'

const root = resolve('.work/dsh-tests')
await mkdir(root, { recursive: true })
const home = await mkdtemp(join(root, 'direct-'))
const patch = join(home, 'probe.yml')
const plugin = relative(home, resolve('tests/dsh/direct.js')).replaceAll('\\', '/')
await writeFile(patch, `- id: agent-default-model
  config:
    provider: margin-fixture
    model: sample
- insert:
    - id: margin-direct-probe
      name: ${JSON.stringify(plugin)}
`)
const host = await startHost(isolatedEnv(home), patch, false)
try {
  for (let i = 0; i < 100; i++) {
    if (host.info().includes('[margin-test] direct ')) break
    await delay(100)
  }
  if (!host.info().includes('[margin-test] direct PASS')) throw Error('未通过无会话夹具验证')
} finally { await host.stop() }
