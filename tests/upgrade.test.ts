import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Library } from '../src/core/library.ts'
import { annotate, createFile, editable, editMark, parseFile, uid } from '../src/core/model.ts'
import { occurrences, vocabulary } from '../src/core/vocabulary.ts'
import { anchorAt } from '../src/core/text.ts'
import { DiskStore } from '../src/host/disk.ts'

async function shelf(t: { after(f: () => Promise<void>): void }) {
  const dir = await mkdtemp(join(tmpdir(), 'margin-upgrade-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir, library: new Library(new DiskStore(dir)) }
}

test('a full 8 MiB v2 book must not be mistaken for a corrupt primary after expanding v3 fields', async t => {
  const { dir, library } = await shelf(t)
  const body = 'Tide and time.'
  const raw = annotate(createFile('Just at the limit', body), anchorAt(body, 0, 4), 'word')
  const { task, completion, reviews, ...base } = raw
  const mark = raw.annotations[0]
  const legacy = { ...base, version: 2, annotations: Array.from({ length: 1100 }, () => ({ ...mark, id: uid() })) }
  legacy.reading.lastAnnotationId = legacy.annotations[0].id
  let remaining = 8 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(legacy))
  for (const item of legacy.annotations) {
    const count = Math.min(8000, remaining)
    item.note = 'a'.repeat(Math.min(4000, count))
    item.interpretation = 'a'.repeat(Math.max(0, count - 4000))
    remaining -= count
  }
  assert.equal(Buffer.byteLength(JSON.stringify(legacy)), 8 * 1024 * 1024)
  const id = base.article.id
  const path = join(dir, id + '.json')
  const record = { file: legacy, archived: false, revision: 43, sessionId: 'only-in-private-copy', feedbackVersion: 2 }
  await writeFile(path, JSON.stringify(record))
  await writeFile(path + '.bak', JSON.stringify({ ...record, file: { ...legacy, annotations: legacy.annotations.slice(0, 1) }, revision: 42 }))
  const open = await library.open(id)
  assert.equal(open.recovered, false)
  assert.equal(open.file.annotations.length, 1100)
  assert.equal(open.revision, 43)
  await library.save(id, 43, editable(open.file))
  assert.equal(await readFile(path + '.pre-v3', 'utf8'), JSON.stringify(record))
  assert.equal((await library.open(id)).revision, 44)
})

test('edits on both restored and original records keep one statistical article, two exact links and no shared session', async t => {
  const { library } = await shelf(t)
  const body = 'It receded. It receded.'
  const book = await library.create(annotate(annotate(createFile('Waves', body),
    anchorAt(body, 3, 10), 'word'), anchorAt(body, 15, 22), 'word'))
  const first = book.file.article.id
  await library.storage.transaction(first, record => ({ ...record!, sessionId: 'private' }))
  const copy = await library.create(parseFile(book.file))
  const second = copy.file.article.id
  assert.notEqual(first, second)
  assert.equal(copy.file.article.copyOf, first)
  assert.equal((await library.storage.read(second))?.record.sessionId, null)
  const left = editMark(book.file, book.file.annotations[0].id, { review: true })
  const right = editMark(copy.file, copy.file.annotations[1].id, { review: true })
  left.annotations[0].updatedAt = right.annotations[1].updatedAt = '2070-01-01T00:00:00.000Z'
  const list = [...occurrences({ ...left, source: { path: ['教材'], tags: [] } }),
    ...occurrences({ ...right, source: { path: ['真题'], tags: [] } })]
  const [entry] = vocabulary(list)
  assert.equal(entry.count, 2)
  assert.equal(entry.articles, 1)
  assert.deepEqual(new Set(entry.items.map(item => item.articleId)), new Set([first, second]))
  assert.deepEqual(vocabulary(list, { origin: 'both' }), [])
})
