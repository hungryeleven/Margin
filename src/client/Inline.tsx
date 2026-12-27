import * as React from 'react'
import { useLayoutEffect, useRef } from 'react'
import { ArrowUp, CornerDownRight, Feather, Square, X } from 'lucide-react'
import { decisionLabels, type Feedback } from '../core/model.ts'
import type { Target } from '../core/port.ts'
import type { Paragraph } from '../core/text.ts'
import { placeNear, visibleAnchor } from './selection.ts'
import { Advice } from './Rail.tsx'
import { IconButton } from './ui.tsx'

export interface InlineThread {
  target: Target
  preferred?: number
  turnId?: string
  reply?: Feedback
  draft: string
}
interface Props {
  thread: InlineThread
  area: React.RefObject<HTMLDivElement | null>
  lines: Paragraph[]
  busy: boolean
  error: string
  send(): void
  close(): void
  cancel(): void
  change(next: InlineThread): void
}

export function Inline({ thread, area, lines, busy, error, send, close, cancel, change }: Props) {
  const { target, turnId, reply, draft } = thread
  const card = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const waiting = !!turnId && busy && !reply
  const anchor = target.anchor
  const compose = (text: string) => {
    const next = reply ? { anchor: reply.anchor, parentId: reply.id, annotationId: reply.annotationId } : target
    change({ target: next, preferred: thread.preferred, draft: text })
    if (!reply) input.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const scroller = area.current, el = card.current
    if (!scroller || !el) return
    function position() {
      const rect = visibleAnchor(scroller!, lines, anchor, thread.preferred)
      if (rect) placeNear(el!, rect.first, rect.last, scroller!)
      else close()
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(scroller)
    observer.observe(el)
    scroller.addEventListener('scroll', position, { passive: true })
    return () => { observer.disconnect(); scroller.removeEventListener('scroll', position) }
  }, [area, lines, anchor, thread.preferred, close, reply])
  useLayoutEffect(() => {
    if (!reply && !turnId) input.current?.focus({ preventScroll: true })
  }, [target, reply, turnId])

  return <div className="inline-card" ref={card} role="dialog" aria-label="原位伴读"
    onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.stopPropagation(); e.preventDefault(); close(); area.current?.focus({ preventScroll: true })
    } }}>
    <header className="row">
      <Feather size={15}/>
      <b>{reply ? decisionLabels[reply.decision] : target.parentId ? '追问' : '问 AI'}</b>
      <span className="cut" lang="en" title={anchor.quote.slice(0, 600)}>{anchor.quote.slice(0, 160)}</span>
      <span className="grow"/><IconButton label="收起原位伴读" icon={X} onClick={close}/>
    </header>
    {reply ? <div className="inline-answer">
      <Advice text={reply.message}/>
      <div className="row quick">
        <button onClick={() => compose('')}><CornerDownRight size={13}/>追问</button>
        <button onClick={() => compose('先别解释，给我一条能自己推断的线索。')}>再给一点线索</button>
        <button onClick={() => compose('我试过了，请结合原文解释这处难点。')}>详细解释</button>
      </div>
    </div> : waiting ? <div className="row inline-wait" role="status">
      <span>正在阅读上下文，可以继续读…</span><span className="grow"/>
      <button className="link" onClick={cancel}><Square size={12}/>停止回答</button>
    </div> : <form onSubmit={e => { e.preventDefault(); send() }}>
      <div className="row quick">
        <button type="button" onClick={() => compose('这里值得弄懂吗？')}>值得弄懂吗？</button>
        <button type="button" onClick={() => compose('给我一条线索，先不要翻译。')}>给我一点线索</button>
        {anchor.fragments && <button type="button" onClick={() => compose('这几个片段是什么关系？')}>片段关系</button>}
      </div>
      <div className="compose-box">
        <textarea ref={input} aria-label="原位问题" rows={2} maxLength={2000}
          placeholder={target.parentId ? '说说你的推断，或继续追问…' : '说说你卡在哪里…'} value={draft}
          onChange={e => change({ ...thread, draft: e.target.value })} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
          }}/>
        <div className="row">
          <span className="meta">{busy ? '上一轮还未结束，请稍后发送' : 'Enter 发送并使用 DSH 额度 · 不支持直连时使用本篇会话 · Esc 收起'}</span><span className="grow"/>
          <IconButton icon={ArrowUp} type="submit" label="发送原位问题" className="send" disabled={busy || !draft.trim()}/>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>}
  </div>
}
