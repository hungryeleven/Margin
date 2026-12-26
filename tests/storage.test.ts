import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { Library, conflictMessage } from '../src/core/library.ts'
import { DiskStore } from '../src/host/disk.ts'
import { Coach } from '../src/host/coach.ts'
import { annotate, createFile, editable, now, uid } from '../src/core/model.ts'
import { anchorAt } from '../src/core/text.ts'

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'margin-test-'))
  t.after(async () => {
    if (dirname(dir) === tmpdir() && dir.startsWith(join(tmpdir(), 'margin-test-'))) await rm(dir, { recursive: true, force: true })
  })
  const disk = new DiskStore(dir)
  const shelf = new Library(disk)
  const book = await shelf.create(createFile('The tree', 'A kite got stuck in the tree.'))
  const id = book.file.article.id
  const doc = annotate(book.file, anchorAt(book.file.article.text, 2, 6), 'word')
  return { dir, disk, shelf, book, id, doc }
}

test('competing writers cannot silently overwrite one another', async t => {
  const { dir, shelf, id, doc } = await setup(t)
  const other = new Library(new DiskStore(dir))
  const data = editable(doc)
  const result = await Promise.allSettled([shelf.save(id, 1, data), other.save(id, 1, data)])
  assert.equal(result.filter(entry => entry.status === 'fulfilled').length, 1)
  assert.ok(result.some(entry => entry.status === 'rejected' && entry.reason.message === conflictMessage))
  assert.equal((await other.open(id)).revision, 2)
  assert.deepEqual((await other.open(id)).file, doc)
  assert.ok(!(await readdir(dir)).some(name => /lock$|tmp$/.test(name)))
})
test('late reader saves retain independent agent feedback and the private link', async t => {
  const { dir, shelf, disk, id, doc } = await setup(t)
  const feedback = { id: uid(), createdAt: now(), anchor: doc.annotations[0].anchor,
    question: '重要吗？', parentId: null, annotationId: null, kind: 'hint' as const, source: 'tool' as const,
    decision: 'infer' as const, message: '什么东西可以飞到树上？' }
  await disk.transaction(id, entry => ({
    ...entry!, file: { ...entry!.file, feedback: [feedback] }, feedbackVersion: 1, sessionId: 'test-only',
  }))
  await shelf.save(id, 1, editable(doc))
  const after = await new Library(new DiskStore(dir)).open(id)
  assert.deepEqual(after.file.feedback, [feedback])
  assert.equal(after.file.annotations[0].anchor.quote, 'kite')
  assert.doesNotMatch(JSON.stringify(after), /test-only/)
  await assert.rejects(shelf.save(id, 2, { ...editable(doc), article: { text: 'changed' } } as never))
  const copy = await shelf.create(after.file)
  assert.notEqual(copy.file.article.id, id)
  assert.equal((await disk.read(copy.file.article.id))?.record.sessionId, null)
  assert.equal((await shelf.list()).items.length, 2)
  assert.deepEqual(copy.file.feedback, after.file.feedback)
})
test('a damaged primary opens from backup without overwriting damaged bytes', async t => {
  const { dir, shelf, id, book, doc } = await setup(t)
  const file = join(dir, id + '.json')
  await shelf.save(id, 1, editable(doc))
  await writeFile(file, 'truncated')
  const recovered = await shelf.open(id)
  assert.equal(recovered.recovered, true)
  assert.deepEqual(recovered.file, book.file)
  await shelf.save(id, 1, editable(doc))
  assert.equal((await shelf.open(id)).recovered, false)
  const damaged = (await readdir(dir)).find(name => name.endsWith('.damaged'))
  assert.equal(await readFile(join(dir, damaged!), 'utf8'), 'truncated')
  await writeFile(file, 'broken')
  await writeFile(file + '.bak', 'also broken')
  assert.deepEqual((await shelf.list()).damaged, [id])
  await assert.rejects(shelf.save(id, 2, editable(doc)))
  assert.equal(await readFile(file, 'utf8'), 'broken')
})
test('archive is reversible and stale edits fail; file names require a UUID', async t => {
  const { shelf, disk, id, doc } = await setup(t)
  await shelf.archive(id, 1, true)
  assert.equal((await shelf.list()).items[0].archived, true)
  await assert.rejects(shelf.save(id, 1, editable(doc)))
  await assert.rejects(shelf.save(id, 2, editable(doc)))
  await shelf.archive(id, 2, false)
  assert.equal((await shelf.list()).items[0].archived, false)
  await assert.rejects(disk.read('../unrelated'))
  await assert.rejects(shelf.create({ ...doc, version: 999 } as never))
  assert.equal((await shelf.list()).items.length, 1)
})

test('restoring an older backup never revives its chat permissions until explicit reconnection', async t => {
  const { dir, shelf, id, disk, doc } = await setup(t)
  await disk.transaction(id, entry => ({ ...entry!, sessionId: 'prior' }))
  await shelf.save(id, 1, { ...editable(doc), reading: { ...doc.reading, assistance: 'silent' } })
  await writeFile(join(dir, id + '.json'), 'damaged')
  const coach = new Coach(disk, {
    async create() { throw Error('must not create') }, async prompt() { assert.fail() }, cancel() { assert.fail() },
  })
  const read = () => coach.invoke('margin_read', {}, 'prior', new AbortController().signal)
  assert.equal((await shelf.open(id)).bindingUnverified, true)
  await assert.rejects(read(), /备份/)
  await assert.rejects(coach.startAuto(id, 1, 1), /备份/)
  await shelf.save(id, 1, editable(doc))
  await assert.rejects(read(), /备份/)
  await assert.rejects(coach.syncArchive(id, 2), /备份/)
  assert.equal(await coach.unlink(id, 2), 3)
  await assert.rejects(read(), /请在 Margin/)
  assert.equal((await shelf.open(id)).bindingUnverified, undefined)
  assert.equal((await disk.read(id))?.record.sessionId, null)
})
