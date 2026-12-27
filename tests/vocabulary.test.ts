import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Library, type Stored } from '../src/core/library.ts'
import { annotate, createFile, editMark, now, parseFile, uid } from '../src/core/model.ts'
import { buildTask, parseQuestions } from '../src/core/questions.ts'
import { headword, lookup, parseDictionary } from '../src/core/dictionary.ts'
import { makeSource, inGroup, sourceOptions, sources } from '../src/core/source.ts'
import { anchorAt, joinAnchors } from '../src/core/text.ts'
import { occurrences, vocabulary } from '../src/core/vocabulary.ts'
import { studyGroups } from '../src/core/wordReview.ts'
import { wordBatch } from '../src/core/suggestions.ts'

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

test('only attested forms merge, corrections apply to one occurrence across lookup and batches', () => {
  for (const form of ['postponed', 'POSTPONING', 'postpones']) assert.equal(lookup(form)?.lemma, 'postpone')
  assert.equal(headword('proposed'), 'propose')
  assert.equal(headword('planned'), 'plan')
  for (const form of ['saw', 'found', 'thought', 'leaves', 'quzzored', 'quzzories', 'quzzoring', 'quzzors', 'meaning']) {
    assert.equal(headword(form), form)
  }
  assert.equal(headword('shoals', parseDictionary('shoal\t浅滩\nshoals\t浅滩群')), 'shoals')
  assert.equal(headword('quzzored', parseDictionary('quzzor\t甲\nquzzore\t乙')), 'quzzored')
  const text = 'They postponed the walk. We postponed the vote.'
  const first = annotate(createFile('Plans', text), anchorAt(text, 5, 14), 'word', '时间', '先不走')
  const at = text.lastIndexOf('postponed')
  const doc = annotate(first, anchorAt(text, at, at + 9), 'word', '日期')
  assert.equal(studyGroups(doc).length, 1)
  const ids = doc.annotations.map(m => m.id)
  const updated = parseFile(editMark(doc, ids[0], { vocabulary: { lemma: 'Delay', gloss: '推后投票前的行程' } }))
  const rows = occurrences(updated)
  assert.deepEqual(rows.map(o => o.lemma), ['delay', 'postpone'])
  assert.deepEqual(studyGroups(updated).map(g => g.lemma), wordBatch(updated, ids).keys)
  assert.equal(vocabulary(rows, { search: 'postponed' }).length, 2)
  assert.equal(vocabulary(rows, { search: 'delay' })[0].items[0].sentence, 'They postponed the walk.')
  assert.equal(updated.annotations[0].note, '时间')
  assert.equal(updated.annotations[0].interpretation, '先不走')
  assert.deepEqual(updated.annotations[1], doc.annotations[1])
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

// ---- U11: explanations linked to their own occurrence, searchable in Chinese ----
import { glossIndex, highlightRanges } from '../src/core/vocabulary.ts'
import type { Feedback, ReadingFile } from '../src/core/model.ts'

const ledger = 'The running total was posted at noon. Running water filled the ditch beside the harbor wall.'
const creek = 'Running water raced under the old bridge all night.'
function note(file: ReadingFile, patch: Partial<Feedback> & Pick<Feedback, 'anchor' | 'question' | 'message'>, at?: string): ReadingFile {
  const item: Feedback = { id: uid(), parentId: null, annotationId: null, kind: 'comment', source: 'assistant', decision: 'reply',
    createdAt: now(), ...patch }
  const doc: ReadingFile = { ...file, feedback: [...file.feedback, item] }
  if (at) doc.annotations = doc.annotations.map(m => m.id === at ? m : m)
  return parseFile(doc)
}
const span = (text: string, word: string, nth = 0) => { const start = nth ? text.lastIndexOf(word) : text.indexOf(word); return anchorAt(text, start, start + word.length) }

test('searching a Chinese explanation finds only the article and occurrence it belongs to', () => {
  let total = annotate(createFile('Ledger', ledger), span(ledger, 'running total'), 'phrase')
  let water = annotate(createFile('Creek', creek), span(creek, 'Running water'), 'phrase')
  const totalMark = total.annotations[0]
  total = note(total, { anchor: totalMark.anchor, annotationId: totalMark.id, question: 'running total 是什么意思？',
    message: '这里的 running total 指累计数，也就是把每次的数目加起来的累计结果。', turnId: uid() })
  // The other article has the same phrase family but no explanation of its own.
  const records = [...occurrences(total), ...occurrences(annotate(total, span(ledger, 'Running water'), 'phrase')), ...occurrences(water)]
  const glosses = new Map([...glossIndex(total), ...glossIndex(water)])
  assert.equal(glosses.get(totalMark.id)?.length, 1)
  assert.equal(glosses.get(totalMark.id)![0].origin, 'manual')
  assert.equal(glosses.get(totalMark.id)![0].batch, false)
  const hits = vocabulary(records, { search: '累计' }, item => glosses.get(item.markId))
  assert.deepEqual(hits.map(e => e.lemma), ['running total'])
  assert.equal(hits[0].viaGloss, true)
  assert.equal(hits[0].items[0].title, 'Ledger')
  // Without the index (the export path) nothing about the explanation is reachable.
  assert.deepEqual(vocabulary(records, { search: '累计' }), [])
  const exported = JSON.stringify(vocabulary(records, {}, item => glosses.get(item.markId)))
  for (const secret of ['累计', 'running total 是什么意思', 'feedbackId']) assert.ok(!exported.includes(secret))
  // The word itself still matches normally and keeps its explanation attached.
  const byWord = vocabulary(records, { search: 'running' }, item => glosses.get(item.markId))
  assert.ok(byWord.length >= 2 && byWord.every(e => e.viaGloss === undefined))
})

test('one answer that covers several marks is a batch for each, never a private gloss', () => {
  let doc = annotate(annotate(createFile('Port', ledger), span(ledger, 'harbor'), 'word'), span(ledger, 'ditch'), 'word')
  const [harbor, ditch] = doc.annotations
  doc = note(doc, { anchor: joinAnchors(doc.article.text, [harbor.anchor, ditch.anchor]), wordIds: [harbor.id, ditch.id],
    question: '集中查词 · 本批词汇', message: 'harbor：港口，躲避风暴的地方。\nditch：沟渠，用来排水。', turnId: uid() })
  const index = glossIndex(doc)
  assert.deepEqual([...index.keys()].sort(), [harbor.id, ditch.id].sort())
  assert.ok(index.get(harbor.id)![0].batch && index.get(ditch.id)![0].batch)
  assert.equal(index.get(harbor.id)![0].origin, 'vocabulary')
  assert.equal(index.get(harbor.id)![0].message, index.get(ditch.id)![0].message, 'the long text is referenced, not copied per word')
  const found = vocabulary(occurrences(doc), { search: '沟渠' }, item => index.get(item.markId))
  // Both marks match through the one batch answer; the card labels it as the whole batch.
  assert.deepEqual(found.map(e => e.lemma).sort(), ['ditch', 'harbor'])
})

test('only identity links an explanation: same range, same sentence or overlap never do', () => {
  let doc = annotate(annotate(createFile('Rules', ledger), span(ledger, 'running total'), 'phrase'), span(ledger, 'noon'), 'word')
  const [total, noon] = doc.annotations
  const sentence = span(ledger, ledger.slice(0, ledger.indexOf('.') + 1))
  // A sentence answer that merely contains the phrase is not about the phrase.
  doc = note(doc, { anchor: sentence, question: '这句重要吗？', message: '累计的另一种说法。', turnId: uid() })
  // Same range as the mark, but attached to nothing.
  doc = note(doc, { anchor: total.anchor, question: '这是什么？', message: '累计。', turnId: uid() })
  // Named after a mark that no longer exists.
  doc = note(doc, { anchor: total.anchor, annotationId: uid(), question: '这是什么？', message: '累计。', turnId: uid() })
  assert.equal(glossIndex(doc).size, 0)
  assert.deepEqual(vocabulary(occurrences(doc), { search: '累计' }, item => glossIndex(doc).get(item.markId)), [])
  // Named after the mark, but the note now points at another valid range.
  doc = note(doc, { anchor: noon.anchor, annotationId: total.id, question: '这是什么？', message: '累计。', turnId: uid() })
  assert.equal(glossIndex(doc).has(total.id), false)
})

test('moved, orphaned, strict and copied records keep the link honest', () => {
  let doc = annotate(createFile('Wall', ledger), span(ledger, 'running total'), 'phrase')
  const mark = doc.annotations[0]
  doc = note(doc, { anchor: mark.anchor, annotationId: mark.id, question: '什么意思？', message: '累计。', turnId: uid() })
  assert.equal(glossIndex(doc).get(mark.id)?.length, 1)
  // Edited elsewhere: the note's anchor no longer matches the mark's position.
  const moved = parseFile({ ...doc, annotations: doc.annotations.map(m => ({ ...m, anchor: span(ledger, 'Running water') })) })
  assert.equal(glossIndex(moved).has(mark.id), false)
  const orphaned = parseFile({ ...doc, annotations: doc.annotations.map(m => ({ ...m, anchor: { ...m.anchor, orphaned: true } })) })
  assert.equal(glossIndex(orphaned).size, 0)
  // Undo removes the note itself; nothing is left to show.
  assert.equal(glossIndex({ ...doc, feedback: [] }).size, 0)
  // Strict exams hide every explanation until the paper is handed in.
  const strict = parseFile({ ...doc, task: buildTask(parseQuestions('46. Why? A) Buses B) Cars').items, 'strict', doc.reading) })
  assert.equal(glossIndex(strict).size, 0)
  assert.deepEqual(occurrences(strict), [])
  // A copied article keeps only its own records; the same mark IDs resolve inside the copy.
  const copy = parseFile({ ...doc, article: { ...doc.article, id: uid(), copyOf: doc.article.id } })
  assert.equal(glossIndex(copy).get(mark.id)?.length, 1)
})

test('highlight ranges are case-insensitive, trimmed and merged', () => {
  assert.deepEqual(highlightRanges('Running Total 累计 running TOTAL', 'running total'), [{ index: 0, length: 13 }, { index: 17, length: 13 }])
  assert.deepEqual(highlightRanges('累计 累计', ' 累计 '), [{ index: 0, length: 2 }, { index: 3, length: 2 }])
  assert.deepEqual(highlightRanges('aaa', 'aa'), [{ index: 0, length: 3 }])
  assert.deepEqual(highlightRanges('abc', ''), [])
  assert.deepEqual(highlightRanges('abc', 'z'), [])
})
