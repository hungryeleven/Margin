import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorAt, joinAnchors, matches, paragraphs, smartAnchor, splitLayers } from '../src/core/text.ts'
import { annotate, createFile, editMark, importJSON, newEdition, parseFile, recent, uid, now } from '../src/core/model.ts'
import { validateRecord } from '../src/core/library.ts'
import { checkTarget, readingContext, targetOf } from '../src/host/context.ts'

const body = 'She took everything he said into account.\r\n\r\nHe took it seriously.'
function select(quote: string) {
  const start = body.indexOf(quote)
  return anchorAt(body, start, start + quote.length)
}
const combo = joinAnchors(body, [select('into account'), select('took')])
function pair() {
  return annotate(createFile('Opinions', body), combo, 'phrase', '非连续', '她考虑了他的话')
}

test('smart selection snaps both ends, trims outside punctuation and keeps abbreviations', () => {
  const cases = [
    ['The tide had receded slowly.', 'eced', 'receded'],
    ['The tide had receded slowly.', ' receded ', 'receded'],
    ['The tide had receded slowly.', 'he tide had rec', 'The tide had receded'],
    ["I don't mind.", "on't", "don't"], ['“Don’t,” she said.', '“Don’t,”', 'Don’t'],
    ['A well-known poet.', 'ell-know', 'well-known'], ['Naïve café', 'aïve ca', 'Naïve café'],
    ['U.S.A. and U.K.', 'S.A', 'U.S.A.'], ['e.g. a frog', 'g.', 'e.g.'],
    ['non-U.S. citizen', 'U', 'non-U.S.'], ['a U.S.-based group', 'S.', 'U.S.-based'],
    ['A Ph.D. student', 'D.', 'Ph.D.'], ['a U.K branch', 'K', 'U.K'],
    ['She tried.\r\n He won!', 'he tried.\r\n He won!', 'She tried.\r\n He won!'],
    ['Say: “No more!”', '“No more!”', '“No more!”'], ['A long‐term plan.', 'ng‐ter', 'long‐term'],
    ['a 🌊 wave.', '🌊 wa', '🌊 wave'], ['中英 text 示例', '中英 te', '中英 text'],
  ]
  for (const [body, part, expected] of cases) {
    const i = body.indexOf(part)
    const result = smartAnchor(body, i, i + part.length)!
    assert.equal(result.quote, expected, part)
    assert.ok(matches(body, result))
    assert.equal(smartAnchor(body, i, i + part.length, true)!.quote, part.trim())
  }
  assert.equal(smartAnchor('a  \r\n b', 1, 6), null)
})
test('editing an earlier mark does not throw away a pending joint selection', () => {
  const doc = annotate(createFile('Pending', body), select('She'), 'word')
  doc.reading.selection = combo
  const marked = editMark(doc, recent(doc)!.id, { resolved: true })
  assert.deepEqual(marked.reading.selection, combo)
  assert.equal(annotate(marked, combo, 'phrase').reading.selection, null)
})
test('one ID for out-of-order, duplicate and overlapping pieces, with an unpainted gap', () => {
  assert.equal(combo.quote, 'took … into account')
  const doc = pair()
  const union = joinAnchors(body, [select('account'), select('took'), select('into acc'), select('took'), select('into')])
  assert.deepEqual(union, combo)
  assert.deepEqual(joinAnchors(body, [combo, select('everything he said')]).fragments?.length, 3)
  assert.deepEqual(joinAnchors(body, [combo, select('took everything he said into')]), select('took everything he said into account'))
  const segments = splitLayers(paragraphs(body), doc.annotations)
  assert.deepEqual(segments[0].filter(s => s.ids.length).map(s => s.text), ['took', 'into account'])
  assert.deepEqual(segments[0].filter(s => s.ids.length).map(s => s.ids[0]), [recent(doc)!.id, recent(doc)!.id])
  assert.ok(segments[1].every(s => !s.ids.length))
  assert.deepEqual(importJSON(JSON.stringify(doc)), doc)
})
test('old single-interval backups and stored articles upgrade in memory without mutating the input', () => {
  const doc = annotate(createFile('Opinions', body), select('took'), 'word')
  doc.reading.selection = select('into account')
  const legacy = ({ format, article, reading, annotations, feedback, recentActions, updatedAt }: typeof doc) =>
    ({ format, article, reading, annotations, feedback, recentActions, updatedAt, version: 1 })
  const old = legacy(doc)
  const original = JSON.stringify(old)
  assert.deepEqual(parseFile(old), doc)
  assert.deepEqual(validateRecord(doc.article.id, {
    file: old, archived: false, revision: 7, feedbackVersion: 0, sessionId: null,
  }).file, doc)
  assert.equal(JSON.stringify(old), original)
  assert.throws(() => parseFile(legacy(pair())))
})
test('joint selection and feedback round-trip, malformed spans and forged envelopes are rejected', () => {
  const doc = pair()
  doc.reading.selection = combo
  doc.feedback.push({ id: uid(), parentId: null, anchor: combo, createdAt: now(), question: '结构？', message: '前后合看',
    annotationId: recent(doc)!.id, decision: 'infer', source: 'tool', kind: 'highlight' })
  assert.deepEqual(importJSON(JSON.stringify(doc)), doc)
  for (const patch of [{ end: combo.end + 1 }, { quote: 'different' }, { fragments: combo.fragments!.toReversed() },
    { fragments: [select('took'), select('took')] }, { fragments: [select('took')] },
    { fragments: [select('took'), { ...select('into account'), prefix: 'fake' }] }]) {
    const forged = { ...combo, ...patch }
    assert.throws(() => parseFile({ ...doc, reading: { ...doc.reading, selection: forged } }))
  }
  assert.throws(() => checkTarget(doc, { anchor: anchorAt(body, combo.start, combo.end), annotationId: recent(doc)!.id, parentId: null }))
})
test('revision moves every fragment or preserves the entire original expression for review', () => {
  const doc = pair()
  const moved = newEdition(doc, 'Second', 'Hello. ' + body)
  const a = recent(moved)!.anchor
  assert.equal(a.quote, combo.quote)
  assert.equal(a.fragments?.[1].start, body.indexOf('into') + 7)
  const lost = newEdition(doc, 'Third', body.replace('into account', 'seriously'))
  assert.deepEqual(recent(lost)!.anchor, { ...combo, orphaned: true })
  assert.ok(splitLayers(paragraphs(lost.article.text), lost.annotations).flat().every(p => !p.ids.length))
})
test('agent sees selected pieces, surrounding context and only genuine overlaps', () => {
  const doc = annotate(pair(), select('everything'), 'word')
  const focus = targetOf(doc, { target: doc.annotations[0].id })
  const data = readingContext(doc, {}, focus)
  assert.ok('focus' in data)
  assert.equal(data.focus?.fragments?.length, 2)
  assert.equal(data.fragmentContext, body.slice(combo.start, combo.end))
  assert.deepEqual(data.overlapping?.map(m => m.quote), [combo.quote])
  assert.equal(targetOf(doc, { quote: 'account' }, focus).anchor.start, body.indexOf('account'))
  assert.deepEqual(targetOf(doc, { quote: combo.quote }, focus), focus)
  assert.throws(() => targetOf(doc, { quote: 'ook … into' }, focus))
})
