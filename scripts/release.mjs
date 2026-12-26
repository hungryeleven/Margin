import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const { version, name } = JSON.parse(await readFile('package.json', 'utf8'))
const folder = 'Margin-' + version
const target = resolve('artifacts')
const temp = await mkdtemp(resolve('.work/release-'))
const dir = join(temp, folder)
await mkdir(dir)
const tgz = name + '-' + version + '.tgz'
const zip = folder + '.zip'
for (const file of ['examples', 'LICENSE', 'licenses', 'THIRD_PARTY_NOTICES.md', 'docs', 'README.md', 'CHANGELOG.md',
  'ARCHITECTURE.md', 'AGENTS.md', 'PRD.md', 'ROADMAP.md', 'PROGRESS.md']) {
  await cp(file, join(dir, file), { recursive: true })
}
// The separate source archive has clickable file links. In the reader kit
// retain those paths as text, without suggesting tests are installed here.
for (const file of ['ARCHITECTURE.md', 'docs/数据格式.md', 'docs/RESEARCH.md']) {
  const path = join(dir, file)
  const body = await readFile(path, 'utf8')
  const local = /\[([^\]\n]+)\]\((?:\.\.\/)?((?:src|tests|scripts)(?:\/[^)]+)?|cordis\.patch\.yml)\)/gu
  await writeFile(path, body.replace(local, (_, label, source) =>
    label === source ? '`' + source + '`' : label + '（源码 `' + source + '`）'))
}
await cp('dist/Margin.html', join(dir, 'Margin.html'))
await cp(join(target, tgz), join(dir, 'dsh-margin.tgz'))
const cmd = (await readFile('scripts/Install-Margin.cmd', 'utf8')).replace(/\r?\n/g, '\r\n')
await writeFile(join(dir, 'Install-Margin.cmd'), cmd)
await cp('scripts/START-HERE.txt', join(dir, '先读我.txt'))
if (process.platform === 'win32') {
  // Windows tar can encode Chinese entry names in the local code page.
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$ErrorActionPreference = "Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
    '[IO.Compression.ZipFile]::CreateFromDirectory($env:MARGIN_DIR, $env:MARGIN_ZIP, [IO.Compression.CompressionLevel]::Optimal, $true, [Text.Encoding]::UTF8)'],
  { windowsHide: true, env: { ...process.env, MARGIN_DIR: dir, MARGIN_ZIP: join(temp, zip) } })
} else {
  execFileSync('zip', ['-qr', zip, folder], { cwd: temp })
}
await cp(join(temp, zip), join(target, zip))
const sums = []
for (const path of [zip, tgz]) sums.push(createHash('sha256').update(await readFile(join(target, path))).digest('hex') + '  ' + path)
await writeFile(join(target, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
console.log('Local release:', join(target, zip))
