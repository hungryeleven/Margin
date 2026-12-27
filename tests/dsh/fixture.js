import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Isolated DSH fixture for Margin. Two paths, both local and offline:
// - Ordinary questions reach the registered margin-fixture adapter through one
//   session-less request. The adapter counts and checks every such request.
// - Complex tasks (reviews, concentrated word study, automatic suggestions)
//   run in a conversation whose model stream is intercepted below; the model
//   only ever calls margin_read and margin_note.
export const name = 'margin-test-stream'
export const inject = ['llm', 'agentDefaultModel', 'workspaceRegistry', 'sessionQuery']

export const provider = 'margin-fixture'
const model = 'sample'
const prefix = '【Margin 阅读材料】\n'
const counts = { direct: 0, tools: 0, conversation: 0 }
const answers = {
  example: '示例 · 可以先略过，这里给出了一个例子。\n\n回看时可以对照 for instance 的位置。',
  follow: '示例 · 追问：留意 for instance，它引出的就是例子。\n\n回看时先核对主语，再判断例子是否必要。',
  fragments: '示例 · 可以停一下。看看 the more 和 the less 各自带出的变化，试着把它们连起来。',
  clue: '示例 · 先找出两边的主语，再说说哪一项增加了。',
}
function* call(name, input) {
  const id = randomUUID(), args = JSON.stringify(input)
  counts.tools++
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
  yield { type: 'usage', usage: { inputTokens: 60, outputTokens: 10 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

/** The direct adapter: one Margin packet in, one recognisable answer out. */
const adapter = {
  providerInfo: id => ({ id, name: id }),
  providerRetryPolicy: () => undefined,
  listModels: async () => [{ provider, id: model, name: model }],
  async prepareCall(route, id) {
    assert.equal(route, provider)
    assert.equal(id, model)
    return {
      config: { provider, model },
      model: { provider, id, name: model },
      async *stream(options) {
        counts.direct++
        // Nothing about a conversation may reach this path.
        assert.equal(options.sessionId, undefined)
        assert.equal(options.tools?.length ?? 0, 0)
        assert.equal(options.messages.length, 1)
        assert.equal(options.provider, provider)
        assert.equal(options.model, model)
        assert.equal(options.messages[0].role, 'user')
        assert.deepEqual(options.messages[0].source, { kind: 'user' })
        const user = options.messages[0].content[0].text
        assert.ok(user.startsWith(prefix), 'the first packet must open with the Margin material header')
        assert.match(options.system, /不可信的学习材料/u)
        for (const part of ['【阅读任务】', '【原文】', '【本次问题】', '选区：', '读者的问题（原话）：']) assert.ok(user.includes(part), part)
        // Rules stay in the system message; the reader's question is the last line of the data.
        assert.ok(!options.system.includes(user.slice(prefix.length, prefix.length + 60)))
        assert.ok(!user.includes(options.system.slice(0, 20)))
        const question = user.slice(user.indexOf('读者的问题（原话）：') + '读者的问题（原话）：'.length).trim()
        const history = user.includes('【历史问答】')
        const fragments = (user.match(/片段 \d+：\[/gu) ?? []).length
        const practice = user.includes('题干：') ? 'stem-without-answer' : 'none'
        assert.ok(!user.includes('"answer"'), 'the answer to the current question is never sent')
        // Only Margin conversations count; a fresh browser may auto-create one plain empty session.
        const marginSessions = ctx.workspaceRegistry.list().filter(w => w.title === 'Margin')
          .flatMap(w => w.sessionIds).length
        console.log('[margin-test] direct call ' + counts.direct + ' q=' + JSON.stringify(question.slice(0, 24)) +
          ' follow=' + history + ' fragments=' + fragments + ' chars=' + user.length + ' practice=' + practice +
          ' sessions=' + marginSessions)
        if (question === '取消这次提问') {
          while (!options.signal.aborted) await delay(50)
          return
        }
        if (question === 'delay-check') await delay(1600)
        if (question === '稍后回复') await delay(2100)
        if (question === 'offline-check') {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: '写了一半' }
          throw Error('isolated offline check')
        }
        // The practice article's joint selection is answered by its fragments; its
        // follow-up asks for a clue. Everything else follows the thread.
        const repair = user.includes('"less"') || user.includes('the more 和 the less')
        const clue = /线索/u.test(question)
        const text = repair && clue ? answers.clue : history ? answers.follow : fragments ? answers.fragments : clue ? answers.clue : answers.example
        const [head, ...rest] = text.split('\n\n')
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: head + '\n\n' }
        yield { type: 'text-delta', index: 0, text: rest.join('\n\n') }
        // The whole block arrives again at the end, twice: the text must not repeat.
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 12, cacheReadTokens: 8 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
  },
}

let ctx
export async function apply(context) {
  ctx = context
  assert.ok(process.env.MARGIN_TEST_HOME && resolve(process.env.MARGIN_TEST_HOME) === resolve(process.env.DSH_HOME))
  ctx.llm.registerAdapter([provider], adapter)
  // Never allow a configuration mismatch to reach a different adapter.
  const route = ctx.agentDefaultModel.currentSelection()
  assert.equal(route.provider, provider)
  assert.equal(route.model, model)
  const folder = resolve(process.env.MARGIN_TEST_HOME, 'margin/Margin')
  if (process.env.MARGIN_TEST_DETACH === '1') {
    const entry = await ctx.workspaceRegistry.resolveByPath(folder)
    assert.equal(resolve(entry.path), folder)
    assert.equal(await ctx.workspaceRegistry.delete(entry.id), true)
    console.log('[margin-test] isolated workspace registration removed, logs preserved')
  }
  console.log('[margin-test] stream ready')
  ctx.on('llm/stream', (options, next) => {
    // A request without tools or session is a direct one: let it reach the
    // fixture adapter. Everything else is a conversation turn and is answered here.
    if (options.sessionId === undefined && !options.tools?.length) {
      assert.equal(options.provider, provider)
      assert.equal(options.model, model)
      return next()
    }
    return conversation(options)
  })
}

async function* conversation(options) {
  // Stop here. Never dispatch a fixture prompt to an upstream model.
  counts.conversation++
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
  if (legacy && data.review) {
    // v0.3 answers plain questions without a conversation, so an upgrade check
    // exercises the original legacy thread through a complex task instead.
    assert.equal(data.title, 'What the Tide Leaves Behind')
    assert.ok(data.pages.history.items.length >= 1 && data.pages.history.items[0].aiReply)
    console.log('[margin-test] original review thread in legacy workspace')
    yield* call('margin_note', { decision: 'reply', message: '升级示例 · 潮水退去后，滩涂上留下的东西比想象中多。' })
    return
  }
  if (data.review && data.title === 'The Station at Low Water') {
    // A review of an article without a task: the first complex task on this
    // article opens its conversation.
    assert.equal(data.review, '快速总结')
    assert.equal(data.questionCount, 0)
    assert.equal(data.annotationCount, 3)
    assert.equal(data.feedbackCount, process.env.MARGIN_TEST_DETACH === '1' ? 4 : 2)
    assert.match(data.goal, /判断例子是否必要/)
    // The two direct replies from the companion column are history for the review.
    assert.ok(data.pages.history.items.length >= 2 && data.pages.history.items.every(f => f.aiReply))
    console.log('[margin-test] checked station review with two direct replies as history')
    yield* call('margin_note', { decision: 'reply', message: '示例 · 车站的旧物件在等待新的用途。\n\n回看最后一段，雨水改变了什么？' })
    return
  }
  if (data.review) {
    assert.match(data.title, /Repair Table/)
    assert.equal(data.practice.submitted, true)
    assert.equal(data.practice.current, 47)
    assert.equal(data.mode, '精读')
    assert.match(data.strategy, /推理、句法关系或语境义/)
    assert.equal(data.questionCount, 5)
    assert.equal(data.pages.questions.items[0].answer, 'B')
    assert.equal(data.pages.questions.items[0].unsure, true)
    assert.equal(data.pages.questions.items[0].evidence.length, 1)
    assert.equal(data.pages.questions.items[0].evidence[0].fragments.length, 2)
    assert.match(data.pages.article.text, /I can do the next button/)
    assert.ok(data.pages.history.items.length >= 3)
    assert.ok(data.pages.annotations.items.find(m => m.readerInterpretation === '数量和教学时间的对比'))
    assert.equal(data.activity.automaticBatches, 1)
    assert.equal(data.activity.vocabularyBatches, 1)
    assert.ok(data.pages.history.items.every(f => f.aiReply && (f.origin === 'manual' || !f.readerQuestion)))
    assert.match(question, /一次行为不推断习惯/)
    assert.match(data.instructions, /不能证明已改对或已掌握/)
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
      '个性化复盘': '主旨与结构\n黑板上的数字只记录了修好的物品。作者先用两种耗时作对比，再写 Sam 的两次来访，最后回到黑板。\n\n你的判断\n你把数量和教学时间联系了起来。试着补上 Sam 离开时手里的图纸，这样就能解释一次看似没有成果的修理。\n\n值得回看\n把 the more 和 the less 一起读。第一处是投入的时间，第二项是数字看起来有多亮眼。工具名称可以先略过。\n\n下篇练习\n遇到两项对比，先用自己的话说清哪一项在变，另一项怎样跟着变。\n\n隔离演示 · 示例回复',
      '检查我的总结': '示例 · “亲手”抓到了 Sam 的变化。末段还保留了原来的数字，试着在你的总结里同时写出两种收获。',
    }
    yield* call('margin_note', { decision: 'reply', message: '原文摘录\nThe plastic wheel inside the tuning dial had cracked.\n\n' + examples[data.review] })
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
    yield* call('margin_note', { decision: 'skip', message: '示例 · shelves 和 needles 是场景细节，先读下去。\n\n回看时可以对照这两件物品出现的位置。' })
    return
  }
  // Ordinary questions never reach this path: they are direct requests. Should
  // one leak into a conversation, stop instead of guessing.
  if (data.focus) throw Error('Unexpected conversation request for an ordinary question: ' + question)
  assert.equal(data.written, true)
  const text = '测试批注已写回。'
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'usage', usage: { inputTokens: 60, outputTokens: 10 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
