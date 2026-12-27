import { readFile, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// The overlay is temporary. No install, profile edits or model configuration are required.
export async function overlay(file, plugin, options = {}) {
  const ref = path => {
    const rel = relative(dirname(file), resolve(path)).replaceAll('\\', '/')
    if (rel.includes(':')) throw Error('请把插件与临时补丁放在同一个盘符下。')
    return JSON.stringify('./' + rel)
  }
  const bundle = await readFile(resolve(plugin, 'cordis.patch.yml'), 'utf8')
  let yaml = bundle.replace('name: dsh-margin/tutor', 'name: ' + JSON.stringify(pathToFileURL(resolve(plugin, 'dist/tutor.js')).href))
    .replace('name: dsh-margin', 'name: ' + ref(resolve(plugin, 'dist/host.js')))
  if (options.test) {
    // Keep optional background title generation out of both fixture and live acceptance.
    yaml += '\n- id: session-title-llm\n  disabled: true\n'
    yaml += '- insert:\n    - id: margin-acceptance-observer\n      name: ' + ref('tests/dsh/observe.js') + '\n'
    if (options.test === 'fixture') {
      // Pin the default model to the local fixture adapter before it loads: a
      // direct request must never reach a real provider from an isolated test.
      yaml += '- id: agent-default-model\n  config:\n    provider: margin-fixture\n    model: sample\n'
      yaml += '- insert:\n    - id: margin-test-stream\n      name: ' + ref('tests/dsh/fixture.js') + '\n'
    }
    if (options.test === 'live') yaml += '- id: llm-retry\n  disabled: true\n'
  }
  if (options.desktopAccount) {
    yaml += '\n- id: agent-default-model\n  config:\n    provider: deepseek-account\n    model: deepseek-flash\n'
  }
  await writeFile(file, yaml)
}
