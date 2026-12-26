import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Library, type Stored } from '../src/core/library.ts'
import { annotate, createFile, editMark, now, parseFile, uid } from '../src/core/model.ts'
import { buildTask, parseQuestions } from '../src/core/questions.ts'
import { headword, lookup, parseDictionary } from '../src/core/dictionary.ts'
import { makeSource, inGroup, sourceOptions, sources } from '../src/core/source.ts'
import { anchorAt, joinAnchors } from '../src/core/text.ts'
import { occurrences, vocabulary } from '../src/core/vocabulary.ts'

const a = 'The tide receded before dawn. By noon, the noise receded too.'
const b = 'Will the water recede today?'
const unit = makeSource(' 大学英语教材 → Unit 1 / Text A ', '复习, 自然，复习')
const exam = makeSource('四级真题 > 2024 > 6 月', '自然')
const tide = annotate(annotate({ ...createFile('Unit', a), source: unit },
  anchorAt(a, a.indexOf('receded'), a.indexOf('receded') + 7), 'word'),
  anchorAt(a, a.lastIndexOf('receded'), a.lastIndexOf('receded') + 7), 'word', '', '声音变小')
const water = annotate({ ...createFile('Exam', b), source: exam }, anchorAt(b, 15, 21), 'word')

test('hierarchical source groups, exact ancestor matching, independent labels and validation', () => {
  assert.deepEqual(unit.tags, ['复习', '自然'])
  assert.equal(sourceOptions([tide, water]).groups.length, 6)
  assert.ok(inGroup(unit, '大学英语教材 / Unit 1') && inGroup(undefined, '/'))
  assert.ok(!inGroup(unit, '/') && !inGroup(unit, '大学英语教材 / Unit'))
  assert.ok(sources(unit).course && sources(exam).exam && sources(makeSource('', 'CET-6')).exam)
  for (const path of ['1//2', 'a/..', '1/2/3/4/5/6/7/8/9', 'A'.repeat(61)]) assert.throws(() => makeSource(path, ''))
  assert.throws(() => parseFile({ ...tide, source: { path: ['A'], tags: ['A', 'A'] } }))
})

test('offline dictionary supports normalized entries and inflections without guessing a missing definition', () => {
  for (const s of ['recede', 'RECEDED', 'receding', 'RECEDES']) assert.equal(lookup(s)?.lemma, 'recede')
  for (const [form, expected] of [['wrote', 'write'], ['stopped', 'stop'], ['studied', 'study'], ['evening', 'evening']]) {
    assert.equal(headword(form), expected)
  }
  assert.equal(lookup('nonword123'), undefined)
  const d = parseDictionary('\uFEFF# header\r\nshoal\t浅滩\tn.\tʃəʊl\tWe crossed the shoal.\r\nSo...that\t如此以至于')
  assert.equal(lookup('shoals', d)?.example, 'We crossed the shoal.')
  assert.equal(lookup('so … that', d)?.gloss, '如此以至于')
  for (const text of ['', 'a|b', 'a\t', 'a\tb\nA\tc', 'a\tb\tc\td\te\tf', 'a'.repeat(1_000_001)]) {
    assert.throws(() => parseDictionary(text))
  }
})

test('three occurrences in two articles, two Unit 1 sentences and distinct senses survive backup copies', () => {
  const rows = [...occurrences(tide), ...occurrences(water)]
  const copy = parseFile({ ...tide, article: { ...tide.article, id: uid() } })
  const all = [...rows, ...occurrences(copy)]
  const entries = vocabulary(all, { origin: 'both', minCount: 3, tag: '自然' })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].lemma, 'recede')
  assert.equal(entries[0].count, 3)
  assert.equal(entries[0].articles, 2)
  assert.ok(entries[0].items.some(o => o.interpretation === '声音变小' && !o.gloss))
  assert.deepEqual(vocabulary(all, { group: '大学英语教材 / Unit 1' })[0].items.map(i => i.sentence).sort(),
    ['By noon, the noise receded too.', 'The tide receded before dawn.'])
  assert.equal(vocabulary(all, { tag: '复习' })[0].count, 2)
  assert.equal(vocabulary(all, { origin: 'exam' })[0].items[0].sentence, b)
  assert.equal(vocabulary(all, { since: Date.now() + 10000 }).length, 0)
  assert.equal(vocabulary(occurrences({ ...tide, source: makeSource('教材', '真题') }), { origin: 'both' }).length, 0)
  const corrected = editMark(water, water.annotations[0].id, { vocabulary: { lemma: 'tide', gloss: '潮水' }, review: true })
  const after = [...occurrences(tide), ...occurrences(parseFile(corrected))]
  assert.equal(vocabulary(after).length, 2)
  assert.equal(vocabulary(after, { reviewOnly: true, search: '潮' })[0].items[0].form, 'recede')
  assert.equal(vocabulary(after, { minCount: 2 })[0].lemma, 'recede')
})

test('joint phrases retain both fragments and strict exams suppress all vocabulary until handed in', () => {
  const phrase = joinAnchors(a, [anchorAt(a, 4, 8), anchorAt(a, 9, 16)])
  const doc = annotate(tide, phrase, 'phrase')
  const entry = vocabulary(occurrences(doc), { kind: 'phrase' })[0]
  assert.equal(entry.count, 1)
  assert.deepEqual(entry.items[0].fragments?.map(p => p.quote), ['tide', 'receded'])
  const task = buildTask(parseQuestions('46. Why? A) Buses B) Cars').items, 'strict', doc.reading)
  assert.deepEqual(occurrences({ ...doc, task }), [])
  assert.equal(occurrences({ ...doc, task: { ...task, submittedAt: now() } }).length, 3)
})

test('relocating archived articles checks revisions and keeps annotations, links and original title', async () => {
  let current: Stored = { file: tide, sessionId: 'keep', feedbackVersion: 2, revision: 7, archived: true }
  const id = tide.article.id
  const library = new Library({
    async ids() { return [id] },
    async read() { return { record: current } },
    async transaction(_, change) { current = change(current); return current },
  })
  await library.organize(id, 7, exam)
  await assert.rejects(library.organize(id, 7, unit), /别处/)
  assert.deepEqual(current.file.annotations, tide.annotations)
  assert.deepEqual(current.file.article, tide.article)
  assert.equal(current.sessionId, 'keep')
  assert.equal(current.archived, true)
  assert.deepEqual((await library.list()).items[0].source, exam)
  assert.equal(vocabulary(occurrences(current.file), { origin: 'exam' })[0].count, 2)
})
