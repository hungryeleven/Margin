import { test } from 'node:test'
import assert from 'node:assert/strict'
import { directCall, directDeps, type DirectCall, type DirectChunk, type DirectDeps, type DirectOutcome } from '../src/host/direct.ts'
import { Coach } from '../src/host/coach.ts'
import { wireDirect } from '../src/host/index.ts'

const packet = { system: '根据原句只给一条线索。', user: '【Margin 阅读材料】\n原句 We can walk and talk.\n读者的问题：第二个 and 连接什么？' }
const answer = '先找出 dry 和 light 各自在描述什么。'
const delta = (index: number, text: string): DirectChunk => ({ type: 'text-delta', index, text })
const block = (index: number, text: string, type = 'text'): DirectChunk => ({ type: 'block-end', index, block: { type, text } })
const usage = (values: Record<string, number>): DirectChunk => ({ type: 'usage', usage: values })
const finish = (kind: string): DirectChunk => ({ type: 'finish', reason: { kind } })
const normal: DirectChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' }, delta(0, answer), block(0, answer), usage({ inputTokens: 50, outputTokens: 12, cacheReadTokens: 8 }), finish('stop'),
]

/** Fake DSH: records every preparation and stream, serves scripted chunks, honours the signal. */
function fake(chunks: DirectChunk[] | ((options: { signal: AbortSignal }) => AsyncGenerator<DirectChunk>), prepare?: (signal: AbortSignal) => Promise<DirectCall>) {
  const log = { prepares: 0, streams: 0, options: [] as Record<string, unknown>[], released: 0 }
  const deps: DirectDeps = {
    selection: () => ({ provider: 'margin-fixture', model: 'sample' }),
    async prepareCall(route, signal) {
      log.prepares++
      assert.deepEqual(route, { provider: 'margin-fixture', model: 'sample' })
      assert.ok(signal instanceof AbortSignal)
      return prepare ? prepare(signal) : {
        config: { provider: route.provider, model: route.model },
        async *stream(options) {
          log.streams++
          log.options.push(options)
          try {
            if (typeof chunks === 'function') yield* chunks(options)
            else for (const chunk of chunks) {
              if (options.signal.aborted) throw options.signal.reason
              yield chunk
            }
          } finally { log.released++ }
        },
      }
    },
  }
  return { deps, log }
}
type Failure = Exclude<DirectOutcome, { ok: true }>
function failure(result: DirectOutcome): Failure {
  if (result.ok) throw Error('expected a failure, got: ' + result.text)
  return result
}
const sleeping = (options: { signal: AbortSignal }) => new Promise<never>((_, reject) => {
  options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
})

test('one preparation and one stream assemble multi-block text exactly once; duplicates and block-end never repeat', async () => {
  const { deps, log } = fake([
    { type: 'block-start', index: 0, blockType: 'text' }, delta(0, '先找出'), delta(0, ' dry 和 light'),
    block(0, '先找出 dry 和 light'), block(0, '先找出 dry 和 light'), block(0, '先找出 dry 和 light'),
    { type: 'block-start', index: 1, blockType: 'text' }, delta(1, '各自在描述什么。'), block(1, '各自在描述什么。'),
    usage({ inputTokens: 50, outputTokens: 12 }), usage({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 8, cacheWriteTokens: 2 }),
    finish('stop'), finish('stop'), block(0, '先找出 dry 和 light'),
  ])
  const result = await directCall(deps, packet, new AbortController().signal)
  assert.ok(result.ok)
  assert.equal(result.text, '先找出 dry 和 light\n各自在描述什么。')
  assert.equal(log.prepares, 1)
  assert.equal(log.streams, 1)
  assert.equal(result.metrics.calls, 1)
  assert.equal(typeof result.metrics.firstTextMs, 'number')
  assert.equal(result.metrics.usage?.cacheReadTokens, 8)
  assert.equal(result.metrics.cacheEvents, 1)
  assert.equal(log.released, 1)
  const options = log.options[0]!
  assert.deepEqual(Object.keys(options).sort(), ['messages', 'model', 'provider', 'signal', 'system'])
  assert.equal(options.system, packet.system)
  assert.equal(options.provider, 'margin-fixture')
  assert.equal(options.model, 'sample')
  assert.equal(options.config, undefined)
  const messages = options.messages as Record<string, unknown>[]
  assert.equal(messages.length, 1)
  assert.match(messages[0]!.id as string, /^[0-9a-f-]{36}$/u)
  assert.equal(messages[0]!.role, 'user')
  assert.deepEqual(messages[0]!.source, { kind: 'user' })
  assert.deepEqual(messages[0]!.content, [{ type: 'text', text: packet.user }])
  assert.ok(!JSON.stringify(options).includes('sessionId') && !('tools' in options) && !('workspace' in options))
})

test('block-end text is a fallback, not a second copy; without usage events metrics stay null', async () => {
  const quiet = fake([{ type: 'block-start', index: 0, blockType: 'text' }, block(0, answer), finish('stop')])
  const result = await directCall(quiet.deps, packet, new AbortController().signal)
  assert.ok(result.ok)
  assert.equal(result.text, answer)
  assert.equal(result.metrics.firstTextMs, null)
  assert.equal(result.metrics.usage, null)
  assert.equal(result.metrics.cacheEvents, null)
  const once = fake([delta(0, 'A'), block(0, 'A'), finish('stop')])
  const single = await directCall(once.deps, packet, new AbortController().signal)
  assert.ok(single.ok)
  assert.equal(single.text, 'A')
  const indexed = fake([block(2, 'C'), block(0, 'A'), { type: 'block-start', index: 1, blockType: 'text' }, delta(1, 'B'), block(1, 'B'), usage({ inputTokens: 3, outputTokens: 3 }), finish('stop')])
  const ordered = await directCall(indexed.deps, packet, new AbortController().signal)
  assert.ok(ordered.ok)
  assert.equal(ordered.text, 'A\nB\nC')
  assert.equal(ordered.metrics.cacheEvents, 0)
})

test('a stream that throws halfway fails as sent, with no retry and no second preparation', async () => {
  const midway = fake([delta(0, 'partial'), finish('error'), delta(0, 'late')])
  const result = failure(await directCall(midway.deps, packet, new AbortController().signal))
  assert.equal(result.stage, 'stream')
  assert.equal(result.sent, true)
  assert.match(result.error, /已发送但未完成，未写入/)
  assert.equal(midway.log.streams, 1)
  assert.equal(midway.log.prepares, 1)
  assert.equal(midway.log.released, 1)
  const thrown = fake(options => (async function* () { yield delta(0, 'x'); await sleeping(options); throw Error('socket hang up') })(),
    signal => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
  const control = new AbortController()
  const preparing = directCall(thrown.deps, packet, control.signal)
  setTimeout(() => control.abort(), 5)
  const prepared = failure(await preparing)
  assert.equal(prepared.stage, 'aborted')
  assert.equal(prepared.sent, false)
  assert.equal(prepared.metrics.calls, 0)
  assert.equal(thrown.log.prepares, 1)
  assert.equal(thrown.log.streams, 0)
})

test('too long, cut off or unfinished answers are truncated; nothing is written', async () => {
  for (const [chunks, options] of [
    [[delta(0, '一二三四五六七八九十'), delta(0, '一二三四五六七八九十'), finish('stop')], { maxChars: 12 }],
    [[delta(0, answer), finish('max-tokens')], {}],
    [[delta(0, answer), finish('tool-calls')], {}],
    [[delta(0, answer), finish('length')], {}],
    [[delta(0, answer)], {}],
  ] as const) {
    const { deps, log } = fake([...chunks])
    const result = failure(await directCall(deps, packet, new AbortController().signal, options))
    assert.equal(result.stage, 'truncated', JSON.stringify(chunks.at(-1)))
    assert.equal(result.sent, true)
    assert.equal(log.streams, 1)
    assert.equal(log.released, 1)
  }
  const edge = fake([delta(0, '一二三四五六七八九十'), delta(0, '一二三四五六七八九十'), finish('stop')])
  assert.ok(await directCall(edge.deps, packet, new AbortController().signal, { maxChars: 20 }))
  const spaces = fake([delta(0, '  \n '), finish('stop')])
  assert.equal(failure(await directCall(spaces.deps, packet, new AbortController().signal)).stage, 'empty')
  const none = fake([finish('stop')])
  assert.equal(failure(await directCall(none.deps, packet, new AbortController().signal)).stage, 'empty')
  const tool = fake([{ type: 'block-start', index: 0, blockType: 'tool-call' }, block(0, '{"x":1}', 'tool-call'), finish('stop')])
  assert.equal(failure(await directCall(tool.deps, packet, new AbortController().signal)).stage, 'empty')
})

test('cancelling and timing out stop the iteration, release the stream and report as sent', async () => {
  const control = new AbortController()
  const cancelled = fake(options => (async function* () { yield delta(0, 'first'); await sleeping(options) })())
  const running = directCall(cancelled.deps, packet, control.signal)
  await new Promise(resolve => setTimeout(resolve, 10))
  control.abort()
  const result = failure(await running)
  assert.equal(result.stage, 'aborted')
  assert.equal(result.sent, true)
  assert.match(result.error, /已取消，未写入/)
  assert.equal(cancelled.log.released, 1)
  assert.equal(cancelled.log.streams, 1)

  const slow = fake(options => (async function* () { yield delta(0, 'first'); await sleeping(options) })())
  const timed = failure(await directCall(slow.deps, packet, new AbortController().signal, { timeoutMs: 30 }))
  assert.equal(timed.stage, 'timeout')
  assert.equal(timed.sent, true)
  assert.match(timed.error, /超时/)
  assert.equal(slow.log.released, 1)
  assert.ok(timed.metrics.firstTextMs !== null)

  const stalled = fake([], signal => sleeping({ signal }))
  const waited = failure(await directCall(stalled.deps, packet, new AbortController().signal, { timeoutMs: 15 }))
  assert.equal(waited.stage, 'timeout')
  assert.equal(waited.sent, false)
  assert.equal(waited.metrics.calls, 0)
  assert.equal(stalled.log.streams, 0)
})

test('routing and preparation failures never send anything', async () => {
  const { deps, log } = fake(normal)
  const routed = failure(await directCall({ ...deps, selection: () => { throw Error('config') } }, packet, new AbortController().signal))
  assert.equal(routed.stage, 'route')
  assert.equal(routed.sent, false)
  assert.equal(log.prepares, 0)
  const malformed = failure(await directCall({ ...deps, selection: () => ({}) as never }, packet, new AbortController().signal))
  assert.equal(malformed.stage, 'route')
  const offline = fake(normal, async () => { throw Error('offline') })
  const result = failure(await directCall(offline.deps, packet, new AbortController().signal))
  assert.equal(result.stage, 'prepare')
  assert.equal(result.sent, false)
  assert.match(result.error, /未发送，可直接重问/)
  assert.ok(!result.error.includes('offline'))
  assert.equal(offline.log.streams, 0)
  const refused = fake([], async () => ({ config: {}, stream: () => { throw Error('INVALID_PREPARED_CALL') } }))
  const result2 = failure(await directCall(refused.deps, packet, new AbortController().signal))
  assert.equal(result2.stage, 'stream')
  assert.equal(result2.sent, false)
  assert.equal(result2.metrics.calls, 1)
})

test('directDeps accepts a plain or cordis-like context, needs both capabilities and never throws', async () => {
  const currentSelection = () => ({ provider: 'p', model: 'm' })
  const prepareCall = async () => ({ config: {}, stream: () => (async function* () {})() })
  assert.equal(directDeps({}), null)
  assert.equal(directDeps(null), null)
  assert.equal(directDeps(undefined), null)
  assert.equal(directDeps('ctx'), null)
  assert.equal(directDeps({ llm: { prepareCall } }), null)
  assert.equal(directDeps({ agentDefaultModel: { currentSelection } }), null)
  assert.equal(directDeps({ llm: { prepareCall: 'yes' }, agentDefaultModel: { currentSelection } }), null)
  assert.equal(directDeps({ llm: { prepareCall }, agentDefaultModel: { currentSelection: 42 } }), null)
  const plain = directDeps({ llm: { prepareCall }, agentDefaultModel: { currentSelection } })
  assert.ok(plain)
  assert.deepEqual(plain.selection(), { provider: 'p', model: 'm' })
  assert.ok((await plain.prepareCall({ provider: 'p', model: 'm' }, new AbortController().signal)).config !== undefined)
  // A cordis context only exposes undeclared services through reflect.get.
  const ctx = new Proxy({}, { get: (_target, prop) => { if (prop === 'reflect') return { get: (name: string) => name === 'llm' ? { prepareCall } : name === 'agentDefaultModel' ? { currentSelection } : undefined }; throw Error('cannot get property "' + String(prop) + '" without inject') } })
  assert.ok(directDeps(ctx))
  assert.equal(directDeps({ reflect: { get: () => undefined } }), null)
  assert.equal(directDeps({ reflect: { get: () => { throw Error('boom') } } }), null)
  assert.equal(directDeps({ reflect: null, llm: { prepareCall }, agentDefaultModel: { currentSelection } }) !== null, true)
})

test('host wiring: the runner appears only with both services, may arrive later through inject and is withdrawn', async () => {
  const coach = () => new Coach({ ids: async () => [], read: async () => null, transaction: async () => { throw Error('unused') } } as never,
    { create: async () => 's', prompt: async () => {}, cancel() {} })
  assert.equal(wireDirect(coach(), {}), null)
  assert.equal(coach().direct, null)
  const currentSelection = () => ({ provider: 'p', model: 'm' })
  const prepareCall = async () => ({ config: { provider: 'p', model: 'm' },
    stream: () => (async function* () { yield delta(0, '直连'); yield finish('stop') })() })
  const services = { llm: { prepareCall }, agentDefaultModel: { currentSelection } }
  const wired = coach()
  const runner = wireDirect(wired, { reflect: { get: (name: string) => services[name as keyof typeof services] } })
  assert.ok(runner && wired.direct === runner)
  const outcome = await runner({ system: '规则', user: '材料', stats: { fullArticle: true, articleChars: 2, historyChars: 0, userChars: 2, totalChars: 4 } }, new AbortController().signal)
  assert.ok(outcome.ok && outcome.text === '直连')
  // Services that are absent at startup: the optional child fiber wires them when they exist.
  const late = coach()
  const host = {
    reflect: { get: () => undefined },
    inject(deps: string[], callback: (scoped: unknown) => unknown) {
      assert.deepEqual(deps, ['llm', 'agentDefaultModel'])
      return callback(host.scoped)
    },
    scoped: {} as unknown,
  }
  assert.equal(wireDirect(late, host), null)
  assert.equal(late.direct, null, 'without the capability the coach keeps the conversation path')
  const fiber = host.inject(['llm', 'agentDefaultModel'], scoped => { wireDirect(late, scoped); return () => { late.direct = null } }) as () => void
  assert.equal(late.direct, null)
  host.scoped = services
  host.inject(['llm', 'agentDefaultModel'], scoped => { wireDirect(late, scoped); return () => { late.direct = null } })
  assert.ok(late.direct, 'the capability arrived after loading')
  fiber()
  assert.equal(late.direct, null, 'and is withdrawn when a service goes away')
})

test('the stream stops on the first excess unit across blocks including separators', async () => {
  const signal = new AbortController().signal
  for (const last of [block(1, 'B'), delta(1, 'B')]) {
    const chunks = [delta(2, '🙂'), block(2, '🙂'), last]
    const edge = fake([...chunks, finish('stop')])
    const result = await directCall(edge.deps, packet, signal, { maxChars: 4 })
    assert.ok(result.ok && result.text === 'B\n🙂')
    const over = fake([...chunks, finish('error')])
    assert.equal(failure(await directCall(over.deps, packet, signal, { maxChars: 3 })).stage, 'truncated')
    assert.equal(over.log.released, 1)
  }
})
