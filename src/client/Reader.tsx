import * as React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, Bookmark, BookOpen, Check, ChevronDown, CircleHelp, Clock3, Download, Ellipsis, Feather, FilePen,
  BookCheck, Eye, EyeOff, ListChecks, PanelRight, Pause, Play, Plus, Redo2, SlidersHorizontal, Undo2, X } from 'lucide-react'
import { annotate, editMark, kinds, modeLabels, now, recent, removeMark, reviewLabels, uid, type Feedback, type Kind, type Mark, type ReviewKind, type Task } from '../core/model.ts'
import { countWords, difficulty, joinAnchors, paragraphAt, paragraphs, partsOf, sameLocation, type Anchor } from '../core/text.ts'
import type { Target } from '../core/port.ts'
import { useAssistant, useProgress } from './hooks.ts'
import { highlight, jump, paragraphAnchor, selectionIn, showHeld, visibleAnchor } from './selection.ts'
import { errorText, preference, remember, type ReadingSession } from './session.ts'
import { sampleText } from './sample.ts'
import { Brand, download, elapsed, IconButton, useOutside, type Preferences } from './ui.tsx'
import { EditDialog, Help, LayoutMenu, loadControls, Plan, TypeMenu, type Layout, type MarkChange } from './Settings.tsx'
import { isMark, Paper, SelectionMenu, SelectionTray, type Bubble } from './Paper.tsx'
import { Rail, type Tab } from './Rail.tsx'
import { Shore } from './Shore.tsx'
import { Inline, type InlineThread } from './Inline.tsx'
import { Finish } from './Finish.tsx'
import { completed, setBookmark } from '../core/reading.ts'
import { TimeDialog } from './Time.tsx'
import { DefinitionCard, lookUpMark, type WordCard } from './Definition.tsx'
import { AutoDialog, useAutomatic } from './Automatic.tsx'
import { confirmedQuestions, QuestionDialog, type QuestionsDraft } from './Questions.tsx'
import { addEvidence, currentQuestion, examLocked, switchQuestion } from '../core/questions.ts'
import type { TaskActions } from './TaskPanel.tsx'

const noFeedback: Feedback[] = []
function initialLayout(session: ReadingSession): Layout {
  const saved = preference('layout.' + session.id)
  if (saved === 'focus' || saved === 'standard' || saved === 'task') return saved
  return session.doc.task ? 'task' : 'standard'
}

interface ReaderProps {
  session: ReadingSession
  destination?: { markId: string }
  prefs: Preferences
  changePrefs(v: Preferences): void
  openLibrary(): void
  openImport(): void
  revise(): void
  copy(): Promise<void>
}
type Popup = 'auto' | 'timer' | 'layout' | 'questions' | 'finish' | 'type' | 'more' | 'plan' | 'help' | { mark?: Mark; anchor: Anchor }

function MoreMenu({ close, plan, revise, exportFile, help, questions, timer, finish, hasTask, done, auto }: {
  auto?: () => void
  questions(): void; timer(): void; finish(): void; hasTask: boolean; done: boolean
  close(): void; plan(): void; revise(): void; exportFile(): void; help(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, close)
  return <div ref={ref} className="popover more" role="menu">
    <button role="menuitem" onClick={plan}><SlidersHorizontal/>阅读设置</button>
    <button role="menuitem" onClick={timer}><Clock3/>阅读计时</button>
    {auto && <button role="menuitem" onClick={auto}><Feather/>智能伴读</button>}
    <button role="menuitem" onClick={questions}><ListChecks/>{hasTask ? '编辑练习题' : '添加练习题'}</button>
    <button role="menuitem" onClick={finish}><BookCheck/>{done ? '阅读总结' : '完成阅读'}</button>
    <button role="menuitem" onClick={revise}><FilePen/>修订原文</button>
    <button role="menuitem" onClick={exportFile}><Download/>导出 JSON</button>
    <button role="menuitem" onClick={help}><CircleHelp/>快捷键<span className="grow"/><kbd>?</kbd></button>
  </div>
}

export function Reader({ session, destination, prefs, changePrefs, openLibrary, openImport, revise, copy }: ReaderProps) {
  const { doc, error, dirty, canUndo, canRedo } = useSyncExternalStore(session.subscribe, session.get)
  const { article, reading, annotations, task } = doc
  const locked = examLocked(task)
  const feedback = locked ? noFeedback : doc.feedback
  const problem = currentQuestion(task)
  const done = !!doc.completion.finishedAt
  const { text, title } = article
  const connected = !!session.port.ask
  const canAsk = connected && !locked && reading.assistance === 'passive'
  const lines = useMemo(() => paragraphs(text), [text])
  const words = useMemo(() => countWords(text), [text])
  const [popup, setPopup] = useState<Popup>()
  const [controls, setControls] = useState(loadControls)
  const [inline, setInline] = useState<InlineThread>()
  const [card, setCard] = useState<WordCard>()
  const closeCard = useCallback(() => setCard(undefined), [])
  const word = card && annotations.find(m => m.id === card.id)
  const closeInline = useCallback(() => setInline(undefined), [])
  const [requestingReview, setReview] = useState(false)
  const [bubble, setBubble] = useState<Bubble>()
  const [adding, setAdding] = useState(false)
  const gesture = useRef({ append: false, precise: false })
  const [active, setActive] = useState<string | null>(null)
  const [layout, setLayout] = useState(() => initialLayout(session))
  const [unpainted, setUnpainted] = useState(false)
  const previousLayout = useRef<Layout>(layout === 'focus' ? (task ? 'task' : 'standard') : layout)
  const focus = layout === 'focus'
  const [panel, setPanel] = useState(layout === 'task' || preference('rail') !== 'closed')
  const [tab, setTab] = useState<Tab>(layout === 'task' ? 'task' : 'notes')
  const [notice, setNotice] = useState('')
  const [narrow, setNarrow] = useState(false)
  const [pinned, setPinned] = useState<Target>()
  const awaiting = useRef<{ target: Target; turnId: string; inline?: boolean } | null>(null)
  const [reattach, setReattach] = useState<{ original: Mark; draft: Mark }>()
  const root = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { seconds, running, idle, begin, pause, correct, restart } = useProgress(session, area, lines)
  const timerLabel = running ? '暂停计时' : reading.startedAt || seconds ? '继续计时' : '开始阅读'
  const markPlace = useCallback((start: number) => {
    const remove = start === session.doc.reading.bookmark
    session.update(setBookmark(session.doc, remove ? undefined : start))
    toast(remove ? '已取消书签' : '书签已保存 · 第 ' + (paragraphAt(lines, start) + 1) + ' 段')
  }, [session, lines])
  const [lastVisit, setLastVisit] = useState<Pick<typeof reading, 'position' | 'progress'>>()
  function bookmark() {
    if (reading.bookmark === undefined) return
    session.capturePosition?.()
    const { position, progress } = session.doc.reading
    setLastVisit({ position, progress })
    locate(reading.bookmark)
  }
  const timer = () => { session.captureTime?.(); setPopup('timer') }
  const tray = reading.selection && (adding || reading.selection.fragments || reattach)
  useLayoutEffect(() => {
    const article = area.current?.querySelector<HTMLElement>('[data-article]')
    if (article && reading.selection) return showHeld(article, lines, reading.selection)
  }, [lines, reading.selection, annotations, feedback])
  useLayoutEffect(() => {
    const paper = area.current?.querySelector<HTMLElement>('[data-article]')
    if (paper && problem && layout === 'task') return highlight(paper, lines, problem.evidence, 'margin-evidence')
  }, [lines, annotations, feedback, problem?.evidence, layout])
  const showPanel = panel && !focus
  const last = recent(doc)
  const currentTarget: Target = pinned ?? (reading.selection
    ? { anchor: reading.selection, annotationId: null, parentId: null }
    : last && !last.anchor.orphaned
      ? { anchor: last.anchor, annotationId: last.id, parentId: null }
      : { anchor: paragraphAnchor(text, reading.position, lines), annotationId: null, parentId: null })

  function toast(message: string) {
    clearTimeout(toastTimer.current)
    setNotice(message)
    toastTimer.current = setTimeout(() => setNotice(''), 3200)
  }
  function switchLayout(next: Layout) {
    session.capturePosition?.()
    if (!focus) previousLayout.current = layout
    setLayout(next)
    remember('layout.' + session.id, next)
    setBubble(undefined)
    if (next !== 'focus') {
      setUnpainted(false)
      setPanel(true)
      setTab(next === 'task' ? 'task' : 'notes')
    }
  }
  function reveal(which: Tab) {
    if (focus) switchLayout(previousLayout.current)
    setTab(which); setPanel(true)
  }
  function togglePanel(open: boolean) {
    session.capturePosition?.()
    if (focus && open) switchLayout(previousLayout.current)
    setPanel(open)
    remember('rail', open ? 'open' : 'closed')
  }
  function locate(offset: number) {
    if (area.current) jump(area.current, lines, offset)
  }
  useEffect(() => {
    if (!destination) return
    let current = true
    void document.fonts.ready.then(() => {
      if (!current) return
      const mark = session.doc.annotations.find(m => m.id === destination.markId)
      if (!mark || mark.anchor.orphaned) { toast('原文位置已变化，请重新核对。'); return }
      setActive(mark.id)
      setPinned({ anchor: mark.anchor, annotationId: mark.id, parentId: null })
      if (area.current) jump(area.current, lines, mark.anchor.start)
      if (root.current && root.current.clientWidth < 870) setPanel(false)
    })
    return () => { current = false }
  }, [destination, session, lines])
  function arrive(item: Feedback) {
    if (examLocked(session.doc.task)) return
    if (automatic.accept(item.turnId)) {
      toast('智能伴读 · ' + item.message.slice(0, 75) + (item.message.length > 75 ? '…' : ''))
      return
    }
    const sent = awaiting.current
    if (sent && sent.turnId === item.turnId) {
      awaiting.current = null
      if (sent.inline) {
        if (inline?.turnId === sent.turnId && area.current && visibleAnchor(area.current, lines, sent.target.anchor, inline.preferred)) {
          setInline({ ...inline, reply: item })
          return
        }
        toast('伴读已回复 · 可在伴读栏查看')
        return
      }
      if (!assistant.question && sent.target.annotationId === currentTarget.annotationId &&
          sent.target.parentId === currentTarget.parentId && sameLocation(sent.target.anchor, currentTarget.anchor)) {
        setActive(item.id)
        setPinned({ anchor: item.anchor, parentId: item.id, annotationId: item.annotationId })
      }
    }
    if (!showPanel || tab !== 'coach') toast('有一条新的伴读批注')
  }
  const assistant = useAssistant(session, arrive, locate, () => {
    setReview(false)
    if (popup !== 'finish') toast('阅读总结已保存 · 可从更多操作查看')
  })
  const automatic = useAutomatic(session, assistant, toast)
  function cancelAnswer() {
    automatic.cancelPending()
    awaiting.current = null
    setReview(false)
    closeInline()
    void assistant.cancel()
  }
  function askInline() {
    const anchor = session.doc.reading.selection
    if (!anchor || reattach) return
    if (!canAsk) {
      toast(locked ? '严格考试交卷前暂停伴读' : connected ? '当前为静默模式' : '原位提问需要 DSH 插件')
      return
    }
    if (!area.current || !visibleAnchor(area.current, lines, anchor, bubble?.preferred)) {
      toast('请回到选区附近提问')
      return
    }
    assistant.clearError()
    setInline({ target: { anchor, annotationId: null, parentId: null }, preferred: bubble?.preferred, draft: '' })
    setBubble(undefined)
  }
  function sendInline() {
    if (!inline || !inline.draft.trim() || assistant.busy || !canAsk) return
    const turnId = uid()
    awaiting.current = { target: inline.target, turnId, inline: true }
    setInline({ ...inline, turnId })
    void assistant.send(inline.target, inline.draft, { inline: true, turnId })
    area.current?.focus({ preventScroll: true })
  }
  const clear = useCallback(() => {
    window.getSelection()?.removeAllRanges()
    setAdding(false)
    setBubble(undefined)
    setInline(undefined)
  }, [])
  function saveSelection(anchor: Anchor | null) {
    const file = session.doc
    if (file.reading.selection === anchor) return
    session.update({ ...file, reading: { ...file.reading, selection: anchor } }, { delay: 150 })
  }
  function cancelSelection() {
    clear(); setReattach(undefined); saveSelection(null)
  }
  function dropPart(index: number) {
    if (!reading.selection) return
    const parts = partsOf(reading.selection).filter((_, i) => i !== index)
    if (!parts.length) { clear(); saveSelection(null); return }
    window.getSelection()?.removeAllRanges()
    const anchor = joinAnchors(text, parts)
    saveSelection(anchor)
    if (parts.length === 1 && !bubble?.anchor) setAdding(true)
    if (bubble?.anchor) setBubble({ ...bubble, anchor })
  }
  const close = () => setPopup(undefined)
  const exportFile = () => { close(); download(session.forExport()) }
  const plan = () => setPopup('plan')
  const showHelp = () => setPopup('help')
  const finish = () => { session.capturePosition?.(); session.captureTime?.(); setPopup('finish') }
  const questions = () => { session.capturePosition?.(); setPopup('questions') }
  const edit = (mark: Mark) => { clear(); setPopup({ mark, anchor: mark.anchor }) }

  useEffect(() => {
    const node = root.current!
    let compact: boolean | undefined
    const adjust = () => {
      const small = node.clientWidth < 870
      if (small !== compact) {
        setNarrow(small)
        if (small) setPanel(false)
        else if (compact) setPanel(initialLayout(session) === 'task' || preference('rail') !== 'closed')
        compact = small
      }
      setBubble(undefined)
    }
    const observer = new ResizeObserver(adjust)
    observer.observe(node)
    adjust()
    return () => { observer.disconnect(); clearTimeout(toastTimer.current) }
  }, [])

  function selectItem(item: Mark | Feedback) {
    if (item.anchor.orphaned) { toast('引文位置待核对，请重新关联原文。'); return }
    cancelSelection()
    setActive(item.id)
    setPinned({ anchor: item.anchor, annotationId: isMark(item) ? item.id : item.annotationId, parentId: isMark(item) ? null : item.id })
    if (narrow) setPanel(false)
    locate(item.anchor.start)
  }
  function focusTarget(item?: Mark | Feedback) {
    if (item) saveSelection(null)
    setPinned(item ? { anchor: item.anchor, annotationId: isMark(item) ? item.id : item.annotationId,
      parentId: isMark(item) ? null : item.id } : undefined)
    if (item) setActive(item.id)
    clear()
    reveal('coach')
    requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>('.compose-box textarea')?.focus())
  }

  const peek = useCallback((ids: string[], el: HTMLElement) => {
    if (gesture.current.append || !el.isConnected) return
    const rects = el.getClientRects()
    if (!rects.length) return
    const linked = [...session.doc.annotations, ...session.doc.feedback].find(m => m.anchor.fragments && ids.includes(m.id))
    if (linked) setActive(linked.id)
    setBubble({ ids, first: rects[0], last: rects[rects.length - 1] })
  }, [session])
  const feedbackClick = useCallback((item: Feedback) => {
    setPinned({ anchor: item.anchor, parentId: item.id, annotationId: item.annotationId })
    setActive(item.id); reveal('coach'); clear()
  }, [clear, focus])
  function chooseItem(item: Mark | Feedback) {
    setActive(item.id)
    if (isMark(item)) edit(item)
    else feedbackClick(item)
  }

  function attach(anchor: Anchor) {
    if (!reattach) return
    const { original, draft } = reattach
    const current = session.doc.annotations.find(m => m.id === original.id)
    const fields = ['type', 'note', 'interpretation', 'resolved', 'review'] as const
    const changed = fields.filter(key => draft[key] !== original[key])
    if (!current || current.anchor !== original.anchor ||
        changed.some(key => current[key] !== original[key] && current[key] !== draft[key])) {
      cancelSelection()
      toast('这条标注已删除或修改，未覆盖新内容。请重新调整。')
      return
    }
    const patch = Object.fromEntries(changed.map(key => [key, draft[key]]))
    session.update(editMark(session.doc, original.id, { anchor, ...patch }), { undoable: true })
    setPinned(undefined)
    setReattach(undefined); clear(); toast('已重新关联原文'); setActive(original.id)
  }
  function selection(append = false, precise = false) {
    const prose = area.current?.querySelector<HTMLElement>('[data-article]')
    if (!prose || popup) return
    try {
      const hit = selectionIn(prose, text, lines, precise)
      if (!hit) {
        if (!append) saveSelection(null)
        return
      }
      if (reattach?.original.anchor.orphaned && !reattach.original.anchor.fragments) { attach(hit.anchor); return }
      const held = session.doc.reading.selection
      const anchor = append && held ? joinAnchors(text, [held, hit.anchor]) : hit.anchor
      setAdding(false); setActive(null); setPinned(undefined)
      setBubble({ ...hit, anchor, preferred: hit.anchor.start })
      saveSelection(anchor)
    } catch (e) { toast(errorText(e)) }
  }
  function commit(kind: Kind, anchor?: Anchor, data?: MarkChange) {
    if (!anchor) return
    if (!data && kind === 'note') { setPopup({ anchor }); clear(); return }
    try {
      let next = annotate(session.doc, anchor, kind, data?.note, data?.interpretation)
      if (data?.resolved || data?.review || data?.vocabulary) next = editMark(next, recent(next)!.id, data)
      if (!locked && controls.local && (kind === 'word' || kind === 'phrase')) {
        const result = lookUpMark(next, recent(next)!, false)
        next = result.file
        setCard(result.card)
      }
      session.update(next, { undoable: true })
      automatic.add(recent(next)!)
      setActive(next.reading.lastAnnotationId); setPinned(undefined)
      if (tab === 'coach' && !assistant.busy && !assistant.question) setTab('notes')
      clear(); close()
    } catch (e) { toast(errorText(e)) }
  }
  function localLookup(mark: Mark) {
    if (locked) return
    const result = lookUpMark(session.doc, mark, true)
    session.update(result.file)
    setCard(result.card)
    if (narrow) setPanel(false)
  }
  function studyWord(mark: Mark) {
    closeCard()
    if (!canAsk) return
    if (area.current && !visibleAnchor(area.current, lines, mark.anchor)) locate(mark.anchor.start)
    setInline({ target: { anchor: mark.anchor, annotationId: mark.id, parentId: null },
      draft: '请结合此处的语境、搭配和语法，帮我深入理解。不要透露题目答案。' })
  }
  function saveEdit(data: MarkChange) {
    if (typeof popup !== 'object') return
    if (!popup.mark) commit(data.type, popup.anchor, data)
    else {
      session.update(editMark(session.doc, popup.mark.id, data), { undoable: true })
      setActive(popup.mark.id); close()
    }
  }
  function remove() {
    if (typeof popup !== 'object' || !popup.mark) return
    session.update(removeMark(session.doc, popup.mark.id), { undoable: true })
    setPinned(undefined); setActive(null); close(); toast('标注已删除 · Ctrl Z 撤销')
  }
  function undo(action: 'undo' | 'redo') {
    session.history(action); clear(); setPinned(undefined); setActive(null); setReattach(undefined)
  }
  function updateTask(next: Task) {
    session.update({ ...session.doc, task: next })
  }
  function saveQuestions(draft: QuestionsDraft) {
    const next = confirmedQuestions(draft, session.doc.reading, session.doc.task)
    if (examLocked(next)) {
      automatic.stop()
      if (assistant.busy) cancelAnswer()
      setNotice(''); closeCard()
    }
    updateTask(next)
    setPinned(undefined)
    setActive(null)
    closeInline()
    close()
    switchLayout('task')
  }
  function linkEvidence() {
    const { task, reading } = session.doc
    if (!task || !reading.selection || reattach) return
    try {
      const next = addEvidence(task, text, reading.selection)
      session.update({ ...session.doc, task: next, reading: { ...reading, selection: null } })
      clear()
      toast('已关联第 ' + currentQuestion(next)!.number + ' 题证据')
    } catch (e) { toast(errorText(e)) }
  }
  const taskActions: TaskActions = {
    edit: questions, change: updateTask, link: linkEvidence,
    jump(id) {
      session.capturePosition?.()
      const doc = session.doc
      if (doc.task) updateTask(switchQuestion(doc.task, id, doc.reading))
    },
    visit({ position, progress }) {
      const el = area.current
      if (!el) return
      if (position === 0 || progress > .999) el.scrollTop = (el.scrollHeight - el.clientHeight) * progress
      else jump(el, lines, position, 'reading', progress)
      if (narrow) setPanel(false)
    },
    locate(offset) { locate(offset); if (narrow) setPanel(false) },
    submit() {
      if (task) { updateTask({ ...task, submittedAt: now() }); toast('已交卷，作答和证据已保存到本篇') }
    },
  }
  async function complete(kind?: ReviewKind) {
    if (kind && (!canAsk || assistant.busy)) return
    automatic.stop()
    session.captureTime?.()
    session.capturePosition?.()
    pause()
    if (!session.doc.completion.finishedAt) session.update(completed(session.doc))
    if (!kind) {
      try { await session.flush(); close(); if (!done) toast('已完成阅读 · 计时已暂停') }
      catch { /* the dialog retains the saved draft and retry state */ }
      return
    }
    setReview(true)
    const target = { anchor: paragraphAnchor(text, 0, lines), annotationId: null, parentId: null }
    if (!await assistant.send(target, reviewLabels[kind], { review: kind })) setReview(false)
  }
  const command = useRef<(e: KeyboardEvent) => void>(() => {})
  command.current = e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || !root.current?.getClientRects().length ||
      document.querySelector('dialog[open]') || (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true]'))) return
    if (!root.current?.contains(e.target as Node) && e.target !== document.body && !bubble) return
    const key = e.key.toLowerCase()
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z' || key === 'y') undo(key === 'y' || e.shiftKey ? 'redo' : 'undo')
      else return
    } else if (key === 'escape') {
      if (popup) close()
      else if (inline) closeInline()
      else if (card) closeCard()
      else if (bubble || reattach || reading.selection) cancelSelection()
      else if (focus) switchLayout(previousLayout.current)
      else if (narrow) setPanel(false)
    } else if (popup || inline && !inline.turnId && !inline.reply) return
    else if (key === '?') showHelp()
    else if (key === 'b') togglePanel(!showPanel)
    else if (key === 'f') switchLayout(focus ? previousLayout.current : 'focus')
    else if (key === 'a') focusTarget()
    else if (key === 'q' && reading.selection && !reattach) askInline()
    else if (key === 'e' && reading.selection && task && !reattach) linkEvidence()
    else if (key === 'enter' && reattach && reading.selection) attach(reading.selection)
    else if (/^[1-6]$/.test(key) && reading.selection && !reattach) {
      if (controls.keys === 'classic') commit(kinds[Number(key) - 1], reading.selection)
      else if (key === '1') commit(difficulty(reading.selection), reading.selection)
      else if (key === '2') commit('key', reading.selection)
      else return
    }
    else return
    e.preventDefault(); e.stopPropagation()
  }
  useEffect(() => {
    const release = () => root.current?.classList.remove('ctrl-select')
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') root.current?.classList.add('ctrl-select')
      command.current(event)
    }
    document.addEventListener('keydown', handle, true)
    document.addEventListener('keyup', release, true)
    window.addEventListener('blur', release)
    return () => {
      document.removeEventListener('keydown', handle, true)
      document.removeEventListener('keyup', release, true)
      window.removeEventListener('blur', release)
    }
  }, [])

  const compactTitle = reading.progress > .07
  const percent = Math.round(reading.progress * 100)
  const layers = bubble?.ids ? [...annotations, ...feedback].filter(i => bubble.ids!.includes(i.id)) : []
  const sample = text === sampleText
  const style = { '--size': prefs.size + 'px', '--leading': prefs.leading, '--measure': prefs.width + 'px' } as React.CSSProperties

  return <div className={'reader font-' + prefs.font + (focus ? ' focused' + (unpainted ? ' unpainted' : '') : '') + (showPanel ? ' with-panel' : '')}
    style={style} ref={root}
    onPointerDown={e => {
      if (!(e.target as HTMLElement).closest('.bubble')) setBubble(undefined)
      if (!(e.target as HTMLElement).closest('.inline-card')) closeInline()
      if (!(e.target as HTMLElement).closest('.definition')) closeCard()
      if ((e.target as HTMLElement).closest('[data-line]')) setActive(null)
    }}>
    <header className="bar row">
      <button className="wordmark" title="打开书库" onClick={openLibrary}><Brand/>Margin</button>
      <div className="row file-actions">
        <span className="separator"/>
        <button className="tool" onClick={openLibrary} aria-label="书库"><BookOpen size={16}/><span>书库</span><ChevronDown size={12}/></button>
        <button className="tool import" onClick={openImport} aria-label="导入文章"><Plus size={16}/><span>导入</span></button>
      </div>
      <div className="bar-name cut">{compactTitle || focus ? title : ''}</div>
      <div className="grow"/>
      {automatic.state && <button className="auto-stop row" aria-label="关闭智能伴读" title="关闭智能伴读并清空待发送生词"
        onClick={() => { automatic.stop(); toast('智能伴读已关闭') }}>
        <Feather size={14}/><span>智能伴读 · </span>{automatic.state.left ? '余 ' + automatic.state.left + ' 轮' : '建议中'}
        {!!automatic.state.pending && <span> · 待发 {automatic.state.pending} 词</span>}<X size={13}/>
      </button>}
      <div className="row history">
        <IconButton icon={Undo2} label="撤销" disabled={!canUndo} onClick={() => undo('undo')}/>
        <IconButton icon={Redo2} label="重做" disabled={!canRedo} onClick={() => undo('redo')}/>
        <span className="separator"/>
      </div>
      {focus && <IconButton label={unpainted ? '恢复标注颜色' : '暂时隐藏标注颜色'}
        icon={unpainted ? EyeOff : Eye} active={unpainted} onClick={() => setUnpainted(!unpainted)}/>}
      <LayoutMenu value={layout} open={popup === 'layout'} close={close} show={() => setPopup('layout')} change={switchLayout}/>
      <div className="relative">
        <IconButton label="排版与主题" active={popup === 'type'} onClick={() => setPopup(popup === 'type' ? undefined : 'type')}><span className="aa">Aa</span></IconButton>
        {popup === 'type' && <TypeMenu value={prefs} change={changePrefs} close={close}/>}
      </div>
      <div className="relative">
        <IconButton label="更多操作" icon={Ellipsis} active={popup === 'more'} onClick={() => setPopup(popup === 'more' ? undefined : 'more')}/>
        {popup === 'more' && <MoreMenu close={close} timer={timer} plan={plan} questions={questions} finish={finish}
          auto={automatic.allowed && !automatic.state ? () => setPopup('auto') : undefined}
          hasTask={!!task} done={done} exportFile={exportFile} help={showHelp} revise={() => { close(); revise() }}/>}
      </div>
      <span className="separator"/>
      <IconButton label={showPanel ? '隐藏页边栏' : '显示页边栏'} icon={PanelRight} active={showPanel} onClick={() => togglePanel(!showPanel)}/>
    </header>
    {idle !== null && !done && <div className="notice row" role="status">
      <span>10 分钟没有操作，计时已暂停。</span><span className="grow"/>
      <button onClick={begin}>还在读，继续计时</button>
      {idle > 0 && <button onClick={() => correct(seconds - idle)}>
        {idle === 600 ? '扣除这 10 分钟' : '扣除本段 ' + elapsed(idle)}</button>}
      <button onClick={timer}>修正时间</button>
    </div>}
    {error && <div className="notice row" role="alert">
      <span>{error}</span><span className="grow"/><button onClick={() => void session.flush().catch(() => {})}>重试</button>
      <button onClick={() => void copy().catch(e => toast(errorText(e)))}>另存副本</button><button onClick={exportFile}>导出 JSON</button>
    </div>}
    {reattach && <div className="notice row">
      <span className="cut">{reattach.original.anchor.orphaned ? '请重新划选「' + reattach.original.anchor.quote + '」的位置' :
        '重新划选可替换，Ctrl 追加，底栏点片段可移除。'}</span><span className="grow"/>
      <button onClick={cancelSelection}>取消</button>
      <button disabled={!reading.selection} onClick={() => reading.selection && attach(reading.selection)}>保存调整</button>
    </div>}
    <div className="desk">
      <div className="page">
        <div className="meter"><span style={{ width: percent + '%' }}/></div>
        <div className="reading-area" ref={area} tabIndex={0} role="region" aria-label="文章阅读区"
          onScroll={() => { if (bubble) setBubble(undefined) }}>
          <article className="sheet">
            <header className={'headline' + (sample ? ' essay' : '')}>
              {sample && <Shore/>}
              <div className="kicker"><i/>{sample ? '示例阅读' : '我的阅读'}<span> / </span>{sample ? 'FIELD NOTES' : 'READING'}</div>
              <h1 lang="en" className={title.length > 70 ? 'long-title' : ''}>{title}</h1>
              <div className="row metadata">
                <button className="mode" onClick={plan}>{modeLabels[reading.mode]}<ChevronDown size={12}/></button>
                <span className="meta-sep"/><span>{words.toLocaleString()} 词</span><span className="meta-sep"/>
                <span>约 {Math.max(1, Math.ceil(words / 155))} 分钟</span>
              </div>
            </header>
            <div onMouseDown={e => {
              if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
              const append = e.ctrlKey || e.metaKey || adding
              gesture.current = { append, precise: e.altKey }
              if (append && e.detail < 2) window.getSelection()?.removeAllRanges()
            }} onMouseUp={e => {
              if (e.button === 0 && !(e.target as HTMLElement).closest('button')) {
                selection(gesture.current.append || e.ctrlKey || e.metaKey, gesture.current.precise || e.altKey)
              }
            }} onKeyUp={e => { if (e.shiftKey) selection(false, true) }}>
              <Paper {...{ lines, annotations, feedback, active, peek, feedbackClick }} numbers={prefs.numbers} bookmark={reading.bookmark} markPlace={markPlace}/>
            </div>
            <div className="finish row"><i/>
              <button className="end-reading" onClick={finish}><BookCheck size={16}/>{done ? '阅读总结' : '完成阅读'}</button>
              <button onClick={() => { area.current!.scrollTop = 0 }}><ArrowUp size={14}/>回到开头</button><i/>
            </div>
          </article>
        </div>
        {word && card && !locked && !inline && !bubble && !popup && <DefinitionCard key={word.id}
          card={card} mark={word} close={closeCard} ask={canAsk ? () => studyWord(word) : undefined}/>}
        <footer className="status row">
          {tray && reading.selection ? <SelectionTray selection={reading.selection} adding={adding} remove={dropPart}
            cancel={cancelSelection} menu={el => {
              const rect = el.getBoundingClientRect()
              setBubble({ first: rect, last: rect, anchor: reading.selection!, explicit: true })
            }}/> : <>
          {done ? <button className="time" onClick={timer} title="查看阅读时长"><Clock3 size={13}/>{elapsed(seconds)}</button> :
            <button className={'time' + (!running ? ' paused' : '')} onClick={running ? pause : begin} title={timerLabel} aria-label={timerLabel}>
              {running ? <><Clock3 size={13}/><Pause size={13}/></> : <Play size={13}/>}
              {!running && <span>{timerLabel}</span>}{(running || seconds > 0) && elapsed(seconds)}
            </button>}
          {reading.bookmark !== undefined && <button className="link small bookmark-link" onClick={bookmark}
            aria-label="返回书签" title="返回书签"><Bookmark size={13}/>{paragraphAt(lines, reading.bookmark) + 1}</button>}
          {lastVisit && <button className="link small back-position" onClick={() => {
            taskActions.visit(lastVisit)
            setLastVisit(undefined)
          }}>上次浏览</button>}
          <span className="meta-sep"/><span className="percent">{percent}%</span>
          {done && <button className="link small" onClick={finish}>已完成 · 总结</button>}
          {!showPanel && problem && <button className="link small" onClick={() => switchLayout('task')}>第 {problem.number} 题</button>}
          {assistant.busy && !inline && !requestingReview && (!showPanel || tab !== 'coach') &&
            <button className="link small" onClick={cancelAnswer}>回答中 · 停止</button>}
          <span className="grow"/>
          <span className="sync">{!dirty && <Check size={14}/>} {error ? '保存失败' : dirty ? '保存中…' : '已保存到本地'}</span>
          <IconButton label="查看快捷键" icon={CircleHelp} onClick={showHelp}/>
          {!showPanel && <button className="link small" onClick={() => focusTarget()}><Feather size={14}/>伴读</button>}
          </>}
        </footer>
      </div>
      {showPanel && narrow && <button className="scrim" aria-label="返回阅读" onClick={() => togglePanel(false)}/>}
      {showPanel && <Rail {...{ doc, lines, active, tab, setTab, edit, connected, plan, focusTarget, exportFile }}
        task={layout === 'task' ? taskActions : undefined} simpleKeys={controls.keys === 'simple'}
        hide={() => togglePanel(false)} activate={selectItem}
        resolve={m => session.update(editMark(session.doc, m.id, { resolved: !m.resolved }), { undoable: true })}
        lookup={localLookup} review={m => session.update(editMark(session.doc, m.id, { review: !m.review }), { undoable: true })}
        reattach={m => { cancelSelection(); setReattach({ original: m, draft: m }); if (narrow) setPanel(false) }}
        target={currentTarget} send={() => {
          if (assistant.busy || !assistant.question.trim()) return
          const turnId = uid()
          awaiting.current = { target: currentTarget, turnId }
          void assistant.send(currentTarget, undefined, { turnId })
        }} cancel={cancelAnswer}
        question={assistant.question} typeQuestion={assistant.typeQuestion} pendingQuestion={assistant.pendingQuestion}
        busy={assistant.busy} error={assistant.error}/>}
    </div>
    {bubble && !inline && (controls.menu !== 'hidden' || bubble.ids || bubble.explicit) &&
      <SelectionMenu controls={controls} evidence={problem ? { number: problem.number, add: linkEvidence } : undefined} bubble={bubble} items={layers} mark={kind => commit(kind, bubble.anchor)} open={chooseItem}
      append={() => { clear(); setAdding(true) }}
      attach={reattach && bubble.anchor ? () => attach(bubble.anchor!) : undefined}
      ask={canAsk ? askInline : undefined}/>}
    {inline && canAsk && <Inline thread={inline} area={area} lines={lines} busy={assistant.busy}
      error={assistant.error} send={sendInline} change={setInline} close={closeInline} cancel={cancelAnswer}/>}
    {popup === 'questions' && <QuestionDialog task={task} close={close} save={saveQuestions}/>}
    {popup === 'auto' && <AutoDialog close={close} start={automatic.start}/>}
    {popup === 'timer' && <TimeDialog {...{ doc, seconds, correct, close }}/>}
    {popup === 'finish' && <Finish {...{ doc, seconds, connected, close, complete }} cancel={cancelAnswer}
      reviewing={requestingReview && assistant.busy} busy={assistant.busy} error={error || assistant.error}
      resume={() => { try { restart(); clear(); setLastVisit(undefined); close() } catch (e) { toast(errorText(e)) } }} change={self => session.update({ ...session.doc,
        completion: { ...session.doc.completion, self } }, { delay: 250 })}/>}
    {notice && <div className="toast row" role="status">{notice}<IconButton label="关闭提示" icon={X} onClick={() => setNotice('')}/></div>}
    {typeof popup === 'object' && <EditDialog {...popup} close={close} save={saveEdit} remove={remove}
      adjust={m => { close(); setReattach({ original: popup.mark!, draft: m }); saveSelection(m.anchor); setAdding(false); if (narrow) setPanel(false) }}/>}
    {popup === 'help' && <Help close={close} connected={connected} controls={controls}/>}
    {popup === 'plan' && <Plan reading={reading} controls={controls} close={close} save={(patch, settings) => {
      setControls(settings)
      session.update({ ...session.doc, reading: { ...session.doc.reading, ...patch } })
      assistant.clearError(); close()
    }} unlink={session.port.unlink ? async () => {
      automatic.stop()
      await session.flush()
      session.revision = await session.port.unlink!(session.id, session.revision)
      assistant.clearError()
    } : undefined}/>}
  </div>
}
