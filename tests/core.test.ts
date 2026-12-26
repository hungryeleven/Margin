import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorAt, paragraphAt, paragraphs, reanchor, splitLayers, trimAnchor, matches } from '../src/core/text.ts'
import { annotate, createFile, editMark, importJSON, newEdition, parseFile, recent, removeMark, restoreStep, snapshot, type ReadingFile } from '../src/core/model.ts'

const sample = 'A fox.\r\n\r\n  The fox 🌳 paused.\nA bird’s-eye view — naïve & <img src=x>.'
function fixture() {
  const doc = createFile('Once', sample)
  const start = sample.lastIndexOf('fox')
  const yellow = annotate(doc, anchorAt(sample, start, start + 3), 'word')
  return annotate(yellow, anchorAt(sample, sample.indexOf('The'), sample.indexOf('paused.') + 7), 'sentence', '判断作用', '停下了')
}
function roundtrip(doc: ReadingFile) {
  return importJSON('\uFEFF' + JSON.stringify(doc, null, 2))
}
test('repeated word and a larger sentence survive a complete JSON round trip', () => {
  const doc = fixture()
  assert.deepEqual(roundtrip(doc), doc)
  assert.equal(recent(doc)?.anchor.quote, 'The fox 🌳 paused.')
  assert.equal(doc.annotations[0].anchor.start, sample.lastIndexOf('fox'))
  const pieces = splitLayers(paragraphs(sample), doc.annotations)
  assert.equal(pieces[0][0].ids.length, 0)
  assert.deepEqual(new Set(pieces[1].find(p => p.text === 'fox')?.ids), new Set(doc.annotations.map(m => m.id)))
  assert.equal(pieces[1].map(p => p.text).join(''), '  The fox 🌳 paused.')
})
test('crossing, adjacent, identical and cross-paragraph anchors keep exact source breaks', () => {
  const lines = paragraphs(sample)
  const a = trimAnchor(sample, 2, sample.indexOf(' 🌳') + 1)!
  assert.equal(a.quote, 'fox.\r\n\r\n  The fox')
  const b = anchorAt(sample, 4, sample.lastIndexOf('—'))
  const c = anchorAt(sample, b.end, sample.length)
  const pieces = splitLayers(lines, [a, b, c, c].map((anchor, i) => ({ id: String(i), anchor })))
  assert.deepEqual(pieces[0].at(-1)?.ids, ['0', '1'])
  assert.deepEqual(pieces[2].at(-1)?.ids, ['2', '3'])
  assert.equal(paragraphAt(lines, sample.indexOf('The')), 1)
  assert.equal(trimAnchor(sample, 6, 11), null)
  assert.throws(() => anchorAt(sample, sample.indexOf('🌳') + 1, sample.length))
})
test('editing, resolution, deletion, undo and redo preserve the latest identity', () => {
  const doc = fixture()
  const yellow = doc.annotations[0].id
  assert.equal(editMark(doc, yellow, { note: 'new', resolved: false }).recentActions.at(-1)?.type, 'edit')
  const marked = editMark(doc, yellow, { type: 'phrase', note: '上下文', resolved: true })
  assert.equal(recent(marked)?.type, 'sentence')
  const removed = removeMark(marked, recent(marked)!.id)
  assert.equal(recent(removed)?.note, '上下文')
  const restored = restoreStep(removed, snapshot(marked), 'undo')
  assert.deepEqual(roundtrip(restored).annotations, marked.annotations)
  assert.equal(recent(restoreStep(restored, snapshot(removed), 'redo'))?.id, yellow)
  assert.equal(recent(removeMark(removed, yellow)), undefined)
})
test('revision copies rather than mutating and marks uncertain matches for review', () => {
  const doc = fixture()
  const edited = newEdition(doc, 'Revised', 'Long ago. ' + sample)
  assert.notEqual(edited.article.id, doc.article.id)
  assert.equal(edited.article.revisionOf, doc.article.id)
  assert.equal(edited.annotations[0].anchor.start, edited.article.text.lastIndexOf('fox'))
  assert.equal(doc.article.text, sample)
  const missing = newEdition(doc, 'Shorter', 'A fox.')
  assert.ok(missing.annotations.every(mark => mark.anchor.orphaned))
  assert.deepEqual(missing, roundtrip(missing))
  assert.equal(splitLayers(paragraphs('A fox.'), missing.annotations)[0][0].ids.length, 0)
  const doubled = sample + sample
  assert.ok(reanchor(sample, doubled, doc.annotations[0].anchor).orphaned)
})
test('revision protects word boundaries and never merges distinct occurrences', () => {
  const sentence = 'The law was fair.'
  assert.ok(reanchor(sentence, 'The new lawn was green.', anchorAt(sentence, 4, 7)).orphaned)
  assert.ok(reanchor('law', 'lawn', anchorAt('law', 0, 3)).orphaned)
  const text = 'Northern foxes hunt alone. Southern foxes live in packs.'
  const a = text.indexOf('foxes'), b = text.lastIndexOf('foxes')
  const first = annotate(createFile('Foxes', text), anchorAt(text, a, a + 5), 'word')
  const both = annotate(first, anchorAt(text, b, b + 5), 'doubt')
  const revised = newEdition(both, 'Merged', 'Northern foxes live in packs.')
  assert.ok(revised.annotations.every(m => m.anchor.orphaned))
  const nested = annotate(first, anchorAt(text, a, a + 5), 'doubt')
  assert.ok(newEdition(nested, 'Same', 'A. ' + text).annotations.every(m => m.anchor.start === a + 3))
})
test('invalid JSON, unknown versions, inconsistent positions, IDs and extra fields fail closed', () => {
  const doc = fixture()
  assert.throws(() => importJSON('{'))
  assert.throws(() => parseFile({ ...doc, version: 123 }))
  assert.throws(() => parseFile({ ...doc, arbitrary: 'x' }))
  assert.throws(() => parseFile({ ...doc, annotations: [...doc.annotations, doc.annotations[0]] }))
  assert.throws(() => parseFile({ ...doc, article: { ...doc.article, id: '../elsewhere' } }))
  assert.throws(() => parseFile({ ...doc, reading: { ...doc.reading, position: 99_999 } }))
  doc.annotations[0].anchor.start = 2
  assert.throws(() => parseFile(doc))
})
test('line sweep agrees with a character-by-character reference across overlaps', () => {
  const source = 'abcdefghijklmnop\n1234567890\r\nABCDEFGHIJKLMN'
  const layers = Array.from({ length: 120 }, (_, i) => {
    const start = (i * 47) % (source.length - 1)
    return { id: String(i), anchor: anchorAt(source, start, start + 1 + (i * 23) % (source.length - start)) }
  })
  const pieces = splitLayers(paragraphs(source), layers).flat()
  for (const p of pieces) for (let i = p.start; i < p.start + p.text.length; i++) {
    assert.deepEqual(new Set(p.ids), new Set(layers.filter(({ anchor: a }) => a.start <= i && a.end > i).map(l => l.id)))
  }
})
test('long document retains every visible character with 2,000 annotations', t => {
  const text = ('A note on the landscape and the rivers beyond it. '.repeat(8) + '\n\n').repeat(1200)
  const start = performance.now()
  const lines = paragraphs(text)
  const layers = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), anchor: anchorAt(text, i * 219, i * 219 + 30) }))
  const result = splitLayers(lines, layers)
  t.diagnostic(Math.round(performance.now() - start) + ' ms to segment ' + text.length + ' UTF-16 units')
  assert.equal(result.length, 1200)
  assert.ok(result.every((row, i) => row.map(p => p.text).join('') === lines[i].text))
  assert.ok(layers.every(l => matches(text, l.anchor)))
})
