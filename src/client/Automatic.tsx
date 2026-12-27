import * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Feather } from 'lucide-react'
import { automaticPrompt, batchSize, delayMs, eligibleWord, grantDuration, maxRounds, maySuggest, wordBatch } from '../core/suggestions.ts'
import { labelFor } from '../core/vocabulary.ts'
import { uid, type Mark } from '../core/model.ts'
import type { useAssistant } from './hooks.ts'
import { type ReadingSession, errorText } from './session.ts'
import { Dialog } from './ui.tsx'

type Grant = {
  token: string; left: number; pending: Map<string, string>; sent: Set<string>
  expires: number; timer?: ReturnType<typeof setTimeout>; timeout?: ReturnType<typeof setTimeout>
}

export function useAutomatic(session: ReadingSession, assistant: ReturnType<typeof useAssistant>, toast: (text: string) => void) {
  const { id, port } = session
  const grant = useRef<Grant | null>(null)
  const [state, setState] = useState<{ left: number; pending: number }>()
  const generation = useRef(0)
  const turn = useRef('')
  const latest = useRef({ assistant, toast })
  latest.current = { assistant, toast }
  const allowed = !!port.startAuto && !!port.stopAuto && maySuggest(session.doc)
  const stop = useCallback(() => {
    generation.current++
    const g = grant.current
    if (!g) return
    clearTimeout(g.timer)
    clearTimeout(g.timeout)
    grant.current = null
    setState(undefined)
    void port.stopAuto?.(id, g.token).catch(() => latest.current.toast('本地队列已清空，未能确认宿主是否停止了已发出的请求。'))
  }, [id, port])
  useEffect(() => {
    const hide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [stop])
  useEffect(() => { if (!allowed) stop() }, [allowed, stop])
  useEffect(() => {
    if (assistant.error && grant.current && turn.current && !assistant.busy) {
      stop()
      latest.current.toast('智能伴读暂停，已保留标注。可在伴读栏查看原因。')
    }
  }, [assistant.busy, assistant.error, stop])
  async function start(rounds: number) {
    if (!allowed || !port.startAuto || grant.current) throw Error('当前文章无法开启自动建议。')
    const request = ++generation.current
    assistant.clearError()
    await session.flush()
    if (generation.current !== request) return false
    const token = await port.startAuto(id, session.revision, rounds)
    if (generation.current !== request || document.hidden || !maySuggest(session.doc)) {
      await port.stopAuto?.(id, token)
      return false
    }
    const g: Grant = { token, left: rounds, pending: new Map(), sent: new Set(), expires: Date.now() + grantDuration }
    g.timeout = setTimeout(() => { stop(); latest.current.toast('本篇智能伴读已到时关闭。') }, grantDuration)
    grant.current = g
    turn.current = ''
    setState({ left: g.left, pending: 0 })
    return true
  }
  function schedule(g: Grant) {
    clearTimeout(g.timer)
    g.timer = setTimeout(() => { void dispatch(g) }, delayMs)
    setState({ left: g.left, pending: g.pending.size })
  }
  function add(mark: Mark) {
    const g = grant.current
    if (!g || !g.left || !eligibleWord(mark) || !maySuggest(session.doc)) return
    const key = labelFor(mark)
    if (g.sent.has(key) || g.pending.size >= g.left * batchSize) return
    g.pending.set(key, mark.id)
    schedule(g)
  }
  async function dispatch(g: Grant) {
    if (!g.left || grant.current !== g || !maySuggest(session.doc)) return
    if (document.hidden || Date.now() >= g.expires) { stop(); return }
    const { assistant } = latest.current
    // A foreground question or an editor always has priority.
    if (assistant.busy || !document.hasFocus() || document.querySelector('.mg-root .shelf-page,.mg-root dialog[open],.mg-root .inline-card,.mg-root textarea:focus')) {
      schedule(g)
      return
    }
    const ids: string[] = []
    for (const [lemma, id] of g.pending) {
      const mark = session.doc.annotations.find(m => m.id === id)
      g.pending.delete(lemma)
      if (!mark || !eligibleWord(mark) || labelFor(mark) !== lemma) continue
      g.sent.add(lemma)
      ids.push(mark.id)
      if (ids.length === batchSize) break
    }
    if (!ids.length) { setState({ left: g.left, pending: 0 }); return }
    g.left--
    setState({ left: g.left, pending: g.pending.size })
    turn.current = uid()
    try {
      const { target } = wordBatch(session.doc, ids)
      const sent = await assistant.send(target, automaticPrompt, { turnId: turn.current, automatic: { token: g.token, ids } })
      if (grant.current !== g) return
      if (!sent) { stop(); latest.current.toast('本批未确认发送，自动建议已关闭。标注已保留。'); return }
      if (g.left && g.pending.size) schedule(g)
    } catch (error) { stop(); latest.current.toast(errorText(error)) }
  }
  function accept(turnId?: string) {
    if (!turnId || turn.current !== turnId) return false
    turn.current = ''
    if (grant.current?.left === 0) {
      const g = grant.current
      // Do not cancel a native turn while it is still acknowledging its note.
      clearTimeout(g.timeout); clearTimeout(g.timer)
      grant.current = null
      setState(undefined)
    }
    return true
  }
  function cancelPending() {
    if (turn.current && grant.current) stop()
  }
  return { allowed, state, start, stop, add, accept, cancelPending }
}

export const autoGuide = `本篇新标的生词会在停标约 ${delayMs / 1000} 秒后合并分析，建议只在「伴读」栏更新，点顶栏 × 随时停止。`

export function AutoDialog({ close, start }: { close(): void; start(rounds: number): Promise<boolean> }) {
  const [rounds, select] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog title="本篇智能伴读" close={() => { if (!busy) close() }}>
    <div className="stack auto-dialog">
      <p>{autoGuide}</p>
      <p>每轮最多 {batchSize} 个新词，同一原形在本次开启期间只建议一次。只想问一次可选中原文按 Q，读完也可在「完成阅读」里集中查词。</p>
      <p>将使用 DSH 当前模型和额度。模型可按需读取本篇原文、阅读目标、当前题目、作答、标注、理解与已有问答。每轮可能使用多次推理和工具调用。</p>
      <label>本次最多发送
        <select value={rounds} aria-label="建议轮数" onChange={e => select(Number(e.target.value))}>
          {Array.from({ length: maxRounds }, (_, i) => <option key={i} value={i + 1}>{i + 1} 轮</option>)}
        </select>
      </label>
      <p className="subtle">仅限本篇，最长 1 小时。切换文章、隐藏页面、完成阅读或开始严格考试时关闭。已发出的请求可能已产生用量。</p>
      {error && <p role="alert">{error}</p>}
      <footer className="modal-foot row">
        <span className="grow"/><button disabled={busy} className="secondary" onClick={close}>取消</button>
        <button disabled={busy} className="primary" onClick={async () => {
          setBusy(true)
          try { if (await start(rounds)) close() } catch (e) { setError(errorText(e)) }
          finally { setBusy(false) }
        }}><Feather size={15}/>为本篇开启 · 最多 {rounds} 轮</button>
      </footer>
    </div>
  </Dialog>
}
