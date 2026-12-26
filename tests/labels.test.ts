import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { annotate, createFile, editable, editMark, importJSON, now, parseFile, restoreStep, snapshot, toggleMark, uid } from '../src/core/model.ts'
import { kindsOf } from '../src/core/marks.ts'
import { anchorAt, joinAnchors } from '../src/core/text.ts'
import { occurrences } from '../src/core/vocabulary.ts'
import { eligibleWord } from '../src/core/suggestions.ts'
import { Library } from '../src/core/library.ts'
import { DiskStore } from '../src/host/disk.ts'

const text = 'She took the risk into account. She paid no attention to the sign. One more attention.'
const blank = () => createFile('Notes', text)
const part = (word: string) => anchorAt(text, text.indexOf(word), text.indexOf(word) + word.length)
const a = part('attention')
const b = anchorAt(text, text.lastIndexOf('attention'), text.length - 1)
const round = (doc: unknown) => importJSON(JSON.stringify(doc))

test('one occurrence supports additive tags, independent removal, undo, explicit correction and no duplicate vocabulary', () => {
  let doc = toggleMark(toggleMark(blank(), a, 'auto'), b, 'auto')
  const id = doc.annotations[0].id
  assert.equal(doc.annotations[0].guess, 'word')
  doc = round(toggleMark(doc, a, 'key'))
  assert.equal(doc.annotations.length, 2)
  assert.deepEqual(kindsOf(doc.annotations[0]), ['word', 'key'])
  assert.equal(occurrences(doc).length, 2)
  doc = toggleMark(doc, a, 'auto')
  assert.deepEqual(kindsOf(doc.annotations[0]), ['key'])
  assert.equal(occurrences(doc).length, 1)
  assert.equal(eligibleWord(doc.annotations[0]), false)
  const step = snapshot(doc)
  doc = toggleMark(doc, a, 'key')
  assert.deepEqual(doc.annotations.map(m => m.anchor), [b])
  doc = restoreStep(doc, step, 'undo')
  assert.equal(doc.annotations[0].id, id)
  doc = editMark(toggleMark(doc, a, 'auto'), id, { type: 'phrase' })
  doc = round(toggleMark(toggleMark(doc, a, 'auto'), a, 'auto'))
  assert.deepEqual(kindsOf(doc.annotations[0]), ['phrase', 'key'])
  assert.equal(doc.annotations[0].choice, 'phrase')
  assert.equal(doc.annotations[0].guess, 'word')
  assert.throws(() => round({ ...doc, version: 3 }))
  assert.throws(() => round({ ...doc, annotations: [{ ...doc.annotations[0], also: ['phrase'] }] }))
})

test('joint order resolves to one ID, outside sentence and nested terms stay independent', () => {
  const left = part('took'), right = part('into account')
  const group = joinAnchors(text, [left, right])
  let doc = toggleMark(toggleMark(blank(), group, 'auto'), part('took the risk into account'), 'key')
  doc = toggleMark(doc, left, 'auto')
  doc = toggleMark(doc, joinAnchors(text, [right, left]), 'doubt')
  assert.equal(doc.annotations.length, 3)
  assert.equal(occurrences(doc).length, 2)
  doc = toggleMark(doc, left, 'auto')
  assert.deepEqual(kindsOf(doc.annotations[0]), ['phrase','doubt'])
  assert.equal(occurrences(doc)[0].form, 'took … into account')
  assert.throws(() => editMark(doc, doc.annotations[1].id, { anchor: group }), /已有标注/)
})

test('clearing the last label keeps notes, vocabulary corrections, review history and discussion without paint', () => {
  let doc = annotate(blank(), a, 'word', '笔记', '推断')
  const id = doc.annotations[0].id
  doc = editMark(doc, id, { review: true, vocabulary: { lemma:'attention', gloss:'注意力' } })
  doc.feedback.push({ id: uid(), annotationId: id, parentId: null, anchor:a, decision:'infer',
    kind:'hint', source:'tool', createdAt:now(), message:'看看前面的动词。', question:'词义？' })
  const kept = round(toggleMark(doc, a, 'clear'))
  assert.equal(occurrences(kept).length, 0)
  assert.deepEqual(kindsOf(kept.annotations[0]), [])
  const restored = round(toggleMark(kept, a, 'auto'))
  assert.equal(restored.annotations[0].id, id)
  assert.equal(restored.annotations[0].review, true)
  assert.equal(occurrences(restored)[0].gloss, '注意力')
  assert.equal(restored.annotations[0].note, '笔记')
  assert.deepEqual(restored.feedback, doc.feedback)
})

test('migration never combines conflicting notes, rewrites a linked feedback ID or guesses a conflict target', () => {
  const doc = annotate(annotate(blank(), a, 'word', '不同'), a, 'word', '原记录')
  const old = { ...doc, version: 3 }
  const migrated = parseFile(old)
  assert.equal(migrated.annotations.length, 2)
  assert.throws(() => toggleMark(migrated, a, 'key'), /多条/)
  const next = toggleMark(migrated, a, 'key', doc.annotations[0].id)
  assert.equal(next.annotations[1].note, '原记录')
  assert.deepEqual(kindsOf(next.annotations[1]), ['word'])
  assert.equal(old.version, 3)
})

test('disk upgrades v3 once, preserves original bytes, redirect history and retain session, earlier recovery and archive', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'margin-v4-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const shelf = new Library(new DiskStore(dir))
  const doc = annotate(annotate(annotate(blank(), a, 'word'), a, 'key'), a, 'word')
  const linked = doc.annotations[0].id
  doc.feedback.push({ id: uid(), annotationId: linked, parentId:null, anchor:a, decision:'infer',
    kind:'hint', source:'tool', createdAt:now(), message:'例子', question:'词义？' })
  const id = doc.article.id, path = join(dir, id + '.json')
  const raw = JSON.stringify({ file: { ...doc, version:3 }, archived:false, sessionId:'simulated',
    revision:8, feedbackVersion:2, upgraded:true }, null, 2)
  await writeFile(path, raw)
  await writeFile(path+'.pre-v3','older')
  const { file } = await shelf.open(id)
  assert.equal(await readFile(path,'utf8'), raw)
  assert.equal(file.annotations.length,1)
  assert.equal(file.reading.lastAnnotationId, linked)
  assert.ok(file.recentActions.slice(1).every(a => a.annotationId === linked))
  assert.deepEqual(file.feedback, doc.feedback)
  await shelf.save(id,8,editable(file))
  await shelf.archive(id,9,true)
  assert.equal(await readFile(path+'.pre-v4','utf8'),raw)
  assert.equal(await readFile(path+'.pre-v3','utf8'),'older')
  assert.equal(JSON.parse(await shelf.previous(id)).annotations.length,3)
  const record = (await shelf.storage.read(id))!.record
  assert.equal(record.sessionId,'simulated')
  assert.equal(record.archived,true)
  assert.deepEqual({ ...round(file), updatedAt: record.file.updatedAt }, record.file)
  // Simulate new work after restoring the old version and upgrading again.
  const restored = JSON.parse(raw)
  restored.file.annotations[0].note = '复读后的新笔记'
  const changed = JSON.stringify(restored)
  await writeFile(path, changed)
  const second = await shelf.open(id)
  assert.equal(second.file.annotations.length,3)
  await shelf.save(id,8,editable(second.file))
  const prior = (await readdir(dir)).filter(name => name.startsWith(id + '.json.pre-v4.'))
  assert.equal(prior.length,1)
  assert.equal(await readFile(join(dir,prior[0]),'utf8'),changed)
  assert.equal(await readFile(path+'.pre-v4','utf8'),raw)
})
