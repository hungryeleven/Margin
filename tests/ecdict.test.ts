import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { EcdictFormatError, EcdictIndex, ecdictHeaderSize, ecdictKey, memorySource, type EcdictCodec, type EcdictSource, type EcdictEntry } from '../src/core/ecdict.ts'

// The maintainer script is plain JavaScript; load it without a static import.
type Prepare = {
  parseCsv(text: string): Generator<string[]>
  gzip(bytes: Uint8Array): Uint8Array
  readList(text: string): Set<string>
  buildLists(csv: string, lists: Set<string>, rank?: number): { entries: EcdictEntry[]; light: EcdictEntry[]; keys: string[]; report: Record<string, number> }
  buildTier(entries: EcdictEntry[], tier: 'light' | 'full', sha: Uint8Array, chunkEntries: number): Promise<{ bytes: Uint8Array; chunks: number }>
  ECDICT_SHA256: string
}
const prepare: Prepare = await import(new URL('../scripts/prepare-ecdict.mjs', import.meta.url).href)

const codec: EcdictCodec = { decompress: async bytes => new Uint8Array(gunzipSync(bytes)) }
const sha = new Uint8Array(createHash('sha256').update('sample').digest())
const header = 'word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange,detail,audio\n'

function counting(source: EcdictSource) {
  const log: [number, number][] = []
  return {
    log,
    source: { size: () => source.size(), read: async (start: number, end: number) => { log.push([start, end]); return source.read(start, end) } } as EcdictSource,
  }
}

// Thirteen ECDICT columns; the helper quotes only what the format requires.
const row = (cells: string[]) => cells.map(c => /["",\n\r]/u.test(c) ? '"' + c.replaceAll('"', '""') + '"' : c).join(',')
const line = (word: string, phonetic: string, translation: string, bnc = '0', frq = '0') =>
  row([word, phonetic, '', translation, '', '', '', '', bnc, frq, '', '', ''])
const sample = header + [
  line('apple', 'ˈæpl', 'n. 苹果\n[计] Apple 公司', '100', '50'),
  line('apple pie', '', 'a "quoted" pie with, commas\nsecond line', '20001'),
  line('April', 'ˈeɪprəl', 'n. 四月', '20000'),
  line('banana', 'bəˈnɑːnə', 'n. 香蕉', '20001', '20000'),
  line('empty', '', ''),
  line('  Grapes  ', 'greɪps', 'n. 葡萄'),
  line('Polish', 'ˈpɒlɪʃ', 'a. 波兰的'),
  line('polish', 'ˈpɒlɪʃ', 'a. 波兰的'),
  line('Zebra', 'ˈzebrə', 'n. 斑马\tstriped'),
  line('😊', '', 'emoji 词头\\n"引号"'),
  line('café', 'kæˈfeɪ', 'n. 咖啡馆'),
  line('zebra without rank', 'ˈziːbrə', 'n. 无排名', '5', '5'),
].join('\n') + '\n'

const lists = new Set(['grapes', 'zebra without rank'])
const built = prepare.buildLists(sample, lists)
// UTF-16 order: ASCII first, "café" after "banana", the emoji last.
assert.deepEqual(built.keys, ['apple', 'apple pie', 'april', 'banana', 'café', 'grapes', 'polish', 'zebra', 'zebra without rank', '😊'])

async function container(chunkEntries = 4) {
  const { bytes, chunks } = await prepare.buildTier(built.entries, 'full', sha, chunkEntries)
  const tracked = counting(memorySource(bytes))
  return { bytes, chunks, tracked, index: await EcdictIndex.open(tracked.source, codec) }
}

test('synthetic CSV packs through the same functions deterministically and keeps every field intact', async () => {
  const first = await prepare.buildTier(built.entries, 'full', sha, 4)
  const again = await prepare.buildTier(built.entries, 'full', sha, 4)
  assert.deepEqual([...first.bytes], [...again.bytes])
  assert.equal(createHash('sha256').update(first.bytes).digest('hex'), createHash('sha256').update(again.bytes).digest('hex'))
  // Quote doubling, embedded commas and line breaks survive the CSV parser.
  assert.deepEqual([...prepare.parseCsv('a,"b ""c"",d"\r\n"e\nf",g,\r\n')], [['a', 'b "c",d'], ['e\nf', 'g', '']])
  assert.equal(built.report.rows, 12)
  assert.equal(built.report.skippedEmptyTranslation, 1)
  assert.equal(built.report.duplicates, 1)
  assert.equal(built.report.skippedEmptyWord, 0)
})

test('light tier is the union of CET words and both corpus ranks, bounded at 20000', () => {
  assert.deepEqual(built.light.map(e => ecdictKey(e.word)), ['apple', 'april', 'banana', 'grapes', 'zebra without rank'])
  assert.equal(built.report.lightUnion, 5)
  assert.equal(built.report.cet, 2)
  assert.equal(built.report.bnc, 3) // apple 100, april 20000, zebra without rank 5; apple pie and banana are 20001
  assert.equal(built.report.frq, 3) // apple 50, banana 20000, zebra without rank 5
  assert.deepEqual([...prepare.readList('\uFEFFOne\r\ntwo three\n\n')].sort(), ['one', 'three', 'two'])
})

test('exact headword matching folds case and trims, never guesses forms, and returns stored fields unchanged', async () => {
  const { index } = await container()
  assert.deepEqual(await index.lookup('  APPLE '), { word: 'apple', phonetic: 'ˈæpl', pos: '', translation: 'n. 苹果\n[计] Apple 公司' })
  assert.equal((await index.lookup('apple pie'))?.translation, 'a "quoted" pie with, commas\nsecond line')
  assert.equal((await index.lookup('Zebra'))?.translation, 'n. 斑马\tstriped')
  assert.equal((await index.lookup('Polish'))?.translation, 'a. 波兰的')
  assert.equal((await index.lookup('polish'))?.translation, 'a. 波兰的')
  assert.deepEqual(await index.lookup('😊'), { word: '😊', phonetic: '', pos: '', translation: 'emoji 词头\n"引号"' })
  assert.equal((await index.lookup('café'))?.phonetic, 'kæˈfeɪ')
  for (const miss of ['apples', 'zzz', ' april.', '', '   ', 'apple  pie']) assert.equal(await index.lookup(miss), null, miss)
  assert.equal((await index.lookup('zebra without rank'))?.translation, 'n. 无排名')
})

test('lookupMany reads each needed chunk once, in parallel and across duplicate words', async () => {
  const { index, tracked } = await container(4)
  const readsAfterOpen = tracked.log.length
  const words = ['apple', 'banana', 'apple', 'café', 'zzz', 'polish', 'zebra', 'april', 'apple pie', '😊']
  const found = await index.lookupMany(words)
  assert.deepEqual(found.map(f => f ? ecdictKey(f.word) : null), ['apple', 'banana', 'apple', 'café', null, 'polish', 'zebra', 'april', 'apple pie', '😊'])
  // 10 entries in chunks of 4: apple, apple pie, april and banana share one, café, grapes, polish and zebra another.
  assert.equal(tracked.log.length - readsAfterOpen, 3)
  const stats = index.stats()
  assert.equal(stats.chunks, 3)
  assert.equal(stats.loadedChunks, 3)
  assert.equal(stats.cachedChunks, 3)
  assert.equal(stats.tier, 'full')
  // Concurrent lookups of one cold chunk share a single read.
  await Promise.all([index.lookup('april'), index.lookup('april'), index.lookup('apple')])
  assert.equal(index.stats().loadedChunks, 3)
  assert.equal(index.sha256, createHash('sha256').update('sample').digest('hex'))
})

test('the decoded-chunk cache is bounded and cold chunks are read again after eviction', async () => {
  const { bytes } = await prepare.buildTier(built.entries, 'full', sha, 1)
  const tracked = counting(memorySource(bytes))
  const index = await EcdictIndex.open(tracked.source, codec, { cacheChunks: 2 })
  await index.lookup('apple'); await index.lookup('banana'); await index.lookup('café')
  assert.equal(index.stats().loadedChunks, 3)
  assert.equal(index.stats().cachedChunks, 2)
  await index.lookup('café')
  assert.equal(index.stats().loadedChunks, 3)
  await index.lookup('apple')
  assert.equal(index.stats().loadedChunks, 4)
  const none = await EcdictIndex.open(memorySource(bytes), codec, { cacheChunks: 0 })
  await none.lookup('apple'); await none.lookup('apple')
  assert.equal(none.stats().loadedChunks, 2)
  assert.equal(none.stats().cachedChunks, 0)
})

test('truncated, mislabelled, padded and empty containers are refused at open', async () => {
  const { bytes } = await container()
  const expectFormat = async (source: EcdictSource, pattern: RegExp) => {
    await assert.rejects(EcdictIndex.open(source, codec), (error: unknown) => error instanceof EcdictFormatError && pattern.test(error.message))
  }
  await expectFormat(memorySource(bytes.subarray(0, 0)), /过短|截断/)
  await expectFormat(memorySource(bytes.subarray(0, 20)), /过短|截断/)
  await expectFormat(memorySource(bytes.subarray(0, bytes.length - 1)), /截断|长度/)
  await expectFormat(memorySource(Uint8Array.from([...bytes, 0])), /长度/)
  const magic = Uint8Array.from(bytes); magic[0] = 0x58
  await expectFormat(memorySource(magic), /标识/)
  const version = Uint8Array.from(bytes); version[4] = 2
  await expectFormat(memorySource(version), /版本/)
  const tier = Uint8Array.from(bytes); tier[6] = 7
  await expectFormat(memorySource(tier), /头部/)
  const count = Uint8Array.from(bytes); count[12] ^= 1
  await expectFormat(memorySource(count), /头部|块表|条目/)
  const anchor = Uint8Array.from(bytes); anchor[64] = 0
  await expectFormat(memorySource(anchor), /锚点/)
  // A short read from the source is also refused.
  const short: EcdictSource = { size: () => bytes.length, read: async () => new Uint8Array(1) }
  await expectFormat(short, /长度/)
})

test('a chunk that fails to load leaves only its own words undefined', async () => {
  const { bytes } = await prepare.buildTier(built.entries, 'full', sha, 4)
  const good = memorySource(bytes)
  // Find where the chunk holding "café" starts, then fail reads of exactly that range.
  const probe = counting(good)
  await (await EcdictIndex.open(probe.source, codec)).lookup('café')
  const [chunkStart] = probe.log.at(-1)!
  const failing: EcdictSource = { size: good.size, read: async (start, end) => {
    if (start === chunkStart) throw new Error('disk')
    return good.read(start, end)
  } }
  const index = await EcdictIndex.open(failing, codec)
  assert.deepEqual((await index.lookupMany(['apple', 'café', 'zebra', '😊'])).map(e => e?.word ?? null), ['apple', null, null, '😊'])
  await assert.rejects(index.lookup('polish'), /disk/)
  // apple → chunk 0, café (failed) → chunk 1, 😊 → chunk 2, polish → chunk 1 again.
  assert.equal(index.stats().loadedChunks, 4)
  assert.equal(index.stats().cachedChunks, 2)
})

test('real containers open from disk with the expected shape and provenance', { skip: process.env.MARGIN_ECDICT_REAL ? false : 'set MARGIN_ECDICT_REAL=1 to read resources/dictionary' }, async () => {
  for (const [tier, name, atLeast] of [['light', 'ecdict-light.bin', 20_000], ['full', 'ecdict-full.bin', 700_000]] as const) {
    const path = new URL('../resources/dictionary/' + name, import.meta.url)
    if (!existsSync(path)) { assert.equal(tier, 'full', name + ' is missing'); continue }
    const bytes = new Uint8Array(readFileSync(path))
    const index = await EcdictIndex.open(memorySource(bytes), codec)
    const stats = index.stats()
    assert.equal(stats.tier, tier)
    assert.ok(stats.entries >= atLeast && stats.entries <= 770_238, name)
    assert.equal(stats.chunks, Math.ceil(stats.entries / 1500))
    assert.equal(stats.loadedChunks, 0)
    assert.equal(index.sha256, prepare.ECDICT_SHA256)
    assert.match((await index.lookup('postpone'))!.translation, /延期/)
    assert.match((await index.lookup('Polish'))!.translation, /波兰/)
    assert.match((await index.lookup('shore'))!.translation, /岸/)
    assert.equal(await index.lookup('take … into account'), null)
    assert.equal(await index.lookup('postponxyz'), null)
    if (tier === 'full') {
      // Inflected forms and unranked phrases exist only in the full list.
      assert.match((await index.lookup('  POSTPONED '))!.translation, /延期/)
      assert.match((await index.lookup('took'))!.translation, /take的过去式/)
      assert.match((await index.lookup('take into account'))!.translation, /重视/)
    } else {
      assert.equal(await index.lookup('postponed'), null)
      assert.equal(await index.lookup('take into account'), null)
    }
    // A 500-word batch over words present in both tiers answers every position.
    const known = ['postpone', 'shore', 'polish', 'apple', 'water', 'take', 'go', 'good', 'china', 'book']
    const batch = await index.lookupMany(Array.from({ length: 500 }, (_, i) => known[i % known.length]))
    assert.equal(batch.length, 500)
    assert.equal(batch.filter(Boolean).length, 500)
    assert.ok(index.stats().loadedChunks <= index.stats().chunks)
  }
})

test('sorted anchors must match the first key and bound the previous chunk', async () => {
  const { bytes } = await container()
  const first = ecdictHeaderSize + 1
  const second = first + bytes[ecdictHeaderSize] + 1
  // Raise café to dafé, then lower it to azzzz (inside the preceding chunk).
  bytes[second] = 'd'.charCodeAt(0)
  const raised = await EcdictIndex.open(memorySource(bytes), codec)
  await assert.rejects(raised.lookup('café'), EcdictFormatError)
  await assert.rejects(raised.lookup('grapes'), EcdictFormatError)
  assert.deepEqual((await raised.lookupMany(['apple', 'grapes'])).map(e => e?.word ?? null), ['apple', null])
  assert.equal(raised.stats().cachedChunks, 1)
  bytes.set(new TextEncoder().encode('azzzz'), second)
  const overlap = await EcdictIndex.open(memorySource(bytes), codec)
  await assert.rejects(overlap.lookup('apple'), EcdictFormatError)
  assert.equal(overlap.stats().cachedChunks, 0)
  bytes[first] = 'b'.charCodeAt(0)
  bytes.set(new TextEncoder().encode('café'), second)
  const shifted = await EcdictIndex.open(memorySource(bytes), codec)
  await assert.rejects(shifted.lookup('apple'), EcdictFormatError)
})
