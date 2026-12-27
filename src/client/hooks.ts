import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { type ReadingSession, errorText, preference } from './session.ts'
import { jump, viewport } from './selection.ts'
import type { Paragraph } from '../core/text.ts'
import type { Ask, Target } from '../core/port.ts'
import type { Feedback, Review } from '../core/model.ts'
import { examLocked } from '../core/questions.ts'
import { reread, started } from '../core/reading.ts'

export function useProgress(session: ReadingSession, area: RefObject<HTMLDivElement | null>, lines: Paragraph[]) {
  // Scrolling cannot express progress when the whole sheet fits on one screen.
  const [single, setSingle] = useState(false)
  useLayoutEffect(() => {
    const node = area.current!
    const sheet = node.querySelector<HTMLElement>('.sheet')!
    const measure = () => setSingle(node.scrollHeight - node.clientHeight <= 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(sheet)
    observer.observe(node)
    return () => observer.disconnect()
  }, [session, area])
  useLayoutEffect(() => {
    const node = area.current!
    const initial = session.doc.reading
    let visible = true, pending: ReturnType<typeof setTimeout> | undefined
    let touched = false
    const touch = () => { touched = true }
    const gestures = ['wheel', 'pointerdown', 'keydown', 'touchstart']
    for (const name of gestures) node.addEventListener(name, touch, { passive: true })
    function restore() {
      if (initial.progress > .999) node.scrollTop = node.scrollHeight
      else if (initial.position === 0) node.scrollTop = initial.progress * Math.max(0, node.scrollHeight - node.clientHeight)
      else jump(node, lines, initial.position, 'reading', initial.progress)
    }
    function record() {
      if (!pending) return
      clearTimeout(pending)
      pending = undefined
      const doc = session.doc
      const progress = viewport(node, lines, doc.article.text.length)
      progress.furthest = Math.max(progress.furthest, doc.reading.furthest)
      if (Math.abs(doc.reading.progress - progress.progress) < 0.0001 && doc.reading.position === progress.position &&
        doc.reading.furthest === progress.furthest) return
      session.update({ ...doc, reading: { ...doc.reading, ...progress } }, { delay: 750, progress: true })
    }
    function read() {
      pending ??= setTimeout(record, 100)
    }
    session.capturePosition = record
    restore()
    // Setting scrollTop emits scroll events too. Only actual reader input
    // should keep a fallback font's geometry after the bundled face loads.
    void document.fonts.ready.then(() => { if (visible && !touched) restore() })
    node.addEventListener('scroll', read, { passive: true })
    const sheet = node.querySelector<HTMLElement>('.sheet')!
    let width = sheet.clientWidth
    const observer = new ResizeObserver(() => {
      if (!sheet.clientWidth || width === sheet.clientWidth) return
      width = sheet.clientWidth
      const { position, progress } = session.doc.reading
      if (progress > .999) node.scrollTop = node.scrollHeight
      else if (position > 0) jump(node, lines, position, 'reading', progress)
    })
    observer.observe(sheet)
    return () => {
      visible = false
      observer.disconnect()
      for (const name of gestures) node.removeEventListener(name, touch)
      node.removeEventListener('scroll', read)
      if (node.querySelector('[data-article]')) record()
      clearTimeout(pending)
      session.capturePosition = undefined
    }
  }, [session, area, lines])

  return { ...useReadingClock(session, area), single }
}

// Keep the running flag ephemeral. Opening a book, receiving a reply or
// programmatically restoring a scroll position cannot start an interval.
const idleMs = 10 * 60 * 1000
function useReadingClock(session: ReadingSession, area: RefObject<HTMLDivElement | null>) {
  const [running, setRunning] = useState(false)
  const [idle, setIdle] = useState<number | null>(null)
  const [seconds, setSeconds] = useState(session.doc.reading.seconds)
  const clock = useRef({ active: false, automatic: true, last: 0, interacted: 0, extra: 0, baseline: 0 })
  const begin = useCallback(() => {
    const c = clock.current
    if (session.doc.completion.finishedAt || c.active) return
    const next = started(session.doc)
    if (next !== session.doc) session.update(next)
    c.active = true
    c.automatic = false
    c.last = c.interacted = performance.now()
    c.baseline = session.doc.reading.seconds + Math.floor(c.extra / 1000)
    setRunning(true)
    setIdle(null)
  }, [session])
  const pause = useCallback(() => {
    const c = clock.current
    if (!c.active) return
    session.captureTime?.()
    c.active = false
    setRunning(false)
  }, [session])
  useEffect(() => {
    const node = area.current!
    const c = clock.current
    function tick() {
      if (!c.active) return
      const current = performance.now()
      const delta = current - c.last
      c.last = current
      if (session.doc.completion.finishedAt || document.hidden || !document.hasFocus()) return
      if (node.closest('[inert]') || document.querySelector('.mg-root dialog[open]')) {
        c.interacted = current
        c.baseline = session.doc.reading.seconds + Math.floor(c.extra / 1000)
        return
      }
      // Avoid counting sleep, a suspended tab or a suspended PC as reading.
      if (delta > 0 && delta < 5000) c.extra += delta
      setSeconds(session.doc.reading.seconds + Math.floor(c.extra / 1000))
      if (current - c.interacted >= idleMs) {
        c.active = false
        setRunning(false)
        // Never deduct time from before the last interaction, even if the
        // wall clock jumped during sleep and the elapsed time was excluded.
        setIdle(Math.max(0, Math.min(600, session.doc.reading.seconds + Math.floor(c.extra / 1000) - c.baseline)))
      }
    }
    function record() {
      tick()
      const elapsed = Math.floor(c.extra / 1000)
      if (elapsed > 0 && !session.doc.completion.finishedAt) {
        c.extra -= elapsed * 1000
        const doc = session.doc
        session.update({ ...doc, reading: { ...doc.reading, seconds: doc.reading.seconds + elapsed } }, { timerOnly: true })
      }
    }
    function flush() {
      session.capturePosition?.()
      record()
      if (!session.view.dirty) return
      session.protect()
      void session.flush().catch(() => {})
    }
    const leave = () => { pause(); flush() }
    const hide = () => { if (document.hidden) leave() }
    function interact(event: Event) {
      c.interacted = performance.now()
      c.baseline = session.doc.reading.seconds + Math.floor(c.extra / 1000)
      if (c.active || !c.automatic || !event.isTrusted || !node.contains(event.target as Node)) return
      if (event instanceof KeyboardEvent && !['ArrowUp','ArrowDown','PageDown','PageUp',' '].includes(event.key)) return
      if (event instanceof MouseEvent && event.button !== 0) return
      if (preference('autoTime') === 'on') begin()
    }
    const panel = node.closest('.reader')!
    const actions = ['keydown', 'pointerdown', 'wheel', 'touchstart']
    for (const action of actions) panel.addEventListener(action, interact, { passive: true })
    session.captureTime = record
    const timer = setInterval(() => {
      if (!c.active) return
      tick()
      if (!c.active || c.extra >= 15_000) record()
    }, 1000)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    function beforeClose(e: BeforeUnloadEvent) {
      session.capturePosition?.()
      record()
      if (session.view.dirty && !session.protect()) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', beforeClose)
    return () => {
      clearInterval(timer)
      for (const action of actions) panel.removeEventListener(action, interact)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('beforeunload', beforeClose)
      session.captureTime = undefined
      flush()
    }
  }, [session, area, begin, pause])
  function correct(next: number) {
    if (session.doc.completion.finishedAt) return
    const c = clock.current
    c.extra = 0
    c.last = c.interacted = performance.now()
    const doc = session.doc
    session.update({ ...doc, reading: { ...doc.reading, seconds: next } })
    c.baseline = next
    setSeconds(next); setIdle(null)
  }
  function restart() {
    const next = reread(session.doc)
    if (area.current) area.current.scrollTop = 0
    session.update(next)
    clock.current.extra = 0
    setSeconds(0)
    begin()
  }
  return { seconds, running, idle, begin, pause, correct, restart }
}

export function useAssistant(session: ReadingSession, arrived: (note: Feedback) => void, locate: (offset: number) => void,
  reviewed: (review: Review) => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [question, typeQuestion] = useState('')
  const [pendingQuestion, setPending] = useState('')
  const [refresh, setRefresh] = useState(0)
  const running = useRef<AbortController | null>(null)
  const move = useRef('')
  const callbacks = useRef({ arrived, locate, reviewed })
  callbacks.current = { arrived, locate, reviewed }
  const silent = session.doc.reading.assistance === 'silent' || examLocked(session.doc.task)
  const { port, id } = session
  useLayoutEffect(() => () => running.current?.abort(), [session, silent])

  useEffect(() => {
    if (!port.state || silent) { setBusy(false); return }
    let done = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      let interval = 4000
      try {
        if (!running.current && !document.hidden) {
          const state = await port.state!(id, session.feedbackVersion)
          if (done || running.current) return
          if (state.feedback && state.feedbackVersion !== undefined) {
            const before = session.doc
            session.receive(state.feedback, state.feedbackVersion, state.reviews)
            const last = state.feedback.at(-1)
            const review = state.reviews?.at(-1)
            if (last && before.feedback.at(-1)?.id !== last.id) callbacks.current.arrived(last)
            if (review && before.reviews.at(-1)?.id !== review.id) callbacks.current.reviewed(review)
          }
          if (state.move && state.move.token !== move.current) {
            move.current = state.move.token
            callbacks.current.locate(state.move.offset)
          }
          if (state.error) setError(state.error)
          setBusy(state.busy)
          interval = state.busy ? 700 : 3500
        }
      } catch {
        if (!done) { setBusy(false); setError('与 DSH 的连接暂时中断。文章和标注仍可阅读。') }
      } finally { if (!done) timer = setTimeout(() => void poll(), interval) }
    }
    void poll()
    const visible = () => { if (!document.hidden) setRefresh(n => n + 1) }
    document.addEventListener('visibilitychange', visible)
    return () => { done = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visible) }
  }, [session, id, port, silent, refresh])

  const send = useCallback(async (target: Target, explicit?: string, options: Pick<Ask, 'inline' | 'turnId' | 'review' | 'automatic' | 'vocabularyIds'> = {}) => {
    const text = (explicit ?? question).trim()
    if (!text || !port.ask || silent || busy || running.current) return false
    const controller = new AbortController()
    running.current = controller
    setError(''); setBusy(true); setPending(options.automatic ? '智能伴读 · 正在整理新标生词' : text)
    try {
      const sent = await session.ask(target, text, controller.signal, options)
      if (!sent) setBusy(false)
      else if (explicit === undefined) typeQuestion(q => q === question ? '' : q)
      return sent
    } catch (e) { setBusy(false); setError(errorText(e)); return false }
    finally { running.current = null; setRefresh(n => n + 1) }
  }, [busy, port, question, session, silent])
  const cancel = async () => {
    running.current?.abort()
    try { await port.cancel?.(id); setRefresh(n => n + 1) }
    catch (e) { setError(errorText(e)) }
  }
  return { busy, error, question, typeQuestion, pendingQuestion, send, cancel, clearError: () => setError('') }
}
