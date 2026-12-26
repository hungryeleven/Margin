import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFile, editable, importJSON, newEdition, now, parseFile, uid, type ReadingFile } from '../src/core/model.ts'
import { addEvidence, buildTask, checkQuestions, currentQuestion, examLocked, parseQuestions, switchQuestion, updateCurrent } from '../src/core/questions.ts'
import { anchorAt, difficulty, joinAnchors } from '../src/core/text.ts'
import { backupShelf, parseBackup, restoreShelf } from '../src/core/backup.ts'
import { Library, validateRecord } from '../src/core/library.ts'
import { DiskStore } from '../src/host/disk.ts'
import { ReviewMaterial } from '../src/host/review.ts'

const text = 'On Tuesday the boat was still here.\r\n\r\nIt was too cold for sailing.\nBy Friday it was gone.'
const paste = 'Questions 47 and 48 refer to the passage.\r\n47. Why was the boat still here?\r\nA) An issue at sea.\r\nB) Cold weather.\r\nC) A visitor.\r\nD) Repairs.\r\n\r\n48、When did it leave? [A] Tuesday. [B] Friday. [C] Not given. [D] Later.'
const group = joinAnchors(text, [anchorAt(text, 3, 10), anchorAt(text, text.indexOf('Friday'), text.indexOf('Friday') + 6)])
const place = { position: 19, progress: 0.42 }
function practice(): ReadingFile {
  const doc = createFile('A boat', text)
  let task = buildTask(parseQuestions(paste).items, 'training', doc.reading)
  task = updateCurrent(task, { answer: 'B' })
  task = switchQuestion(task, task.questions[1].id, place)
  task = addEvidence(task, text, structuredClone(group))
  task = addEvidence(task, text, anchorAt(text, 15, 19))
  doc.task = updateCurrent(task, { answer: 'C', unsure: true })
  doc.completion = { self: '在港口等待', finishedAt: now() }
  doc.reviews = [{ id: uid(), kind: 'check', createdAt: now(), self: '在港口等待', message: '留心时间变化。', coverage: 'complete',
    seconds: 180, progress: 1, source: 'tool' }]
  return doc
}
async function environment(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'margin-v3-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storage = new DiskStore(dir)
  return { storage, shelf: new Library(storage), dir }
}
test('local recognition accepts numbered, bracketed, inline and multiline CET choices without consuming the key', () => {
  const { items, warnings } = parseQuestions(paste)
  assert.equal(items.length, 2)
  assert.equal(warnings.length, 1)
  assert.deepEqual(items.map(q => q.number), [47, 48])
  assert.deepEqual(items[1].options.map(o => o.label), ['A', 'B', 'C', 'D'])
  assert.equal(items[1].options[2].text, 'Not given.')
  assert.equal(items[0].options[1].text, 'Cold weather.')
  const more = parseQuestions('Q1: Is it 1.2 meters? A. Yes. B. No.\n（2）What about\nMr. A. Smith?\n（A）A long\nline.\n（B）No.\n参考答案：1A, 2B')
  assert.equal(more.items[1].stem, 'What about\nMr. A. Smith?')
  assert.equal(more.items[1].options[0].text, 'A long line.')
  assert.equal(more.items[1].options[1].text, 'No.')
  assert.equal(more.items[0].options.length, 2)
  assert.doesNotThrow(() => checkQuestions(more.items))
  assert.equal(parseQuestions('What happened?').items[0].stem, 'What happened?')
  assert.throws(() => checkQuestions([...items, items[0]]), /重复/)
  assert.throws(() => checkQuestions([{ ...items[0], options: items[0].options.slice(0, 1) }]))
  assert.throws(() => parseQuestions('a'.repeat(150001)))
})
test('difficulty uses selected words and real sentence structure across linked fragments', () => {
  for (const [quote, expected] of [['U.S.-based', 'word'], ['well-known', 'word'], ['give up', 'phrase'],
    ['I can read', 'sentence'], ['A bird flew.', 'sentence'], ['Up the hill', 'phrase']]) {
    assert.equal(difficulty(anchorAt(quote, 0, quote.length)), expected)
  }
  assert.equal(difficulty(group), 'phrase')
  assert.equal(difficulty(joinAnchors(text, [anchorAt(text, 11, 19), anchorAt(text, 20, 34)])), 'sentence')
})
test('task switching records a start and previous place, without changing the reader position or losing evidence', () => {
  const doc = practice()
  const task = doc.task!
  assert.deepEqual(task.questions[1].start, place)
  assert.deepEqual(task.questions[0].last, place)
  const back = switchQuestion(task, task.questions[0].id, { position: 55, progress: .71 })
  assert.equal(back.questions[1].last?.position, 55)
  assert.equal(currentQuestion(back)?.answer, 'B')
  assert.equal(doc.reading.position, 0)
  const again = switchQuestion(back, task.currentId, { position: 22, progress: .5 })
  assert.deepEqual(currentQuestion(again)?.start, place)
  assert.equal(currentQuestion(again)?.unsure, true)
  assert.deepEqual(currentQuestion(again)?.evidence[0], group)
  assert.throws(() => addEvidence(task, text, group), /已经关联/)
  assert.equal(addEvidence(back, text, group).questions[0].evidence.length, 1)
  assert.deepEqual(importJSON(JSON.stringify(doc)), doc)
  const edited = buildTask(task.questions.map(q => ({ ...q, stem: 'A new stem?' })), 'strict', doc.reading, task)
  assert.deepEqual(edited.questions[1].evidence, task.questions[1].evidence)
  assert.ok(examLocked(edited))
  const next = newEdition(doc, 'Moved', 'Start.\n' + text)
  assert.equal(next.task?.questions[1].evidence[0].fragments?.[0].start, 10)
  const lost = newEdition(doc, 'Gone', text.replace('Friday', 'Thursday'))
  assert.ok(lost.task?.questions[1].evidence[0].orphaned)
  assert.equal(lost.reviews.length, 0)
  assert.equal(doc.reviews.length, 1)
})
test('v4 refuses invalid references, choices, positions, ranges and review IDs', () => {
  for (const corrupt of [
    (d: ReadingFile) => { d.task!.currentId = uid() },
    (d: ReadingFile) => { d.task!.questions[0].number = 48 },
    (d: ReadingFile) => { d.task!.questions[1].evidence[0].quote = 'invented' },
    (d: ReadingFile) => { d.task!.questions[1].start!.position = 10000 },
    (d: ReadingFile) => { d.task!.questions[0].answer = 'F' },
    (d: ReadingFile) => { d.task!.questions[0].options[0].label = 'C' },
    (d: ReadingFile) => { d.reviews[0].self = ' ' },
    (d: ReadingFile) => { d.reviews[0].id = d.task!.currentId },
    (d: ReadingFile) => { d.reviews[0].message = '' },
  ]) {
    const doc = practice()
    corrupt(doc)
    assert.throws(() => parseFile(doc))
  }
  assert.throws(() => parseFile({ ...practice(), version: 2 }))
})
test('real v2 JSON and disk record keep bindings locally, never in exported files', async t => {
  const { dir, storage, shelf } = await environment(t)
  const raw = JSON.parse(await readFile('examples/station.margin.json', 'utf8'))
  const id = raw.article.id
  const stored = { file: raw, sessionId: 'original-private-link', revision: 7, archived: false, feedbackVersion: 9 }
  const next = validateRecord(id, stored)
  assert.equal(next.file.version, 4)
  assert.equal(stored.file.version, 2)
  assert.deepEqual(next.file.feedback, raw.feedback)
  assert.deepEqual(next.file.annotations, raw.annotations)
  const path = join(dir, id + '.json')
  await writeFile(path, JSON.stringify(stored))
  const read = await shelf.open(id)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), stored)
  assert.deepEqual(JSON.parse(await shelf.previous(id)), raw)
  await shelf.save(id, 7, editable(read.file))
  const updated = (await storage.read(id))!.record
  assert.equal(updated.sessionId, stored.sessionId)
  assert.equal(updated.file.version, 4)
  assert.equal(updated.feedbackVersion, 9)
  await shelf.save(id, 8, editable(read.file))
  assert.deepEqual(JSON.parse(await shelf.previous(id)), raw)
  assert.deepEqual(JSON.parse(await readFile(path + '.pre-v3', 'utf8')), stored)
  assert.doesNotMatch(JSON.stringify(await backupShelf(shelf)), /original-private-link/)
})
test('shelf restore prevalidates all records, makes independent copies and preserves archive flags', async t => {
  const { shelf, storage } = await environment(t)
  const doc = practice()
  await shelf.create(doc)
  await shelf.create(doc, true)
  const backup = await backupShelf(shelf)
  const invalid = structuredClone(backup)
  invalid.entries[1].file.reviews[0].message = ' '
  await assert.rejects(restoreShelf(shelf, invalid))
  assert.equal((await shelf.list()).items.length, 2)
  assert.throws(() => parseBackup({ ...backup, entries: [backup.entries[0], backup.entries[0]] }))
  assert.equal(await restoreShelf(shelf, JSON.parse(JSON.stringify(backup))), 2)
  const all = await shelf.list()
  assert.equal(all.items.length, 4)
  assert.equal(all.items.filter(i => i.archived).length, 2)
  for (const item of all.items) {
    const { record } = (await storage.read(item.id))!
    assert.deepEqual(record.file.task, doc.task)
    assert.deepEqual(record.file.reviews, doc.reviews)
    assert.equal(record.sessionId, null)
  }
})
test('review pages record incomplete coverage when a middle page is skipped', () => {
  const doc = createFile('Long', 'a'.repeat(7999) + '🌊' + 'b'.repeat(12000))
  doc.completion.finishedAt = now()
  const material = new ReviewMaterial(doc, 'personal')
  const first = material.read({})
  assert.equal(first.next.article, 7999)
  assert.equal(material.complete, false)
  material.read({ view: 'article', start: 16_000 })
  assert.equal(material.complete, false)
  const middle = material.read({ view: 'article', start: 7999 })
  material.read({ view: 'article', start: middle.next.article! })
  assert.equal(material.complete, true)
})
