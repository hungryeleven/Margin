import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const out = resolve('artifacts')
await mkdir(out, { recursive: true })
await mkdir('.work', { recursive: true })
const staging = await mkdtemp(resolve('.work/plugin-'))
for (const path of pkg.files) await cp(path, join(staging, path), { recursive: true })
delete pkg.devDependencies
delete pkg.scripts
await writeFile(join(staging, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
const output = execFileSync(process.execPath,
  [process.env.npm_execpath, 'pack', '--json', '--ignore-scripts', '--pack-destination', out],
  { cwd: staging, encoding: 'utf8', windowsHide: true })
const [packed] = JSON.parse(output)
console.log(packed.filename, 'files:', packed.entryCount, 'bytes:', packed.size)
