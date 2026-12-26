import test from 'node:test'
import assert from 'node:assert/strict'
import { annotate, createFile, editMark, newEdition, parseFile } from '../src/core/model.ts'
import { completed, readingStatus, reread, setBookmark, started } from '../src/core/reading.ts'
import { anchorAt } from '../src/core/text.ts'

const text = 'The water receded.\r\n\r\nIt was time to leave.'
test('v3 separates completion from scrolling, keeps the first duration and bookmark across rereads', () => {
  const original = createFile('Two visits', text)
  assert.equal(readingStatus(original).status, '未开始')
  const mark = setBookmark(original, text.indexOf('It'))
  assert.equal(mark.reading.position, 0)
  assert.equal(readingStatus(mark).status, '阅读中')
  assert.ok(readingStatus(mark).estimate > .4)
  const first = started(mark)
  first.reading.progress = 1
  first.reading.seconds = 95
  first.completion.self = '第一遍'
  assert.equal(readingStatus(first).status, '阅读中')
  const finished = completed(first)
  assert.equal(started(finished), finished)
  assert.equal(completed(finished), finished)
  assert.equal(readingStatus(finished).status, '已完成')
  const second = reread(finished)
  second.reading.seconds = 20
  const result = parseFile(JSON.parse(JSON.stringify(completed(second))))
  assert.equal(readingStatus(result).rounds, 2)
  assert.equal(result.completion.previous![0].seconds, 95)
  assert.equal(result.completion.previous![0].self, '第一遍')
  assert.equal(result.reading.seconds, 20)
  assert.equal(result.reading.bookmark, mark.reading.bookmark)
  assert.equal(result.reading.progress, 0)
  assert.throws(() => parseFile(setBookmark(original, 1)))
  assert.throws(() => reread(original))
})

test('vocabulary metadata is optional, strict, never inferred from legacy solved flags', () => {
  const old = annotate(createFile('Two visits', text), anchorAt(text, 10, 17), 'word')
  const solved = editMark(old, old.annotations[0].id, { resolved: true })
  const { task, reviews, completion, ...legacy } = solved
  assert.equal(parseFile({ ...legacy, version: 2 }).annotations[0].review, undefined)
  const next = editMark(solved, old.annotations[0].id, {
    review: true, vocabulary: { lemma: 'recede', gloss: '水退去' },
  })
  next.source = { path: ['大学英语', 'Unit 1'], tags: ['沿海'] }
  const copy = newEdition(next, 'New title', text)
  assert.deepEqual(copy.source, next.source)
  assert.equal(copy.annotations[0].review, true)
  assert.equal(copy.annotations[0].resolved, true)
  assert.throws(() => parseFile({ ...legacy, version: 2, annotations: next.annotations }))
  assert.throws(() => parseFile({ ...next, source: { path: [' '], tags: [] } }))
  assert.throws(() => parseFile({ ...next, source: { path: [], tags: ['a', 'a'] } }))
  assert.throws(() => parseFile({ ...next, completion: { ...completion, previous: [{ seconds: -1 }] } }))
})
