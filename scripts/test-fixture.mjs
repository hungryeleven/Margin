// Standalone check of tests/dsh/fixture.js inside the real DSH host, without the
// Margin plugin, a build, a real provider or a browser. It proves that a direct
// request (no tools, no session) passes the llm/stream hook to the fixture
// adapter and comes back exactly once, and that a conversation-shaped request
// does not reach the adapter.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isolatedEnv, startHost } from './dsh-runtime.mjs'

const root = resolve('.work/dsh-tests')
await mkdir(root, { recursive: true })
const home = await mkdtemp(join(root, 'fixture-'))
const patch = join(home, 'probe.yml')
const ref = file => JSON.stringify('./' + relative(home, resolve(file)).replaceAll('\\', '/'))
await writeFile(patch, `- id: session-title-llm
  disabled: true
- id: agent-default-model
  config:
    provider: margin-fixture
    model: sample
- insert:
    - id: margin-test-stream
      name: ${ref('tests/dsh/fixture.js')}
    - id: margin-fixture-probe
      name: ${ref('tests/dsh/probe.js')}
`)
const host = await startHost(isolatedEnv(home), patch, true)
try {
  for (let i = 0; i < 150; i++) {
    if (host.info().includes('[margin-test] fixture probe ')) break
    await delay(100)
  }
  const info = host.info()
  if (!info.includes('[margin-test] fixture probe PASS')) throw Error('未通过双路径夹具验证：' + (info.match(/fixture probe FAIL[^\n]*/)?.[0] ?? '探针未输出') + host.diagnostics())
  const calls = info.split('[margin-test] direct call').length - 1
  if (calls !== 1) throw Error('直连适配器应恰好调用 1 次，实际 ' + calls)
  console.log('PASS fixture: one direct call reached the adapter, the conversation-shaped request did not')
} finally { await host.stop() }
