// One session-less request to whatever model DSH has selected:
// agentDefaultModel.currentSelection() → llm.prepareCall() → call.stream().
// No session, tools or workspace; at most one preparation and one stream; never
// a retry and never a silent switch to a conversation. Failures say whether the
// request may have reached the model, so the caller can word the recovery.
import { randomUUID } from 'node:crypto'
import { directBudget } from './directContext.ts'

export type DirectRoute = { provider: string; model: string }
export type DirectChunk = {
  type: string
  index?: number
  blockType?: string
  text?: string
  block?: { type?: string; text?: string }
  usage?: Record<string, number>
  reason?: { kind?: string }
}
export interface DirectCall {
  config: Record<string, unknown>
  stream(options: { system: string; messages: unknown[]; signal: AbortSignal }): AsyncIterable<DirectChunk>
}
export interface DirectDeps {
  selection(): DirectRoute
  prepareCall(route: DirectRoute, signal: AbortSignal): Promise<DirectCall>
}
export type DirectMetrics = { calls: number; firstTextMs: number | null; usage: Record<string, number> | null; cacheEvents: number | null }
export type DirectStage = 'capability' | 'route' | 'prepare' | 'stream' | 'empty' | 'truncated' | 'timeout' | 'aborted'
export type DirectOutcome =
  | { ok: true; text: string; metrics: DirectMetrics }
  | { ok: false; stage: DirectStage; error: string; metrics: DirectMetrics; sent: boolean }
export type DirectPacketInput = { system: string; user: string }

const defaultTimeoutMs = 120_000
const unsent = (reason: string) => reason + '未发送，可直接重问。'
const sent = (reason: string) => reason + '已发送但未完成，未写入。'
const words: Record<DirectStage, (sent: boolean) => string> = {
  capability: () => unsent('此 DSH 没有可用的模型。'),
  route: () => unsent('未能确定 DSH 当前使用的模型，请在 DSH 里选择模型后再问。'),
  prepare: () => unsent('未能连接 DSH 的模型，请检查 DSH 的模型与登录状态后再问。'),
  stream: delivered => delivered ? sent('回答中途断开。') : unsent('DSH 未能开始回答，请检查模型与网络后再问。'),
  empty: () => sent('模型没有返回文字。'),
  truncated: () => sent('回答没有完整结束，可以要求更简短的回答后再问。'),
  timeout: () => sent('等待回答超时，已停止。'),
  aborted: () => '回答已取消，未写入。',
}
const cacheKey = /cache/iu

export async function directCall(deps: DirectDeps, packet: DirectPacketInput, signal: AbortSignal,
  options: { timeoutMs?: number; maxChars?: number } = {}): Promise<DirectOutcome> {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs
  const maxChars = options.maxChars ?? directBudget.outputChars
  const metrics: DirectMetrics = { calls: 0, firstTextMs: null, usage: null, cacheEvents: null }
  const fail = (stage: DirectStage, delivered = false): DirectOutcome => ({ ok: false, stage, error: words[stage](delivered), metrics, sent: delivered })

  if (signal.aborted) return fail('aborted')
  let route: DirectRoute
  try {
    const chosen = deps.selection()
    if (!chosen || typeof chosen.provider !== 'string' || typeof chosen.model !== 'string') throw Error('route')
    route = { provider: chosen.provider, model: chosen.model }
  } catch { return fail('route') }

  // Our own timeout, merged with the caller's cancellation. Nothing here retries.
  const limit = AbortSignal.timeout(timeoutMs)
  const merged = AbortSignal.any([signal, limit])
  let timedOut = false
  limit.addEventListener('abort', () => { timedOut = true }, { once: true })
  const stopped = () => merged.aborted ? fail(timedOut ? 'timeout' : 'aborted', true) : null

  let call: DirectCall
  try { call = await deps.prepareCall(route, merged) }
  catch { return merged.aborted ? fail(timedOut ? 'timeout' : 'aborted') : fail('prepare') }
  if (merged.aborted) return fail(timedOut ? 'timeout' : 'aborted')

  const messages = [{ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: packet.user }] }]
  let iterator: AsyncIterator<DirectChunk>
  try {
    metrics.calls = 1
    const { tools, sessionId, workspace, workspaceId, ...config } = call.config
    iterator = call.stream({ ...config, system: packet.system, messages, signal: merged })[Symbol.asyncIterator]()
  } catch { return merged.aborted ? fail(timedOut ? 'timeout' : 'aborted', true) : fail('stream') }

  // From the first pull onwards the request may have reached the model.
  const blocks = new Map<number, string>()
  let usages = 0, finish: string | null = null, started = 0, done = false, over = false
  try {
    started = performance.now()
    while (true) {
      const { value, done: ended } = await iterator.next()
      if (ended) { done = true; break }
      const chunk = value
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        if (chunk.text) {
          metrics.firstTextMs ??= performance.now() - started
          const index = chunk.index ?? 0
          blocks.set(index, (blocks.get(index) ?? '') + chunk.text)
          if (blocks.get(index)!.length > maxChars) { over = true; break }
        }
      } else if (chunk.type === 'block-end' && chunk.block && typeof chunk.block.text === 'string' &&
          (chunk.block.type === undefined || chunk.block.type === 'text')) {
        // The whole block: a fallback only when no delta carried it, never a second copy.
        const index = chunk.index ?? 0
        if (!blocks.get(index)) blocks.set(index, chunk.block.text)
        if (blocks.get(index)!.length > maxChars) { over = true; break }
      } else if (chunk.type === 'usage' && chunk.usage && typeof chunk.usage === 'object') {
        metrics.usage = { ...chunk.usage }
        metrics.cacheEvents = (metrics.cacheEvents ?? 0) + (Object.keys(chunk.usage).some(key => cacheKey.test(key)) ? 1 : 0)
        usages++
      } else if (chunk.type === 'finish') {
        finish = chunk.reason?.kind ?? null
        if (finish === 'error') throw Error('stream')
        break
      }
      if (merged.aborted) break
    }
  } catch {
    if (merged.aborted) return stopped()!
    return fail('stream', true)
  } finally {
    // Release the underlying stream whenever we did not read it to the end.
    if (!done) await iterator.return?.().catch(() => {})
  }
  if (merged.aborted) return stopped()!
  const text = [...blocks.keys()].sort((a, b) => a - b).map(i => blocks.get(i)!).join('\n').trim()
  if (over || text.length > maxChars || (finish !== null && finish !== 'stop')) return fail('truncated', true)
  if (finish === null) return fail('truncated', true)
  if (!text) return fail('empty', true)
  return { ok: true, text, metrics: { ...metrics, usage: metrics.usage, cacheEvents: usages ? metrics.cacheEvents : null } }
}

/** Production wiring from the DSH context. Returns null when a capability is missing; never throws. */
export function directDeps(ctx: unknown): DirectDeps | null {
  try {
    if (!ctx || typeof ctx !== 'object') return null
    const source = ctx as { reflect?: { get?(name: string): unknown } } & Record<string, unknown>
    // Services outside `inject` are read through reflect.get, the DSH way to
    // reach an optional capability; a plain object in tests exposes them directly.
    const pick = (name: string): unknown => {
      try {
        const via = source.reflect?.get
        const found = typeof via === 'function' ? via.call(source.reflect, name) : undefined
        if (found !== undefined) return found
      } catch { /* fall through to a direct read */ }
      try { return source[name] } catch { return undefined }
    }
    const model = pick('agentDefaultModel'), llm = pick('llm')
    const selection = model && typeof model === 'object' ? (model as { currentSelection?: unknown }).currentSelection : undefined
    const prepareCall = llm && typeof llm === 'object' ? (llm as { prepareCall?: unknown }).prepareCall : undefined
    if (typeof selection !== 'function' || typeof prepareCall !== 'function') return null
    return {
      selection: () => selection.call(model) as DirectRoute,
      prepareCall: (route, signal) => prepareCall.call(llm, route, signal) as Promise<DirectCall>,
    }
  } catch { return null }
}
