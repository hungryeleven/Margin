import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const name = 'margin-test-stream'
export const inject = ['llm', 'workspaceRegistry', 'sessionQuery']

function* call(name, input) {
  const id = randomUUID(), args = JSON.stringify(input)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
  yield { type: 'usage', usage: { inputTokens: 60, outputTokens: 10 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

export async function apply(ctx) {
  assert.ok(process.env.MARGIN_TEST_HOME && resolve(process.env.MARGIN_TEST_HOME) === resolve(process.env.DSH_HOME))
  const folder = resolve(process.env.MARGIN_TEST_HOME, 'margin/Margin')
  if (process.env.MARGIN_TEST_DETACH === '1') {
    const entry = await ctx.workspaceRegistry.resolveByPath(folder)
    assert.equal(resolve(entry.path), folder)
    assert.equal(await ctx.workspaceRegistry.delete(entry.id), true)
    console.log('[margin-test] isolated workspace registration removed, logs preserved')
  }
  console.log('[margin-test] stream ready')
  ctx.on('llm/stream', async function* (options) {
    // Stop here. Never dispatch a fixture prompt to an upstream model.
    const messages = options.messages
    const workspaces = ctx.workspaceRegistry.list().filter(w => w.title === 'Margin')
    const legacy = process.env.MARGIN_TEST_LEGACY
    const ungrouped = legacy === '0.1.0'
    assert.equal(workspaces.length, ungrouped ? 0 : 1)
    const members = workspaces[0]?.sessionIds ?? []
    if (!ungrouped) assert.ok(members.length > 0)
    let count = 0
    for (const sid of members) {
      const view = await ctx.sessionQuery.observeSession(sid)
      try { if (view.projections?.values.agentPreset === 'margin') count++ }
      finally { view[Symbol.dispose]() }
    }
    console.log('[margin-test] workspace reading sessions=' + count + ', other=' + (members.length - count))
    const latest = messages.at(-1)
    const names = options.tools.map(t => t.name).sort().join(',')
    assert.equal(names, 'margin_locate,margin_note,margin_read')
    const user = messages.findLast(m => m.role === 'user' && m.source?.kind === 'user')
    const question = user?.content[0]?.text ?? ''
    if (question.includes('offline-check')) throw Error('isolated offline check')
    if (latest.role !== 'tool') {
      if (question === '稍后回复' || question === '取消这次提问') {
        console.log('[margin-test] deferred inline request')
        await delay(2100)
      }
      if (question === 'delay-check') await delay(1600)
      console.log('[margin-test] calling margin_read, three tools offered')
      yield* call('margin_read', {})
      return
    }
    assert.equal(latest.isError, false)
    const data = JSON.parse(latest.content[0].text)
    if (legacy && data.focus) {
      assert.match(data.focus.quote, /receded/)
      assert.equal(question, 'upgrade-check')
      console.log('[margin-test] original reading thread in legacy workspace')
      yield* call('margin_note', { decision: 'infer', message: '隔离示例 · 想一想水位的变化。' })
      return
    }
    if (data.review) {
      assert.match(data.title, /Repair Table/)
      assert.equal(data.practice.submitted, true)
      assert.equal(data.practice.current, 47)
      assert.equal(data.questionCount, 5)
      assert.equal(data.pages.questions.items[0].answer, 'B')
      assert.equal(data.pages.questions.items[0].unsure, true)
      assert.equal(data.pages.questions.items[0].evidence.length, 1)
      assert.equal(data.pages.questions.items[0].evidence[0].fragments.length, 2)
      assert.match(data.pages.article.text, /I can do the next button/)
      assert.ok(data.pages.history.items.length >= 3)
      assert.ok(data.pages.annotations.items.find(m => m.interpretation === '数量和教学时间的对比'))
      assert.ok(data.pages.annotations.items.find(m => m.fragments?.length === 2))
      assert.ok(Object.values(data.next).every(value => value === null))
      assert.ok(data.goal && data.mode && typeof data.progress.seconds === 'number')
      if (data.review === '检查我的总结') {
        assert.match(data.self, /亲手/)
        assert.ok(!question.includes(data.self))
      }
      console.log('[margin-test] checked whole article, task, history, self and recent edits for ' + data.review)
      const examples = {
        '快速总结': '示例 · 志愿者从统计修好的物品，转向同时关注来访者学会了什么。回看最后一段，黑板上的数字还在吗？',
        '个性化复盘': '主旨与结构\n黑板上的数字只记录了修好的物品。作者先用两种耗时作对比，再写 Sam 的两次来访，最后回到黑板。\n\n你的判断\n你把数量和教学时间联系了起来。试着补上 Sam 离开时手里的图纸，这样就能解释一次看似没有成果的修理。\n\n值得回看\n把 the more 和 the less 一起读。第一处是投入的时间，第二处是数字看起来有多亮眼。工具名称可以先略过。\n\n下篇练习\n遇到两项对比，先用自己的话说清哪一项在变，另一项怎样跟着变。\n\n隔离演示 · 示例回复',
        '检查我的总结': '示例 · “亲手”抓到了 Sam 的变化。末段还保留了原来的数字，试着在你的总结里同时写出两种收获。',
      }
      yield* call('margin_note', { decision: 'reply', message: examples[data.review] })
      return
    }
    if (data.newWords && question.includes('篇末集中查词')) {
      assert.deepEqual(data.newWords.map(item => item.word), ['Saturday'])
      assert.ok(!question.includes('Saturday'))
      assert.equal(data.practice.submitted,true)
      assert.equal(data.practice.current.number,47)
      assert.equal(data.focus.quote,'Saturday')
      console.log('[margin-test] checked vocabulary scope')
      yield* call('margin_note', { decision:'skip', message:'示例 · Saturday 表示星期六，是交代背景的时间信息。' })
      return
    }
    if (data.newWords) {
      assert.match(question, /智能伴读/)
      assert.equal(data.practice.current.number, 46)
      assert.equal(data.practice.submitted, true)
      assert.deepEqual(data.newWords.map(item => item.word), ['shelves', 'needles'])
      assert.ok(data.newWords.every(item => item.context.includes(item.word)))
      console.log('[margin-test] confirmed single batched suggestion')
      yield* call('margin_note', { decision: 'skip', message: '示例 · shelves 和 needles 是场景细节，先读下去。' })
      return
    }
    if (data.focus && data.title === 'What the Repair Table Could Not Count') {
      assert.equal(data.focus.annotationId, null)
      assert.equal(data.practice?.mode, 'strict')
      assert.equal(data.practice?.submitted, true)
      assert.equal(data.practice?.current?.number, 46)
      assert.equal(data.practice.current.answer, 'B')
      assert.match(data.practice.current.stem, /trouble Chen/)
      assert.ok(!data.before.includes('brass bell'))
      if (question === '这几个片段是什么关系？') {
        assert.deepEqual(data.focus.fragments.map(f => f.quote), ['more', 'less'])
        assert.equal(data.annotationCount, 0)
        assert.equal(data.discussion.length, 0)
        console.log('[margin-test] confirmed unmarked joint focus and current task')
      } else if (question === '先别解释，给我一条能自己推断的线索。') {
        assert.equal(data.discussion.length, 1)
        assert.deepEqual(data.focus.fragments.map(f => f.quote), ['more', 'less'])
        console.log('[margin-test] confirmed inline follow-up')
      } else if (question === '这里为什么转折？') {
        assert.match(data.focus.quote, /fixed.*\n\nThe figure/s)
        console.log('[margin-test] confirmed cross-paragraph selection')
      } else if (question === '稍后回复') {
        assert.equal(data.focus.quote, 'volunteers')
        console.log('[margin-test] confirmed pinned delayed context')
      } else throw Error('Unexpected practice request')
      yield* call('margin_note', { decision: 'infer', message: data.discussion.length
        ? '示例 · 先找出两边的主语，再说说哪一项增加了。'
        : '示例 · 可以停一下。看看 the more 和 the less 各自带出的变化，试着把它们连起来。' })
      return
    }
    if (data.focus) {
      const linked = data.overlapping.find(m => m.type === 'phrase')
      assert.deepEqual(linked.fragments.map(f => f.quote), ['so', 'that'])
      if (question === 'linked-check') {
        assert.equal(data.focus.annotationId, linked.id)
        assert.equal(data.focus.quote, 'so … that')
        assert.equal(data.fragmentContext, 'so tarnished that')
        assert.ok(!data.overlapping.some(m => m.quote === 'tarnished'))
        console.log('[margin-test] verified linked selection, gap and context')
        yield* call('margin_note', { decision: 'infer', kind: 'highlight', message: '测试流：留意程度与结果的联系。' })
        return
      }
      const follow = question.includes('线索')
      assert.ok(data.focus.quote.includes('a small brass bell'))
      assert.equal(data.latestSentence.quote, data.focus.quote)
      assert.ok(data.overlapping.find(m => m.type === 'word' && m.quote === 'tarnished'))
      assert.ok(data.overlapping.find(m => m.interpretation === '钟的用途发生变化'))
      if (follow) assert.ok(data.discussion[0]?.advice.includes('测试'))
      console.log('[margin-test] verified focus, nested word, personal understanding and follow-up=' + follow)
      yield* call('margin_note', {
        decision: follow ? 'infer' : 'skip',
        message: follow ? '测试流：留意 for example。' : '测试流：可以先略过，这里给出了一个例子。',
      })
      return
    }
    assert.equal(data.written, true)
    const text = '测试批注已写回。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 60, outputTokens: 10 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
}
