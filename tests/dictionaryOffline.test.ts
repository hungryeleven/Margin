import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseDictionary, headword, lookup, normalizeWord, offlineLookup, parseDictionary, setOfflineProvider,
  type OfflineProvider } from '../src/core/dictionary.ts'
import type { OfflineDefinition } from '../src/core/port.ts'
import { annotate, createFile, editMark, now } from '../src/core/model.ts'
import { anchorAt } from '../src/core/text.ts'
import { buildTask, examLocked, parseQuestions } from '../src/core/questions.ts'
import { labelFor, occurrences } from '../src/core/vocabulary.ts'
import { dictionaryHandler, dictionaryPath, hostDefine, openDictionary } from '../src/host/dictionary.ts'

const entry = (word: string, translation = word + ' 的释义'): OfflineDefinition => ({ word, phonetic: 'x', pos: '', translation, source: 'ecdict' })
const list = (name: string) => new Set(readFileSync(fileURLToPath(new URL('../src/client/data/' + name, import.meta.url)), 'utf8').split(/\r?\n/u).filter(Boolean))
function spy(answer: (words: string[]) => (OfflineDefinition | null)[]) {
  const calls: string[][] = []
  const provider: OfflineProvider = async words => { calls.push(words); return answer(words) }
  return { calls, provider }
}

test('the starter Map, lemmatisation and every lookup result are identical whether or not a provider is installed', async () => {
  const text = 'She postponed the walk. The shelves held brass, and the men took the tarnished evidence into account.'
  const file = annotate(createFile('Notes', text), anchorAt(text, text.indexOf('shelves'), text.indexOf('shelves') + 7), 'word')
  const corrected = editMark(file, file.annotations[0].id, { vocabulary: { lemma: 'shelf', gloss: '自己写的' } })
  const forms = [...baseDictionary.keys(), 'postponed', 'RECEDED', 'wrote', 'taken', 'studied', 'children', 'shelves',
    'took', 'tarnished', 'nonword123', 'So...that', 'take … into account', '  SPARE  ']
  const snapshot = () => JSON.stringify({
    size: baseDictionary.size, lookups: forms.map(form => lookup(form)), heads: forms.map(form => headword(form)),
    labels: [file, corrected].map(doc => occurrences(doc).map(item => [item.lemma, item.gloss])),
  })
  const before = snapshot()
  const { calls, provider } = spy(words => words.map(word => entry(word)))
  setOfflineProvider(provider)
  try {
    assert.equal(snapshot(), before)
    assert.equal(calls.length, 0)
    assert.equal(baseDictionary.size, 67)
    assert.equal(lookup('postponed')?.lemma, 'postpone')
    assert.equal(headword('took'), 'take')
    assert.equal(headword('shelves'), 'shelf')
    assert.equal(lookup('RECEDED')?.lemma, 'recede')
    assert.equal(lookup('replacement')?.lemma, 'replacement')
    assert.equal(lookup('nonword123'), undefined)
    assert.equal(labelFor(file.annotations[0]), 'shelf')
  } finally { setOfflineProvider(undefined) }
  assert.equal(snapshot(), before)
})

test('the offline hook only receives keys the rules already merged: headword, surface form, then the bare phrase', async () => {
  assert.equal(await offlineLookup('postpone', 'postponed'), null)
  const { calls, provider } = spy(words => words.map(word => word === 'take' ? null : entry(word)))
  setOfflineProvider(provider)
  try {
    assert.deepEqual(await offlineLookup('postpone', 'Postponed'), entry('postpone'))
    assert.deepEqual(calls, [['postpone', 'postponed']])
    calls.length = 0
    // A null for the headword falls through to the surface form; the ellipsis-free spelling comes last.
    assert.deepEqual(await offlineLookup('take', 'took'), entry('took'))
    assert.deepEqual(await offlineLookup('take … into account', 'take ... into account'), entry('take … into account'))
    assert.deepEqual(calls, [['take', 'took'], ['take … into account', 'take into account']])
    calls.length = 0
    assert.deepEqual(await offlineLookup('shore', '  Shore '), entry('shore'))
    assert.deepEqual(calls, [['shore']])
    assert.equal(await offlineLookup('', '   '), null)
    assert.equal(calls.length, 1)
  } finally { setOfflineProvider(undefined) }
  setOfflineProvider(async () => { throw new Error('offline') })
  try { await assert.rejects(offlineLookup('shore', 'shore'), /offline/) } finally { setOfflineProvider(undefined) }
})

test('personal glosses, custom TSV entries and exam labels keep precedence in the data a card reads', () => {
  const text = 'We had to postpone the walk until Friday. The tide was low.'
  const file = annotate(annotate(createFile('Notes', text), anchorAt(text, text.indexOf('postpone'), text.indexOf('postpone') + 8), 'word'),
    anchorAt(text, text.indexOf('tide'), text.indexOf('tide') + 4), 'word')
  const custom = parseDictionary('tide\t潮汐（自定义）\tn.\ttaɪd\tA custom line.')
  const [postpone, tide] = file.annotations
  assert.equal(tide.anchor.quote, 'tide')
  // A custom TSV line overrides the starter entry and still lemmatises inflected forms for the card.
  assert.equal(lookup('tides', custom)?.example, 'A custom line.')
  assert.equal(lookup('tide')?.gloss, '潮汐，潮水')
  assert.equal(lookup('postponed')?.gloss, '推迟，延期')
  assert.equal(lookup('postponed', custom), undefined)
  const own = editMark(file, postpone.id, { vocabulary: { lemma: 'defer', gloss: '我自己的释义' } })
  assert.equal(labelFor(own.annotations.find(m => m.id === postpone.id)!, custom), 'defer')
  // Exam tags come only from the bundled lists and the normalized lemma; nothing offline is consulted.
  const cet4 = list('cet4.txt'), cet6 = list('cet6.txt')
  for (const [word, in4, in6] of [['postpone', true, true], ['account', true, false], ['tarnish', false, false], ['defer', false, false]] as const) {
    assert.equal(cet4.has(normalizeWord(word)), in4, word)
    assert.equal(cet6.has(normalizeWord(word)), in6, word)
  }
  assert.equal(cet4.size, 3849)
  assert.equal(cet6.size, 5407)
})

test('a strict exam hides vocabulary exactly as before while the offline list is available', () => {
  const text = 'The tide receded before dawn.'
  const file = annotate(createFile('Exam', text), anchorAt(text, 4, 8), 'word')
  const { provider } = spy(words => words.map(word => entry(word)))
  setOfflineProvider(provider)
  try {
    const task = buildTask(parseQuestions('1. Why? A) Low B) High').items, 'strict', file.reading)
    assert.ok(examLocked(task))
    assert.deepEqual(occurrences({ ...file, task }), [])
    assert.equal(occurrences({ ...file, task: { ...task, submittedAt: now() } }).length, 1)
  } finally { setOfflineProvider(undefined) }
})

test('the host answers nulls for a missing or damaged list, warns once, and serves real definitions when present', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'margin-ecdict-'))
  const warnings: string[] = []
  const original = console.warn
  console.warn = (message: string) => { warnings.push(message) }
  try {
    const missing = hostDefine(join(dir, 'absent.bin'))
    assert.deepEqual(await missing(['postpone', 'shore']), [null, null])
    assert.deepEqual(await missing(['postpone']), [null])
    assert.deepEqual(await missing([]), [])
    assert.equal(warnings.length, 1)
    await writeFile(join(dir, 'broken.bin'), Uint8Array.of(1, 2, 3))
    const damaged = hostDefine(join(dir, 'broken.bin'))
    assert.deepEqual(await damaged(['postpone', 'shore']), [null, null])
    assert.equal(warnings.length, 2)
    assert.ok(dictionaryPath.replace(/\\/gu, '/').endsWith('/resources/dictionary/ecdict-full.bin'), dictionaryPath)
    if (!existsSync(dictionaryPath)) return
    const define = hostDefine()
    const [postpone, postponed, polish, miss] = await define([' postpone ', 'postponed', 'POLISH', 'notaword-xyz'])
    assert.equal(postpone?.source, 'ecdict')
    assert.match(postpone!.translation, /延期/)
    assert.match(postponed!.translation, /延期/)
    assert.match(polish!.translation, /波兰/)
    assert.equal(miss, null)
    // Non-strings are ignored and positions are preserved.
    assert.deepEqual((await define(['shore', 7 as unknown as string])).map(r => r?.word ?? null), ['shore', null])
    const index = await openDictionary()
    assert.equal(index.entries, 770238)
    assert.equal(index.stats().loadedChunks, 0)
    assert.equal((await dictionaryHandler(index)(['take into account']))[0]?.translation, '重视, 考虑')
    await assert.rejects(openDictionary(join(dir, 'broken.bin')), /无效/)
  } finally { console.warn = original; await rm(dir, { recursive: true, force: true }) }
})

test('offline candidates respect the host limit independently without truncation', async () => {
  const { provider, calls } = spy(words => words.map(word => entry(word)))
  setOfflineProvider(provider)
  try {
    const edge = 'a'.repeat(120), long = edge + 'b'
    assert.deepEqual(await offlineLookup(edge, long), entry(edge))
    assert.deepEqual(await offlineLookup(long, 'Took'), entry('took'))
    const stem = 'a'.repeat(118)
    assert.deepEqual(await offlineLookup(long, stem + ' … b'), entry(stem + ' b'))
    assert.equal(await offlineLookup(long, long), null)
    assert.deepEqual(calls, [[edge], ['took'], [stem + ' b']])
  } finally { setOfflineProvider(undefined) }
})
