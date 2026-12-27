import assert from 'node:assert/strict'
import { test } from 'node:test'
import { annotate, createFile, now, uid } from '../src/core/model.ts'
import { anchorAt } from '../src/core/text.ts'
import { glossIndex, highlightRanges, occurrences, vocabulary } from '../src/core/vocabulary.ts'
import { directCall } from '../src/host/direct.ts'

test('prepared defaults cannot attach a conversation, tools or workspace to a plain question', async () => {
  const route = { provider: 'local', model: 'sample' }
  let count = 0
  const result = await directCall({
    selection: () => route,
    prepareCall: async () => ({
      config: { ...route, sessionId: 'old', tools: ['old'], workspace: 'old', workspaceId: 'old', messages: [], system: 'old' },
      async *stream(options) {
        count++
        assert.deepEqual(Object.keys(options).sort(), ['messages', 'model', 'provider', 'signal', 'system'])
        assert.equal(options.system, '规则')
        assert.equal(options.messages.length, 1)
        yield { type: 'text-delta', text: '提示' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  }, { system: '规则', user: '问题' }, new AbortController().signal)
  assert.equal(result.ok, true)
  assert.equal(count, 1)
})

test('a restored copy with identical mark IDs cannot supply an answer for the retained original', () => {
  const text = 'A running total helps.'
  const file = annotate(createFile('Ledger', text), anchorAt(text, 2, 15), 'phrase')
  const [mark] = file.annotations
  const copy = { ...file, article: { ...file.article, id: uid(), copyOf: file.article.id } }
  copy.feedback = [{ id: uid(), turnId: uid(), anchor: mark.anchor, parentId: null, annotationId: mark.id,
    question: '什么意思？', message: '累计数', kind: 'comment', source: 'assistant', decision: 'reply', createdAt: now() }]
  const [original] = occurrences(file), [restored] = occurrences(copy)
  const answers = new Map([[restored, glossIndex(copy).get(mark.id)!]])
  const search = { search: '累计' }
  assert.deepEqual(vocabulary([original, restored], search, item => answers.get(item)), [])
  assert.equal(vocabulary([restored], search, item => answers.get(item))[0].viaGloss, true)
  assert.deepEqual(highlightRanges('  🙂\n  累计数', '累计'), [{ index: 7, length: 2 }])
})
