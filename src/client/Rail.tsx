import * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, BookOpen, BookmarkPlus, ChevronDown, CircleCheck, CornerDownRight, Feather, Highlighter, LocateFixed,
  Pencil, Send, SlidersHorizontal, Square, X } from 'lucide-react'
import { hasKind, keyOf, kindsOf, vocabularyKind } from '../core/marks.ts'
import { decisionLabels, kinds, labels, type Feedback, type Kind, type Mark, type ReadingFile } from '../core/model.ts'
import { paragraphAt, type Paragraph } from '../core/text.ts'
import type { Target } from '../core/port.ts'
import { Dot, IconButton, Tag } from './ui.tsx'
import { sampleText } from './sample.ts'

import { examLocked } from '../core/questions.ts'
import { feedbackOrigin } from '../core/reviewEvidence.ts'
import { PinnedTask, TaskPanel, type TaskActions } from './TaskPanel.tsx'

export type Tab = 'notes' | 'coach' | 'task'
interface RailProps {
  unread: boolean
  guide?: React.ReactNode
  task?: TaskActions
  positions: { active: string }
  keys: 'intuitive' | 'simple' | 'classic'
  doc: ReadingFile
  lines: Paragraph[]
  tab: Tab
  setTab(v: Tab): void
  hide(): void
  active: string | null
  activate(item: Mark | Feedback): void
  edit(mark: Mark): void
  resolve(mark: Mark): void
  review(mark: Mark): void
  lookup(mark: Mark): void
  reattach(mark: Mark): void
  connected: boolean
  target: Target
  focusTarget(item?: Mark | Feedback): void
  plan(): void
  send(): void
  cancel(): void
  question: string
  typeQuestion(q: string): void
  busy: boolean
  error: string
  exportFile(): void
  pendingQuestion: string
}

function lineLabel(lines: Paragraph[], m: Mark | Feedback) {
  if (m.anchor.orphaned) return '待核对'
  const count = m.anchor.fragments?.length
  return '第 ' + (paragraphAt(lines, m.anchor.start) + 1) + ' 段' + (count ? ' · ' + count + ' 处' : '')
}
const ordered = (a: Mark, b: Mark) => Number(!a.anchor.orphaned) - Number(!b.anchor.orphaned) ||
  a.anchor.start - b.anchor.start || b.anchor.end - a.anchor.end

const NoteEntry = React.memo(function NoteEntry({ mark, lines, current, expanded, conflict, actions, locked, canAsk }: {
  mark: Mark; lines: Paragraph[]; current: boolean; expanded: boolean; conflict: boolean
  actions: React.RefObject<RailProps>; locked: boolean; canAsk: boolean
}) {
  return <section data-entry={mark.id} className={'entry ' + mark.type + (current ? ' current' : '')}>
    <div className="row entry-top">{mark.retained ? <span className="meta">保留资料</span> : <Tag kind={mark.type}/>}
      <span className="meta">{lineLabel(lines, mark)}</span>
      <span className="grow"/>
      {!locked && !mark.anchor.orphaned && vocabularyKind(mark) &&
        <IconButton label="本地查词" icon={BookOpen} onClick={() => actions.current.lookup(mark)}/>}
      {expanded && <IconButton label={mark.resolved ? '重新打开' : '标为已解决'} active={mark.resolved} icon={CircleCheck} onClick={() => actions.current.resolve(mark)}/>}
      <IconButton label={mark.review ? '移出复习' : '加入复习'} active={mark.review} icon={BookmarkPlus} onClick={() => actions.current.review(mark)}/>
      <IconButton label="编辑标注" icon={Pencil} onClick={() => actions.current.edit(mark)}/>
    </div>
    {(mark.also || conflict) && <div className="row also-tags">
      {kindsOf(mark).slice(1).map(k => <Tag key={k} kind={k}/>)}
      {conflict && <span className="meta">同处旧记录 · 请核对</span>}
    </div>}
    <button className="excerpt" lang="en" title="定位到原文" onClick={() => actions.current.activate(mark)}>
      {mark.anchor.quote.slice(0, 600)}
    </button>
    {!locked && mark.vocabulary?.gloss && <p className="own-gloss">{mark.vocabulary.gloss}</p>}
    {mark.interpretation && <p className="own"><CornerDownRight size={13}/>{mark.interpretation}</p>}
    {mark.note && <p className="personal">{mark.note}</p>}
    {mark.anchor.orphaned ? <button className="link small" onClick={() => actions.current.reattach(mark)}><LocateFixed size={13}/>重新关联原文</button> :
      canAsk && current && <button className="link small" onClick={() => actions.current.focusTarget(mark)}><Feather size={13}/>问伴读</button>}
  </section>
})

function Notes(props: RailProps) {
  const { guide, doc, lines, active, connected, keys, plan } = props
  const locked = examLocked(doc.task)
  // Reader callbacks capture the current layout and selection. Keep them fresh
  // for events without repainting every unchanged entry on each interaction.
  const actions = useRef(props)
  React.useLayoutEffect(() => { actions.current = props })
  const [filter, setFilter] = useState<Kind | 'all'>('all')
  const [stage, setStage] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const matches = useMemo(() => doc.annotations.filter(m => (filter === 'all' || hasKind(m, filter)) &&
    (stage === 'all' || (stage === 'review' ? m.review : stage === 'missing' ? m.anchor.orphaned : m.resolved === (stage === 'done')))).sort(ordered),
    [doc.annotations, filter, stage])
  const sample = doc.article.text === sampleText && doc.recentActions.length === 4 && doc.annotations.length === 3
  const conflicts = useMemo(() => {
    const seen = new Set<string>(), repeated = new Set<string>()
    for (const mark of doc.annotations) {
      if (mark.anchor.orphaned) continue
      const key = keyOf(mark.anchor)
      if (seen.has(key)) repeated.add(key)
      seen.add(key)
    }
    return repeated
  }, [doc.annotations])
  const counts = doc.annotations.length
  if (!counts) return <div className="note-empty">
    <Highlighter size={23}/><h3>从一个词开始</h3>
    <p>双击选词，拖选句子。按数字留下标记，再按一次即可取消。</p>
    <div className="key-guide">{keys !== 'classic' ? <><span><Dot kind="word"/>不懂<kbd>1</kbd></span>
      <span><Dot kind="key"/>重点<kbd>2</kbd></span>
      {keys === 'intuitive' && <span><Dot kind="doubt"/>存疑<kbd>3</kbd></span>}</> :
      kinds.map((k,i) => <span key={k}><Dot kind={k}/>{labels[k]}<kbd>{i + 1}</kbd></span>)}</div>
    <p>{connected && !examLocked(doc.task) ? '按 Q 在选区提问。' : !examLocked(doc.task) ? '收录生词后可在本地查词。' : '交卷后可查词和提问。'}按住 Ctrl 追加不相邻的片段。</p>
    <button className="link" onClick={plan}><SlidersHorizontal size={14}/>标注方案与划词菜单</button>
  </div>
  return <>
    <div className="filters">
      <div className="row">
        <label className="flat-select">
          <span>{filter === 'all' ? '全部类型' : labels[filter]}</span><ChevronDown size={13}/>
          <select aria-label="标注类型筛选" value={filter} onChange={e => setFilter(e.target.value as Kind | 'all')}>
            <option value="all">全部类型</option>
            {kinds.map(k => <option key={k} value={k}>{labels[k]} ({doc.annotations.filter(m => hasKind(m, k)).length})</option>)}
          </select>
        </label>
        <span className="grow"/>
        {sample && <span className="meta">示例标注</span>}
        <IconButton label="更多标注筛选" active={expanded || stage !== 'all'} icon={SlidersHorizontal} onClick={() => setExpanded(!expanded)}/>
      </div>
      {expanded && <div className="choice">
        {[['all','全部'],['review','复习'],['missing','待核对'],['open','未解决'],['done','已解决']].map(([value,label]) =>
          <button key={value} aria-pressed={stage === value} onClick={() => setStage(value)}>{label}</button>)}
      </div>}
    </div>
    <div className="rail-scroll">
      {guide}
      {matches.length === 0 && <div className="empty">没有匹配的标注。<button className="link" onClick={() => { setStage('all'); setFilter('all') }}>清除筛选</button></div>}
      {matches.map(mark => <NoteEntry key={mark.id} mark={mark} lines={lines} current={active === mark.id}
        expanded={expanded} conflict={conflicts.has(keyOf(mark.anchor))} actions={actions}
        locked={locked} canAsk={connected && !locked && doc.reading.assistance === 'passive'}/>)}
    </div>
    <footer className="note-summary row">
      {matches.length} 条标注
      <span className="grow"/><span>按原文排序</span>
    </footer>
  </>
}

export function NewReply() {
  return <span className="new-reply" title="有新回复" aria-label="有新回复" role="img"/>
}

function questionLabel(item: Feedback) {
  const origin = feedbackOrigin(item)
  if (origin === 'automatic' || origin === 'vocabulary') return item.question
  if (origin === 'unknown') return '历史问题 · ' + item.question
  return (item.parentId ? '追问' : '我') + ' · ' + item.question
}

export function Advice({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const summary = text.length > 70 || text.includes('\n')
    ? text.match(/^.{1,70}?[。！？!?]/u)?.[0] || '长回复已保存，请展开查看。'
    : null
  return <>
    <p className="advice">{expanded || !summary ? text : summary}</p>
    {summary && <button className="link small details" title="查看已保存的回复，不发送新请求"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起详解' : '展开原答'}<ChevronDown size={13}/>
    </button>}
  </>
}

function CoachPanel({ doc, lines, connected, target, focusTarget, activate, plan, send, cancel, busy, question, typeQuestion,
  active, error, pendingQuestion, exportFile }: RailProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const enabled = connected && doc.reading.assistance === 'passive'
  const mark = doc.annotations.find(m => m.id === target.annotationId)
  const label = target.parentId ? '追问' : mark ? kindsOf(mark).map(k => labels[k]).join('、') || '资料' : '选区'
  const last = doc.feedback.length
  const messages = useMemo(() => [...doc.feedback].reverse(), [doc.feedback])
  const action = (q: string) => { typeQuestion(q); input.current?.focus() }
  return <>
    <div className="rail-scroll coach-scroll">
      {!enabled && <div className="coach-info">
        <Feather size={21}/>
        <h3>{connected ? '静默阅读中' : '离线阅读'}</h3>
        {connected ? <><p>只记录你的阅读进度和标注。需要提示时，可切换到按需伴读。</p>
          <button className="link" onClick={plan}>打开阅读设置</button></> :
          <><p>这里可以查看已有批注。要提问，请导出这篇文章，在 DeepSeek Harness 的 Margin 面板中导入。</p>
            <button className="link" onClick={exportFile}>导出 JSON 备份</button></>}
      </div>}
      {enabled && !last && !busy && <div className="coach-info">
        <Feather size={22}/><h3>这句话，值得停下来吗？</h3>
        <p>选中原文按 Q，或在下方问最近的标注。先看一条原文线索，展开原答不另用额度。</p>
        <button className="link" onClick={plan}>调整阅读目标</button>
      </div>}
      {busy && <div className="waiting" role="status"><span>{pendingQuestion}</span><p>正在阅读上下文…</p></div>}
      {messages.map((item, i) => <section key={item.id} data-entry={item.id} className={'entry reply' + (active === item.id ? ' current' : '')}>
        <div className="row entry-top">
          <span className="decision"><Feather size={14}/>{decisionLabels[item.decision]}</span><span className="grow"/>
          <span className="meta">{lineLabel(lines, item)}</span>
        </div>
        <button className="excerpt" lang="en" disabled={item.anchor.orphaned} onClick={() => activate(item)}>{item.anchor.quote.slice(0, 500)}</button>
        {item.question && <p className="asked">{questionLabel(item)}</p>}
        <Advice text={item.message}/>
        <div className="row">
          {enabled && !item.anchor.orphaned && <button className="link small" onClick={() => { focusTarget(item); input.current?.focus() }}>
            <CornerDownRight size={14}/>{target.parentId === item.id ? '正在追问' : '追问'}
          </button>}
          <span className="grow"/><span className="meta">{item.source === 'assistant' ? '问答回复' : '页边批注'} {last - i}</span>
        </div>
      </section>)}
    </div>
    {enabled && <form className="composer" onSubmit={e => { e.preventDefault(); send() }}>
      {error && <p role="alert">{error}</p>}
      <div className="row subject">
        <span className="subject-label">{label}</span>
        <span className="cut" lang="en" title={target.anchor.quote}>{target.anchor.quote.slice(0,300)}</span>
        <span className="grow"/>
        {target.parentId && <IconButton icon={X} label="结束追问" onClick={() => focusTarget()}/>}
      </div>
      {!question && !busy && <div className="row quick">
        <button type="button" onClick={() => action('这句有必要弄懂吗？')}>有必要弄懂吗？</button>
        <button type="button" onClick={() => action(mark?.interpretation ? '我的理解哪里有偏差？' : '给我一条上下文线索。')}>{mark?.interpretation ? '核对理解' : '给我线索'}</button>
      </div>}
      <div className="compose-box">
        <textarea ref={input} rows={2} maxLength={2000} aria-label="伴读问题" placeholder={target.parentId ? '继续追问…' : '说说你卡在哪里…'}
          value={question} onChange={e => typeQuestion(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
          }}/>
        <div className="row">
          <span className="meta">{target.parentId ? '发送追问会另用 DSH 额度' : '发送将使用 DSH 额度'} · 宿主不支持直连时使用本篇会话</span><span className="grow"/>
          {busy ? <IconButton label="停止回答" icon={Square} onClick={cancel}/> :
            <IconButton label="发送问题" type="submit" className="send" icon={question.trim() ? ArrowUp : Send} disabled={!question.trim()}/>}
        </div>
      </div>
    </form>}
  </>
}

export function Rail(props: RailProps) {
  const ref = useRef<HTMLElement>(null)
  const { doc, active, tab, setTab, hide, task } = props
  const locked = examLocked(doc.task)
  useEffect(() => {
    if (!active) { props.positions.active = ''; return }
    if (props.positions.active === active) return
    const el = ref.current?.querySelector<HTMLElement>('[data-entry="' + active + '"]')
    const scroller = el?.parentElement
    if (!el || !scroller) return
    props.positions.active = active
    const rect = el.getBoundingClientRect(), box = scroller.getBoundingClientRect()
    if (rect.top < box.top || rect.bottom > box.bottom) scroller.scrollTop += rect.top - box.top
  }, [active, tab, doc.feedback.length])
  return <aside className={'rail' + (task ? ' task-rail' : '')} ref={ref} aria-label="页边栏">
    <header className="row rail-head">
      {task && <button className={tab === 'task' ? 'chosen' : ''} onClick={() => setTab('task')}
        aria-pressed={tab === 'task'}>题目</button>}
      <button className={tab === 'notes' ? 'chosen' : ''} aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>
        标注<span className="count">{doc.annotations.length}</span>
      </button>
      <button className={tab === 'coach' ? 'chosen' : ''} aria-pressed={tab === 'coach'} onClick={() => setTab('coach')}>
        伴读{!locked && doc.feedback.length > 0 ? <span className="count">{doc.feedback.length}</span> : <Feather size={14}/>}
        {props.unread && <NewReply/>}
      </button>
      <span className="grow"/><IconButton icon={X} label="收起页边栏" onClick={hide}/>
    </header>
    {task && doc.task && tab !== 'task' && <PinnedTask task={doc.task} change={task.change} show={() => setTab('task')}/>}
    {tab === 'task' && task ? <TaskPanel doc={doc} actions={task} lines={props.lines}/> :
      tab === 'notes' ? <Notes {...props}/> : locked ? <div className="note-empty">
        <Feather size={20}/><h3>正在严格考试</h3><p>交卷后可以查看伴读、提问和复盘。</p>
        {task && <button className="link" onClick={() => setTab('task')}>回到当前题目</button>}
      </div> : <CoachPanel {...props}/>}
  </aside>
}
