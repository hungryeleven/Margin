// Optional maintainer step. Packs a verified local ECDICT copy into the two
// offline dictionaries. Never fetches anything: a missing source or one that
// fails the fixed checksum stops the run. Output is deterministic.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { ecdictKey, ecdictLightRank, encodeEcdict } from '../src/core/ecdict.ts'

export const ECDICT_COMMIT = '39cfb9672c0906b63569e0453c2e6abfb9ab182a'
export const ECDICT_SHA256 = 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc'
export const ECDICT_SOURCE = 'https://github.com/skywind3000/ECDICT'
export const ECDICT_LICENSE = `MIT License

Copyright (c) 2025 Linwei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`
/** The only columns that reach the containers. Ranks and tags select the light tier. */
export const COLUMNS = ['word', 'phonetic', 'translation', 'pos']

/** RFC 4180 records including the header: quoted commas, doubled quotes and line breaks survive. */
export function* parseCsv(text) {
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else field += c
      continue
    }
    if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      yield row
      row = []; field = ''
    } else field += c
  }
  if (field || row.length) { row.push(field); yield row }
}

/** gzip with a fixed header (no name, no time, unknown OS) so equal text packs to equal bytes everywhere. */
export function gzip(bytes) {
  const packed = gzipSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 9 })
  packed[9] = 255
  return new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength)
}

const ranked = n => Number.isInteger(n) && n >= 1 && n <= ecdictLightRank

export function readList(text) {
  return new Set(text.replace(/^\uFEFF/u, '').trim().split(/\s+/).map(ecdictKey).filter(Boolean))
}

/**
 * Turns CSV text into both lists with unique ascending keys. Only the four
 * kept columns survive. An entry without a Chinese gloss is skipped: it can
 * answer nothing and would only add weight.
 * @param lists folded CET words from the bundled cet4 and cet6 lists
 */
export function buildLists(csv, lists, rank = ecdictLightRank) {
  const cetWords = new Set(lists)
  const lightWords = new Set(lists)
  const inRank = n => Number.isInteger(n) && n >= 1 && n <= rank
  const all = new Map()
  const report = { rows: 0, skippedEmptyTranslation: 0, skippedEmptyWord: 0, duplicates: 0, cet: 0, bnc: 0, frq: 0,
    lightUnion: lightWords.size, lightCandidates: 0, lightSkippedEmptyTranslation: 0 }
  let header
  for (const row of parseCsv(csv)) {
    if (!header) { header = row; continue }
    if (row.length < header.length || !row.some(Boolean)) continue
    report.rows++
    const record = Object.fromEntries(header.map((name, i) => [name, row[i] ?? '']))
    const word = record.word.trim(), key = ecdictKey(word)
    if (!key) { report.skippedEmptyWord++; continue }
    if (inRank(Number(record.bnc))) report.bnc++
    if (inRank(Number(record.frq))) report.frq++
    if (cetWords.has(key)) report.cet++
    if (inRank(Number(record.bnc)) || inRank(Number(record.frq))) lightWords.add(key)
    // The source escapes line breaks between parts of speech as a literal \n.
    const translation = record.translation.replace(/\\n/g, '\n').trim()
    const light = lightWords.has(key)
    if (!translation) {
      report.skippedEmptyTranslation++
      if (light) report.lightSkippedEmptyTranslation++
      continue
    }
    if (light) report.lightCandidates++
    const entry = { word, phonetic: record.phonetic.trim(), pos: record.pos.trim(), translation }
    const old = all.get(key)
    if (!old) { all.set(key, entry); continue }
    // Case folding merged two spellings: keep the one written in lower case.
    report.duplicates++
    if (old.word !== key && word === key) all.set(key, entry)
  }
  const byKey = [...all].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  report.lightUnion = lightWords.size
  return {
    entries: byKey.map(([, entry]) => entry),
    light: byKey.filter(([key]) => lightWords.has(key)).map(([, entry]) => entry),
    keys: byKey.map(([key]) => key),
    report,
  }
}

export async function buildTier(entries, tier, sourceSha, chunkEntries) {
  const { bytes, chunks, rawBytes } = await encodeEcdict(entries, {
    tier, sha256: sourceSha, compress: gzip, ...(chunkEntries ? { chunkEntries } : {}),
  })
  return { bytes, chunks, rawBytes, entries: entries.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

export function notice({ date, full, light, report, chunkEntries }) {
  const row = (name, built) => `| ${name} | ${built.entries} | ${built.chunks} | ${built.rawBytes} | ${built.bytes.length} | ${built.sha256} |`
  return `# 离线词典数据说明

本目录的 \`.bin\` 文件由 ECDICT 词典数据生成，供 Margin 离线查词。

- 来源：[skywind3000/ECDICT](${ECDICT_SOURCE}) 基础版 \`ecdict.csv\`，固定提交 \`${ECDICT_COMMIT}\`。
- 源文件 SHA-256：\`${ECDICT_SHA256}\`。脚本 \`scripts/prepare-ecdict.mjs\` 只接受校验一致的本地副本，不联网获取。
- 生成日期：${date}。
- 保留列：${COLUMNS.join('、')}。tag、bnc、frq 只用于选取轻量层；exchange、definition、collins、oxford、detail、audio 不进入产物。
- 词头经 trim 和大小写折叠后排序且唯一；运行时只做精确匹配，不做词形还原，考试标签不读取本数据。释义中的字面 \\n 转为换行。
- 空释义词条跳过：完整层 ${report.skippedEmptyTranslation} 条，轻量层 ${report.lightSkippedEmptyTranslation} 条。折叠冲突 ${report.duplicates} 条。
- 轻量层 = 内置 cet4、cet6 词表 ∪ bnc 排名 1–${ecdictLightRank} ∪ frq 排名 1–${ecdictLightRank}，并集 ${report.lightUnion} 个词头，其中有释义的 ${report.lightCandidates} 条。
- 容器：64 字节头部（含来源 SHA-256）+ 每块一个锚点 + 块表 + 每块 ${chunkEntries} 条的 gzip 块。同输入同字节。

| 文件 | 词条 | 块数 | 明文 TSV 字节 | 文件字节 | SHA-256 |
| --- | ---: | ---: | ---: | ---: | --- |
${row('ecdict-full.bin', full)}
${row('ecdict-light.bin', light)}

## 许可

ECDICT 以 MIT 许可发布，全文如下。

\`\`\`text
${ECDICT_LICENSE.trimEnd()}
\`\`\`
`
}

export async function main(argv = process.argv.slice(2)) {
  const option = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv[i + 1] }
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/u, '')
  const csvPath = option('--csv', root + '/.work/ecdict.csv')
  const out = option('--out', root + '/resources/dictionary/')
  const chunkEntries = Number(option('--chunk', 1500))
  const csv = await readFile(csvPath)
  const sourceSha = createHash('sha256').update(csv).digest('hex')
  if (sourceSha !== ECDICT_SHA256) throw new Error('ECDICT 源文件校验不符，已停止：' + sourceSha)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(csv)
  const lists = new Set()
  for (const name of ['cet4', 'cet6']) for (const word of readList(await readFile(root + '/src/client/data/' + name + '.txt', 'utf8'))) lists.add(word)
  const started = performance.now()
  const { entries, light, report } = buildLists(text, lists)
  const shaBytes = Uint8Array.from(sourceSha.match(/../g), h => parseInt(h, 16))
  const [full, builtLight] = [await buildTier(entries, 'full', shaBytes, chunkEntries), await buildTier(light, 'light', shaBytes, chunkEntries)]
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'ecdict-full.bin'), full.bytes)
  await writeFile(join(out, 'ecdict-light.bin'), builtLight.bytes)
  await writeFile(join(out, 'NOTICE.md'), notice({ date: new Date().toISOString().slice(0, 10), full, light: builtLight, report, chunkEntries }))
  const summary = { source: { path: csvPath, bytes: csv.length, sha256: sourceSha }, ...report, chunkEntries,
    seconds: +((performance.now() - started) / 1000).toFixed(1),
    full: { entries: full.entries, chunks: full.chunks, rawBytes: full.rawBytes, bytes: full.bytes.length, sha256: full.sha256 },
    light: { entries: builtLight.entries, chunks: builtLight.chunks, rawBytes: builtLight.rawBytes, bytes: builtLight.bytes.length, sha256: builtLight.sha256 } }
  console.log(JSON.stringify(summary, null, 2))
  return summary
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
}
