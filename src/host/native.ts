import { mkdir, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { dataDirectory } from './disk.ts'
import type { Sessions } from './coach.ts'

interface Workspace {
  id: string
  path: string
  sessionIds: readonly string[]
  attachSession(id: string): Promise<void>
}

type QueueItem = { id: string; source: { kind: string; rpcId?: string } }
export interface NativeHost {
  agents: { get(id: string): { status: string; inbox?: { nextTurn: readonly QueueItem[]; nextStep: readonly QueueItem[] } } | undefined }
  workspaceRegistry: {
    create(path: string, title: string): Promise<Workspace>
    readonly archivedSessionIds: readonly string[]
    archiveSession(id: string): Promise<void>
    unarchiveSession(id: string): Promise<void>
  }
  sessionQuery: {
    observeSession(id: string): Promise<{
      header: { id: string; cwd?: string; origin?: string }
      projections?: { values: { agentPreset?: string } }
      [Symbol.dispose](): void
    }>
  }
  sessionController: {
    create(args: { agentPreset: string; workspaceId: string }): Promise<{ sessionId: string; agentPreset?: string }>
    rename(args: { sessionId: string; title: string }): Promise<unknown>
    prompt(args: { sessionId: string; requestId: string; content: { type: 'text'; text: string }[]; mode: 'queue' }, signal: AbortSignal): Promise<unknown>
    cancel(args: { sessionId: string }): unknown
    updateQueue(args: { sessionId: string; itemId: string; action: { kind: 'remove' } }): Promise<unknown>
  }
}

// A dedicated empty working directory, never the library or an article path.
// Identity belongs to DSH's canonical path registry, not the editable title.
export function nativeSessions(ctx: NativeHost, folder = process.env.MARGIN_LIBRARY_DIR
  ? resolve(dataDirectory(), 'Margin') : resolve(dataDirectory(), '..', 'Margin')): Sessions {
  const registry = ctx.workspaceRegistry
  const archived = (id: string) => registry.archivedSessionIds.includes(id)
  const workspace = async () => {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    return registry.create(folder, 'Margin')
  }
  async function inspect(id: string) {
    const observed = await ctx.sessionQuery.observeSession(id).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw Error('未找到原 DSH 会话。请在阅读设置中重连伴读，已有批注会保留。')
      }
      throw Error('暂时无法核对 DSH 会话。原绑定已保留，请稍后重试。')
    })
    try {
      if (observed.header.id !== id || observed.header.origin === 'subagent' ||
        observed.projections?.values.agentPreset !== 'margin') {
        throw Error('原会话不是可用的 Margin 伴读。请核对会话或在阅读设置中重连。')
      }
      return observed.header.cwd
    } finally { observed[Symbol.dispose]() }
  }
  return {
    async create(title) {
      try {
        const scope = await workspace()
        const { sessionId, agentPreset } = await ctx.sessionController.create({ agentPreset: 'margin', workspaceId: scope.id })
        if (agentPreset !== 'margin' || !scope.sessionIds.includes(sessionId)) throw Error('preset or membership')
        const label = Array.from(title.replace(/\s+/gu, ' ')).slice(0, 16).join('')
        // A title failure must not orphan an otherwise valid conversation.
        await ctx.sessionController.rename({ sessionId, title: 'Margin · ' + label }).catch(() => {})
        return sessionId
      } catch {
        throw Error('DSH 无法建立 Margin 工作区或伴读会话。请检查存储权限、插件预设与宿主版本。')
      }
    },
    async prepare(id) {
      const cwd = await inspect(id)
      if (archived(id)) throw Error('对应会话已归档。请在书库中恢复会话后再提问。')
      // rc.4 rejects attaching an old session with a different immutable cwd.
      // Existing v0.1 conversations stay in place and retain their history.
      if (!cwd || (resolve(cwd) !== folder && cwd !== await realpath(folder).catch(() => undefined))) return
      try {
        const scope = await workspace()
        if (!scope.sessionIds.includes(id)) await scope.attachSession(id)
      } catch { throw Error('未能恢复原会话的 Margin 工作区。已保留绑定，请稍后重试。') }
    },
    archived,
    async setArchived(id, value) {
      await inspect(id)
      if (archived(id) === value) return
      try {
        if (value) await registry.archiveSession(id)
        else await registry.unarchiveSession(id)
      } catch {
        throw Error('DSH 未能同步会话，请检查会话是否仍在运行，再重试。')
      }
      if (archived(id) !== value) throw Error('DSH 尚未确认会话状态，请重试。')
    },
    busy: sessionId => ctx.agents.get(sessionId)?.status === 'running',
    async prompt(sessionId, question, signal, requestId) {
      try {
        await ctx.sessionController.prompt({
          sessionId, requestId, content: [{ type: 'text', text: question }], mode: 'queue',
        }, signal)
      } catch { throw Error('提问未能送达。请确认 DSH 模型可用。若会话已删除，可在阅读设置中重连。') }
    },
    async withdraw(sessionId, requestId) {
      const inbox = ctx.agents.get(sessionId)?.inbox
      if (!inbox) return false
      const item = [...inbox.nextTurn, ...inbox.nextStep].find(m => m.source.kind === 'user' && m.source.rpcId === requestId)
      if (!item) return false
      await ctx.sessionController.updateQueue({ sessionId, itemId: item.id, action: { kind: 'remove' } })
      return true
    },
    cancel: sessionId => { ctx.sessionController.cancel({ sessionId }) },
  }
}
