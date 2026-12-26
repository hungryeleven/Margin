import { z } from 'zod'
import { checkRevision, requireRecord, type Storage, type Stored } from '../core/library.ts'
import { askSchema, type AgentStatus, type Ask } from '../core/port.ts'
import { idSchema, now, uid, type Feedback } from '../core/model.ts'
import { examLocked } from '../core/questions.ts'
import { automaticPrompt, grantDuration, maxRounds, maySuggest, wordBatch } from '../core/suggestions.ts'
import { studyBatch, autoQuestion, vocabularyPrompt, vocabularyQuestion } from '../core/wordReview.ts'
import { sameLocation } from '../core/text.ts'
import { headword } from '../core/dictionary.ts'
import { ReviewMaterial, reviewPrompt } from './review.ts'
import { checkTarget, locateSchema, noteSchema, readingContext, readSchema, targetOf } from './context.ts'

export interface Sessions {
  create(title: string): Promise<string>
  prepare?(sessionId: string): Promise<void>
  archived?(sessionId: string): boolean
  setArchived?(sessionId: string, value: boolean): Promise<void>
  prompt(sessionId: string, question: string, signal: AbortSignal, requestId: string): Promise<void>
  busy?(sessionId: string): boolean
  withdraw?(sessionId: string, requestId: string): Promise<boolean>
  cancel(sessionId: string): void
}

type Active = {
  request: Ask
  requestId: string
  admitted: boolean
  delivered?: boolean
  sentCancel?: boolean
  ended?: boolean
  saving?: Promise<unknown>
  sessionId?: string
  answer: string
  wrote: boolean
  cancelled: boolean
  started: number
  task?: Stored['file']['task']
  review?: ReviewMaterial
  words?: ReturnType<typeof wordBatch>['words']
}
type Grant = { token: string; left: number; expires: number; excluded: Set<string>; sent: Set<string> }
type Movement = { token: string; offset: number; time: number }

function permitted(record: Stored, sessionId?: string) {
  if (record.bindingUnverified) throw Error('文章从备份恢复，旧会话已暂停。核对内容后请在阅读设置中重连伴读。')
  if (examLocked(record.file.task)) throw Error('严格考试交卷前暂停伴读和总结。')
  if (record.archived || record.file.reading.assistance !== 'passive') throw Error('已归档或处于静默模式。')
  if (sessionId && record.sessionId !== sessionId) throw Error('此会话已断开。请从 Margin 重新提问。')
}

export class Coach {
  private readonly storage: Storage
  private readonly sessions: Sessions
  private readonly links = new Map<string, string>()
  private readonly pending = new Map<string, Active>()
  private readonly grants = new Map<string, Grant>()
  private readonly errors = new Map<string, string>()
  private readonly moves = new Map<string, Movement>()

  constructor(storage: Storage, sessions: Sessions) {
    this.storage = storage
    this.sessions = sessions
  }

  private async load(id: string) { return requireRecord((await this.storage.read(id))?.record) }

  /** On a cold host an existing DSH chat can resume before a panel has mounted. */
  private async boundId(sessionId: string) {
    const known = this.links.get(sessionId)
    if (known) return known
    let match: string | undefined
    for (const id of await this.storage.ids()) {
      const loaded = await this.storage.read(id).catch(() => null)
      if (loaded?.record.sessionId === sessionId) {
        if (match) throw Error('会话绑定冲突，请核对原书库并重连。')
        match = id
      }
    }
    if (!match) throw Error('请在 Margin 阅读面板打开文章并主动提问，以建立专属伴读会话。')
    this.links.set(sessionId, match)
    return match
  }

  archived(sessionId: string) { return this.sessions.archived?.(sessionId) ?? false }

  async startAuto(id: string, expected: number, rounds: number) {
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > maxRounds) throw Error('自动建议次数无效。')
    const record = await this.load(id)
    permitted(record)
    checkRevision(record, expected)
    if (!maySuggest(record.file)) throw Error('请在阅读过程中开启智能伴读。')
    for (const [key, grant] of this.grants) if (grant.expires <= Date.now()) this.stopAuto(key, grant.token)
    this.stopAuto(id)
    const token = uid()
    this.grants.set(id, { token, left: rounds, expires: Date.now() + grantDuration,
      excluded: new Set(record.file.annotations.map(m => m.id)), sent: new Set() })
    return token
  }

  stopAuto(id: string, token?: string) {
    const grant = this.grants.get(id)
    if (!grant || (token && grant.token !== token)) return
    this.grants.delete(id)
    if (this.pending.get(id)?.request.automatic?.token === grant.token) this.cancel(id)
  }

  private reserve(active: Active, record: Stored) {
    const { id, automatic, review } = active.request
    const ids = active.request.vocabularyIds
    if (ids) {
      if (automatic || review || active.request.inline) throw Error('一次只能选择一种伴读方式。')
      const batch = studyBatch(record.file, ids)
      if (!sameLocation(batch.target.anchor, active.request.target.anchor) ||
          batch.target.annotationId !== active.request.target.annotationId || active.request.target.parentId)
        throw Error('预览的词条位置已变化，请重新确认。')
      active.words = batch.words
      active.request.target = batch.target
      active.request.question = vocabularyPrompt
      return
    }
    if (!automatic) return
    const grant = this.grants.get(id)
    if (!grant || grant.token !== automatic.token || !grant.left || grant.expires <= Date.now() || review) {
      throw Error('本篇智能伴读未开启、已过期或次数已用完。')
    }
    const { words, target } = wordBatch(record.file, automatic.ids)
    const keys = words.map(w => headword(w.word))
    if (words.some(w => grant.excluded.has(w.id)) || keys.some(key => grant.sent.has(key)) ||
        new Set(keys).size !== keys.length) throw Error('仅允许为新标记且未发送的生词获取建议。')
    // Reserve before any await. Never retry automatically after an uncertain
    // delivery and never interpolate article or vocabulary data into a prompt.
    grant.left--
    keys.forEach(key => grant.sent.add(key))
    automatic.ids.forEach(mark => grant.excluded.add(mark))
    active.request.target = target
    active.request.question = automaticPrompt
    active.words = words
  }

  async syncArchive(id: string, expected: number) {
    const record = await this.load(id)
    checkRevision(record, expected)
    if (record.bindingUnverified) throw Error('备份中的会话绑定未经确认，未更改 DSH 会话。')
    const sid = record.sessionId
    if (!sid) return
    if (!this.sessions.setArchived) throw Error('此宿主不支持同步会话。')
    if (this.pending.has(id) || this.sessions.busy?.(sid)) throw Error('伴读会话忙，请稍后重试。')
    if (await this.boundId(sid) !== id) throw Error('会话绑定冲突。')
    await this.sessions.setArchived(sid, record.archived)
    const after = await this.load(id)
    if (after.sessionId !== sid || after.archived !== record.archived) throw Error('书库有新修改，请刷新后核对会话。')
  }

  async ask(input: Ask, signal: AbortSignal) {
    const request = askSchema.parse(input)
    const { id, revision } = request
    if (this.pending.has(id)) throw Error('正在等待上一条回答。')
    const active: Active = { request, requestId: uid(), admitted: false, answer: '', wrote: false, started: Date.now(), cancelled: false }
    this.pending.set(id, active)
    this.errors.delete(id)
    try {
      const record = await this.load(id)
      checkRevision(record, revision)
      permitted(record)
      if (request.questionId !== undefined && request.questionId !== (record.file.task?.currentId ?? null)) {
        throw Error('当前题目已切换，请重新确认。')
      }
      if (active.cancelled) throw Error('已取消提问。')
      this.reserve(active, record)
      checkTarget(record.file, request.target)
      active.task = record.file.task
      if (request.review) active.review = new ReviewMaterial(record.file, request.review)
      signal.throwIfAborted()
      let sid = record.sessionId
      if (sid) {
        if (await this.boundId(sid) !== id) throw Error('会话绑定冲突。')
        await this.sessions.prepare?.(sid)
      } else {
        const created = await this.sessions.create(record.file.article.title)
        await this.storage.transaction(id, old => {
          const latest = requireRecord(old)
          permitted(latest)
          if (latest.sessionId) throw Error('另一窗口已连接伴读，请重新打开文章。')
          return { ...latest, sessionId: created }
        })
        sid = created
      }
      if (active.cancelled) throw Error('已取消提问。')
      signal.throwIfAborted()
      const latest = await this.load(id)
      permitted(latest, sid)
      if (request.vocabularyIds) {
        checkRevision(latest, revision)
        studyBatch(latest.file, request.vocabularyIds)
      }
      if (request.automatic) {
        const grant = this.grants.get(id)
        if (!grant || grant.token !== request.automatic.token || grant.expires <= Date.now() || !maySuggest(latest.file)) {
          throw Error('已关闭智能伴读。')
        }
        const { words } = wordBatch(latest.file, request.automatic.ids)
        if (words.some((w, i) => w.start !== active.words?.[i].start || w.word !== active.words[i].word) ||
            active.task?.currentId !== latest.file.task?.currentId) throw Error('生词或题目有更新，本轮建议已停止。')
      }
      if (this.sessions.busy?.(sid)) throw Error('DSH 正在处理此会话中的其他消息，请稍后再问。')
      this.links.set(sid, id)
      active.sessionId = sid
      if (active.cancelled) throw Error('已取消提问。')
      await this.sessions.prompt(sid, request.review ? reviewPrompt(request.review) : request.question, signal, active.requestId)
      active.delivered = true
      if (active.cancelled) await this.stopTurn(active)
    } catch (error) {
      if (this.pending.get(id) === active) {
        // A failed delivery is not proof the conversation was deleted.
        active.cancelled = true
        this.pending.delete(id)
      }
      throw error
    }
  }

  // A queue receipt does not identify the running turn. Only a matching user event does.
  userMessage(sid: string, rpcId?: string) {
    const id = this.links.get(sid)
    const active = id && this.pending.get(id)
    if (active && active.sessionId === sid && rpcId === active.requestId) {
      active.admitted = true
      if (active.cancelled) void this.stopTurn(active)
    }
  }

  async invoke(method: string, args: unknown, sessionId: string, signal: AbortSignal): Promise<unknown> {
    if (!sessionId) throw Error('缺少 DSH 会话。')
    signal.throwIfAborted()
    const id = await this.boundId(sessionId)
    const record = await this.load(id)
    permitted(record, sessionId)
    if (this.archived(sessionId)) throw Error('DSH 会话已归档。')
    const active = this.pending.get(id)
    if (active?.cancelled) throw Error('此次提问已取消。')
    if (active && (!active.admitted || active.sessionId !== sessionId)) throw Error('等待 DSH 处理当前问题。')
    const pinned = active?.request.target
    switch (method) {
      case 'margin_read': {
        const options = readSchema.parse(args)
        if (active?.review) return active.review.read(options)
        const data = readingContext(record.file, options, pinned, active?.task)
        return active?.words ? { ...data, newWords: active.words } : data
      }
      case 'margin_note': {
        if (active?.ended || active?.saving || (active?.wrote && (active.review || active.words || active.request.inline))) {
          throw Error('本次回答已保存或正在保存。')
        }
        const saving = active?.review
          ? this.writeReview(id, sessionId, active,
              noteSchema.extend({ message: z.string().trim().min(1).max(8000) }).parse(args).message, 'tool', signal)
          : this.write(id, sessionId, noteSchema.parse(args), active, 'tool', signal)
        if (active) active.saving = saving
        try { return await saving }
        finally { if (active) active.saving = undefined }
      }
      case 'margin_locate': {
        if (active?.review || active?.request.inline || active?.words) throw Error('原位提问和总结不移动正文。')
        const target = targetOf(record.file, locateSchema.parse(args), pinned)
        this.moves.set(id, { token: uid(), offset: target.anchor.start, time: Date.now() })
        return { located: true, offset: target.anchor.start }
      }
      default: throw Error('未知阅读工具。')
    }
  }

  private async writeReview(id: string, sid: string, active: Active, message: string,
    source: Feedback['source'], signal?: AbortSignal) {
    const material = active.review!
    if (!material.opened) throw Error('请先调用 margin_read 获取复盘材料。')
    const reviewId = uid()
    await this.storage.transaction(id, old => {
      signal?.throwIfAborted()
      const current = requireRecord(old)
      permitted(current, sid)
      if (active.cancelled || active !== this.pending.get(id) || active.wrote) throw Error('本次复盘已结束。')
      const { completion, reading } = material.file
      const review = { id: reviewId, kind: material.kind, message, source, createdAt: now(),
        seconds: reading.seconds, progress: reading.progress, self: completion.self,
        coverage: material.complete ? 'complete' as const : 'partial' as const }
      return { ...current, feedbackVersion: current.feedbackVersion + 1,
        file: { ...current.file, reviews: [...current.file.reviews, review] } }
    })
    active.wrote = true
    return { written: true, id: reviewId }
  }

  private async write(id: string, sid: string, data: z.infer<typeof noteSchema>, active: Active | undefined,
    source: Feedback['source'], signal?: AbortSignal) {
    const feedbackId = uid()
    await this.storage.transaction(id, old => {
      signal?.throwIfAborted()
      const current = requireRecord(old)
      permitted(current, sid)
      if (active?.cancelled) throw Error('此次提问已取消。')
      if (active?.words) {
        if (active.wrote || (active.request.automatic && !maySuggest(current.file))) throw Error('本批建议已结束。')
        const batch = active.request.vocabularyIds ? studyBatch(current.file, active.request.vocabularyIds)
          : wordBatch(current.file, active.request.automatic!.ids)
        if (!sameLocation(batch.target.anchor, active.request.target.anchor) ||
            batch.words.some((w, i) => w.id !== active.words?.[i].id || w.start !== active.words[i].start ||
              w.end !== active.words[i].end || w.word !== active.words[i].word))
          throw Error('本批标注位置已变化，不再回写建议。')
      }
      const target = targetOf(current.file, active?.words ? {} : data, active?.request.target)
      const note: Feedback = {
        ...target, id: feedbackId, kind: data.kind ?? 'hint', source, decision: data.decision,
        parentId: active?.request.target.parentId ?? target.parentId,
        createdAt: now(), message: data.message, question: active?.request.vocabularyIds ? vocabularyQuestion :
          active?.words ? autoQuestion : (active?.request.question ?? ''),
        ...(active?.words ? { wordIds: active.words.map(w => w.id) } : {}),
        ...(active?.request.turnId ? { turnId: active.request.turnId } : {}),
      }
      return {
        ...current, feedbackVersion: current.feedbackVersion + 1,
        file: { ...current.file, feedback: [...current.file.feedback, note] },
      }
    })
    if (active) active.wrote = true
    return { written: true, id: feedbackId }
  }

  assistant(sid: string, text: string) {
    const id = this.links.get(sid)
    const active = id && this.pending.get(id)
    if (active && active.admitted && active.sessionId === sid && text.trim()) active.answer = text.trim().slice(0, 8000)
  }

  async finish(sid: string, reason: string) {
    const id = this.links.get(sid)
    if (!id) return
    const active = this.pending.get(id)
    if (!active || active.sessionId !== sid || !active.admitted || active.ended) return
    active.ended = true
    try {
      if (active.saving) await active.saving
      if (active.cancelled || active.wrote) return
      if (reason !== 'completed') {
        this.errors.set(id, '伴读请求未完成。请检查 DSH 的模型、登录状态和网络，或在对应会话查看原因。')
      } else if (active.answer) {
        // Preserve a real plain-text answer if the model did not issue a write tool.
        if (active.review) await this.writeReview(id, sid, active, active.answer, 'assistant')
        else await this.write(id, sid, { decision: 'reply', kind: 'comment', message: active.answer }, active, 'assistant')
      } else this.errors.set(id, '伴读未返回文字。可以继续阅读，稍后再问。')
    } catch { this.errors.set(id, '批注未能保存。请检查存储空间和静默设置，或在 DSH 会话查看回复。') }
    finally { if (this.pending.get(id) === active) this.pending.delete(id) }
  }

  cancel(id: string) {
    const active = this.pending.get(id)
    if (active && !active.cancelled) {
      active.cancelled = true
      if (active.sessionId) void this.stopTurn(active)
      else this.pending.delete(id)
    }
  }

  // rc.4 keeps the inbox when cancelling the current turn. Before our own
  // user/message event, remove only our queue item, never somebody else's turn.
  private async stopTurn(active: Active) {
    const id = active.request.id, sid = active.sessionId
    if (!sid || active !== this.pending.get(id) || active.ended) return
    try {
      if (active.admitted) {
        if (!active.sentCancel) {
          active.sentCancel = true
          this.sessions.cancel(sid)
        }
      } else if (active.delivered && await this.sessions.withdraw?.(sid, active.requestId)) {
        if (!active.admitted && this.pending.get(id) === active) this.pending.delete(id)
      }
    } catch {
      if (this.pending.get(id) === active && (!active.admitted || active.sentCancel)) {
        this.errors.set(id, '未能确认 DSH 是否已停止请求。请核对会话，迟到的回答不会写回。')
      }
    }
  }

  private async disconnect(id: string, expected?: string) {
    await this.storage.transaction(id, old => {
      const current = requireRecord(old)
      if (expected && current.sessionId !== expected) return current
      if (current.sessionId) this.links.delete(current.sessionId)
      return { ...current, sessionId: null }
    })
  }

  async unlink(id: string, revision: number) {
    idSchema.parse(id)
    if (this.pending.has(id)) throw Error('请等待当前提问结束后再更换会话。')
    let oldSession: string | null = null
    const saved = await this.storage.transaction(id, record => {
      const current = requireRecord(record)
      checkRevision(current, revision)
      if (this.pending.has(id)) throw Error('请等待当前提问结束后再更换会话。')
      oldSession = current.sessionId
      const result = { ...current, revision: revision + 1, sessionId: null }
      delete result.bindingUnverified
      return result
    })
    if (oldSession) this.links.delete(oldSession)
    this.stopAuto(id)
    this.errors.delete(id)
    return saved.revision
  }

  async state(id: string, clientVersion: number): Promise<AgentStatus> {
    const active = this.pending.get(id)
    if (active && Date.now() - active.started > 180_000) {
      if (!active.cancelled) this.cancel(id)
      if (active.sessionId) await this.disconnect(id, active.sessionId)
      if (this.pending.get(id) === active) this.pending.delete(id)
      this.errors.set(id, '等待超过 3 分钟，已请求取消。稍后可在 DSH 会话核对结果。')
    }
    const state: AgentStatus = { busy: this.pending.has(id), error: this.errors.get(id) ?? null }
    const { feedbackVersion, file } = await this.load(id)
    if (feedbackVersion !== clientVersion) {
      state.feedbackVersion = feedbackVersion
      state.feedback = file.feedback
      state.reviews = file.reviews
    }
    const move = this.moves.get(id)
    if (move && Date.now() - move.time < 30_000) state.move = { token: move.token, offset: move.offset }
    return state
  }
}
