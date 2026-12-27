import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export const name = 'margin-direct-probe'
export const inject = ['llm', 'agentDefaultModel', 'sessionQuery']

export async function apply(ctx) {
  assert.ok(process.env.MARGIN_TEST_HOME && process.env.MARGIN_TEST_HOME === process.env.DSH_HOME)
  const provider = 'margin-fixture'
  const input = JSON.stringify({
    sentence: 'We can walk and talk if the path is dry and the wind is light.',
    selection: 'dry and the wind', question: '第二个 and 连接什么？',
  })
  const answer = '先找出 dry 和 light 各自在描述什么。'
  let calls = 0
  ctx.llm.registerAdapter([provider], {
    providerInfo: id => ({ id, name: id }),
    providerRetryPolicy: () => undefined,
    listModels: async () => [{ provider, id: 'sample', name: 'sample' }],
    async prepareCall(route, model) {
      assert.equal(route, provider)
      assert.equal(model, 'sample')
      return {
        model: { provider, id: model, name: model },
        async *stream(options) {
          calls++
          assert.equal(options.sessionId, undefined)
          assert.equal(options.tools?.length ?? 0, 0)
          assert.equal(options.messages.length, 1)
          assert.equal(options.messages[0].content[0].text, input)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: answer }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
          yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 12, cacheReadTokens: 8 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  })
  try {
    const route = ctx.agentDefaultModel.currentSelection()
    // Never allow a configuration mismatch to reach a different adapter.
    assert.equal(route.provider, provider)
    assert.equal(route.model, 'sample')
    assert.equal((await ctx.sessionQuery.listSessions()).length, 0)
    const signal = AbortSignal.timeout(3000)
    const start = performance.now()
    const call = await ctx.llm.prepareCall(route, signal)
    const messages = [{ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: input }] }]
    let first, usage, finish, text = ''
    for await (const chunk of call.stream({ ...call.config, system: '根据原句只给一条线索。', messages, signal })) {
      if (chunk.type === 'text-delta' && chunk.text) {
        first ??= performance.now() - start
        text += chunk.text
      }
      if (chunk.type === 'usage') usage = chunk.usage
      if (chunk.type === 'finish') finish = chunk.reason.kind
    }
    assert.equal(finish, 'stop')
    assert.equal(text, answer)
    assert.equal(calls, 1)
    assert.equal(usage?.cacheReadTokens, 8)
    assert.equal((await ctx.sessionQuery.listSessions()).length, 0)
    console.log('[margin-test] direct PASS fixture calls=1 sessions=0 firstTextMs=' + first.toFixed(2) + ' syntheticCacheRead=8')
  } catch (error) {
    console.log('[margin-test] direct FAIL ' + error.name + ' ' + error.stack.split('\n').find(line => line.includes('direct.js:')))
  }
}
