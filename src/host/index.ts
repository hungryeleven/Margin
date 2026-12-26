import { z } from 'zod'
import { idSchema, sourceSchema, type ReadingFile } from '../core/model.ts'
import { examLocked } from '../core/questions.ts'
import { maxRounds } from '../core/suggestions.ts'
import { Library } from '../core/library.ts'
import type { Ask } from '../core/port.ts'
import { DiskStore } from './disk.ts'
import { Coach } from './coach.ts'
import { nativeSessions, type NativeHost } from './native.ts'

type SessionEvent =
  | { type: 'user/message'; data: { source: { rpcId?: string } } }
  | { type: 'assistant/message'; data: { message: { content: { type: string; text?: string }[] } } }
  | { type: 'turn/end'; data: { reason: { kind: string } } }

interface Host extends NativeHost {
  reflect: { provide(name: string, api: object): unknown }
  connection: { rpc: { handle(channel: string, handler: (method: string, payload: unknown, signal: AbortSignal,
    peer: { principal: { kind: string } }) => Promise<unknown>): unknown } }
  on(name: 'session/event', listener: (session: { id: string }, event: SessionEvent) => void): unknown
}

const revision = z.int().positive()
const version = z.int().nonnegative()
export function makeHandler(library: Library, coach: Coach) {
  return async function dispatch(method: string, raw: unknown, signal: AbortSignal) {
    signal.throwIfAborted()
    const args = z.record(z.string(), z.unknown()).parse(raw)
    if (method === 'list') return library.list(sid => coach.archived(sid))
    if (method === 'create') return library.create(args.file as ReadingFile, z.boolean().optional().parse(args.archived))
    const id = idSchema.parse(args.id)
    switch (method) {
      case 'open': return library.open(id)
      case 'organize': await library.organize(id, revision.parse(args.revision), sourceSchema.parse(args.source)); return null
      case 'previous': return library.previous(id)
      case 'save': {
        const result = await library.save(id, revision.parse(args.revision), args.data as ReadingFile)
        const data = args.data as ReadingFile
        if (data.reading.assistance === 'silent' || examLocked(data.task)) {
          coach.stopAuto(id)
          coach.cancel(id)
        } else if (data.completion.finishedAt) coach.stopAuto(id)
        return result
      }
      case 'archive': {
        const link = z.boolean().optional().parse(args.link)
        const archived = z.boolean().parse(args.archived)
        const next = await library.archive(id, revision.parse(args.revision), archived)
        if (archived) { coach.stopAuto(id); coach.cancel(id) }
        if (link) {
          try { await coach.syncArchive(id, next) }
          catch (e) {
            const state = archived ? '文章已归档' : '文章已恢复'
            throw Error(state + '，会话尚未同步。' + (e instanceof Error ? e.message : '请重试。'))
          }
        }
        return null
      }
      case 'syncArchive': await coach.syncArchive(id, revision.parse(args.revision)); return null
      case 'ask': await coach.ask(args as Ask, signal); return null
      case 'startAuto': return coach.startAuto(id, revision.parse(args.revision), z.int().min(1).max(maxRounds).parse(args.rounds))
      case 'stopAuto': coach.stopAuto(id, idSchema.parse(args.token)); return null
      case 'state': return coach.state(id, version.parse(args.feedbackVersion))
      case 'cancel': coach.cancel(id); return null
      case 'unlink': return coach.unlink(id, revision.parse(args.revision))
      default: throw Error('不支持的 Margin 请求。')
    }
  }
}

export const name = 'margin'
export const inject = ['connection', 'sessionController', 'agents', 'workspaceRegistry', 'sessionQuery']
export function apply(ctx: Host) {
  const library = new Library(new DiskStore())
  const coach = new Coach(library.storage, nativeSessions(ctx))
  const dispatch = makeHandler(library, coach)
  ctx.reflect.provide('marginShelf', { invoke: coach.invoke.bind(coach) })
  ctx.connection.rpc.handle('/margin', async (method, payload, signal, peer) => {
    const fail = (message: string) => ({ ok: false, error: { code: 'margin/failed', message, details: {} } })
    if (peer.principal.kind !== 'owner') return fail('仅限宿主所有者操作本地书库。')
    try {
      return { ok: true, value: await dispatch(method, payload, signal) }
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof z.ZodError) return fail('阅读数据无效，请检查文件或选区。')
      if (error instanceof Error && !('code' in error)) return fail(error.message)
      return fail('无法完成书库操作，请检查本地文件和存储空间。')
    }
  })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'user/message') {
      coach.userMessage(session.id, event.data.source?.rpcId)
    } else if (event.type === 'assistant/message') {
      const content = event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
      coach.assistant(session.id, content)
    } else if (event.type === 'turn/end') {
      void coach.finish(session.id, event.data.reason.kind)
    }
  })
}
