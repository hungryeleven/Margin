import * as React from 'react'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessageCircle, Feather, Check, Plus, X, Link2, Ellipsis, CircleHelp } from 'lucide-react'
import { kinds, labels, type Feedback, type Kind, type Mark } from '../core/model.ts'
import { contentKind, hasKind, kindsOf, type LabelAction } from '../core/marks.ts'
import { paragraphAt, partsOf, splitLayers, type Anchor, type Paragraph } from '../core/text.ts'
import { placeNear } from './selection.ts'
import type { Controls } from './Settings.tsx'
import { Dot, Tag } from './ui.tsx'

export interface Bubble {
  first: DOMRect
  last: DOMRect
  anchor?: Anchor
  preferred?: number
  explicit?: boolean
  ids?: string[]
  targetId?: string
}
type Painted = Mark | Feedback
export function isMark(value: Painted): value is Mark { return 'type' in value }
function kindPriority(mark: Mark) {
  return ['word', 'phrase', 'doubt', 'note', 'key', 'sentence'].indexOf(mark.type)
}
type PaintProps = {
  lines: Paragraph[]
  annotations: Mark[]
  feedback: Feedback[]
  active: string | null
  numbers: boolean
  bookmark?: number
  markPlace(start: number): void
  peek: (ids: string[], element: HTMLElement) => void
  feedbackClick: (note: Feedback) => void
}
export const Paper = memo(function Paper({ lines, annotations, feedback, active, numbers, bookmark, markPlace, peek, feedbackClick }: PaintProps) {
  const { byId, parts, comments } = useMemo(() => {
    const items = [...annotations.filter(m => !m.retained), ...feedback]
    const byId = new Map(items.map(m => [m.id, m]))
    const comments = new Map<number, Feedback[]>()
    for (const note of feedback) {
      if (note.anchor.orphaned) continue
      const i = paragraphAt(lines, note.anchor.start)
      if (!comments.has(i)) comments.set(i, [])
      comments.get(i)!.push(note)
    }
    return { byId, parts: splitLayers(lines, items), comments }
  }, [annotations, feedback, lines])

  function linkHover(element: HTMLElement, ids: string[], on: boolean) {
    const root = element.closest('[data-article]')
    for (const id of ids) {
      if (!byId.get(id)?.anchor.fragments) continue
      root?.querySelectorAll('mark[data-ids~="' + id + '"]').forEach(el => el.classList.toggle('linked-hover', on))
    }
  }

  return <div className={'prose' + (numbers ? ' numbered' : '')} lang="en" data-article="">
    {parts.map((row, index) => {
      const notes = comments.get(index)
      const saved = lines[index].start === bookmark
      return <div className="paragraph" key={lines[index].start} data-number={String(index + 1).padStart(2, '0')}>
        {(numbers || saved) && <button className="para-number" tabIndex={-1} data-number={String(index + 1).padStart(2, '0')}
          aria-label={saved ? '取消第 ' + (index + 1) + ' 段书签' : '读到这里 · 第 ' + (index + 1) + ' 段'}
          aria-pressed={saved} title={saved ? '取消书签' : '读到这里'} onClick={() => markPlace(lines[index].start)}/>}
        <p data-line={index} data-start={lines[index].start}>
          {row.length === 1 && !row[0].ids.length ? row[0].text : row.map(piece => {
            if (!piece.ids.length) return piece.text
            const items = piece.ids.map(id => byId.get(id)!)
            const marks = items.filter(isMark).sort((a,b) => kindPriority(a) - kindPriority(b))
            const unique = [...new Set(marks.flatMap(kindsOf))]
            const paint = unique[0]
            const under = paint !== 'sentence' && unique.includes('sentence') ? 'sentence' : unique[1]
            const ai = items.length > marks.length
            const selected = active && piece.ids.includes(active)
            const flags = [paint, under && 'line-' + under, ai && 'agent-line',
              items.some(v => 'kind' in v && v.kind === 'highlight') && 'agent-highlight',
              selected && 'lit', paint && marks.filter(m => hasKind(m, paint)).every(m => m.resolved) && 'resolved']
            const style = unique.length > 2 ? {
              boxShadow: unique.slice(1).filter(k => k !== under).map((k, i) =>
                'inset 0 -' + (2 + i * 2) + 'px var(--' + k + '-ink)').join(','),
            } : undefined
            return <mark className={flags.filter(Boolean).join(' ')} key={piece.start}
              data-ids={piece.ids.join(' ')} style={style}
              onMouseEnter={e => linkHover(e.currentTarget, piece.ids, true)}
              onMouseLeave={e => linkHover(e.currentTarget, piece.ids, false)}
              onClick={e => {
                if (!e.ctrlKey && !e.metaKey && window.getSelection()?.isCollapsed !== false) peek(piece.ids, e.currentTarget)
              }}>{piece.text}</mark>
          })}
        </p>
        {notes && <button title="查看此段伴读批注" aria-label={'查看第 ' + (index + 1) + ' 段伴读批注'} className="pin"
          onClick={() => feedbackClick(notes.at(-1)!)}>
          <MessageCircle size={15} aria-hidden="true" />
          {notes.length > 1 && <span>{notes.length}</span>}
        </button>}
      </div>
    })}
  </div>
})

interface MenuProps {
  controls: Controls
  evidence?: { number: number; add(): void }
  bubble: Bubble
  items: Painted[]
  current?: Mark
  mark(kind: LabelAction): void
  saveNote(note: string): void
  open(item: Painted): void
  ask?(): void
  append(): void
  attach?(): void
}
export function SelectionMenu({ bubble, items, current, mark, saveNote, open, ask, append, attach, controls, evidence }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const compact = controls.menu === 'simple' && !expanded
  const intuitive = controls.keys === 'intuitive'
  const classic = controls.keys === 'classic'
  const [note, setNote] = useState<string>()
  const active = current ? kindsOf(current) : []
  const label = (kind: Kind, display = labels[kind], key?: number) => <button key={kind} aria-label={display}
    aria-pressed={active.includes(kind)} onClick={() => mark(kind)}><Dot kind={kind}/>{display}{key && <kbd>{key}</kbd>}</button>
  const auto = <button onClick={() => mark('auto')} aria-label="不懂" aria-pressed={active.some(contentKind)}>
    <CircleHelp size={14}/>不懂{!classic && <kbd>1</kbd>}</button>
  useLayoutEffect(() => {
    placeNear(ref.current!, bubble.first, bubble.last)
  }, [bubble, ask, compact, evidence, attach, note, current])
  const askButton = ask && <button className="ask-select" onClick={ask} aria-label="问 AI"><Feather size={14}/>问 AI<kbd>Q</kbd></button>
  const evidenceButton = evidence && <button className="append" onClick={evidence.add} aria-label={'关联第 ' + evidence.number + ' 题证据'}>
    <Link2 size={14}/>{evidence.number} 题证据<kbd>E</kbd></button>
  return <div className={'bubble' + (bubble.ids ? ' overlap' : '')} ref={ref} role="toolbar" aria-label={bubble.ids ? '重叠标注' : '划词标注'}
    onMouseDown={e => { if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault() }}>
    {bubble.ids ? <>
      <div className="eyebrow">这里有 {items.length} 条标记</div>
      {items.map(item => <button key={item.id} onClick={() => open(item)}>
        {isMark(item) ? <>{kindsOf(item).map(k => <Tag key={k} kind={k}/>)}{item.retained && '保留资料'}</> : <span className="tag"><Feather size={14}/>伴读</span>}
        <span className="cut">{isMark(item) && (item.note || item.interpretation) || item.anchor.quote.slice(0, 75)}</span>
        {isMark(item) && item.resolved && <Check size={13}/>}
      </button>)}
    </> : note !== undefined ? <div className="quick-note">
      <textarea autoFocus value={note} rows={3} maxLength={4000} aria-label="原位备注" placeholder="写下自己的理解或线索…"
        onChange={e => setNote(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveNote(note) }
          if (e.key === 'Escape') { e.stopPropagation(); setNote(undefined) }
        }}/>
      <div className="row"><span className="meta">Ctrl + Enter 保存</span><span className="grow"/>
        <button onClick={() => setNote(undefined)}>取消</button>
        <button className="primary" disabled={!current && !note.trim()} onClick={() => saveNote(note)}>保存备注</button></div>
    </div> : <>
      {attach ? <button className="ask-select" onClick={attach}><Check size={14}/>完成关联</button> :
        compact || intuitive ? <>
          {auto}{label('key', '重点', classic ? 3 : 2)}
          {intuitive && label('doubt', '存疑', 3)}
        </> : kinds.map((k, i) => k === 'note' ? null : label(k, labels[k], classic ? i + 1 : k === 'key' ? 2 : undefined))}
      {!attach && (!compact || current) && <button aria-label="备注" aria-pressed={!!current?.note || active.includes('note')}
        onClick={() => setNote(current?.note ?? '')}><Dot kind="note"/>备注{classic && <kbd>6</kbd>}</button>}
      {!attach && current && <button aria-label="编辑此标注" onClick={() => open(current)}>编辑</button>}
      {!attach && active.length > 0 && <button className="cancel-label" onClick={() => mark('clear')}>取消标注</button>}
      {compact && !attach && <button aria-label="更多标注" title="更多标注" onClick={() => setExpanded(true)}><Ellipsis size={16}/></button>}
      {!compact && <><span className="separator"/>
      <button onClick={append} className="append" aria-label="追加选区" title="按住 Ctrl 继续拖选或双击，按住 Alt 精确划选">
        <Plus size={14}/>追加<kbd>Ctrl</kbd>
      </button>
      </>}
      {!attach && evidenceButton}{!attach && askButton}
    </>}
  </div>
}

export function SelectionTray({ selection, adding, remove, cancel, menu }: {
  selection: Anchor; adding: boolean; remove(index: number): void; cancel(): void; menu(el: HTMLElement): void
}) {
  const parts = partsOf(selection)
  return <div className="pick-strip row" role="group" aria-label="待标注片段">
    <span>{adding ? '请划选下一段' : '联合选区 · ' + parts.length}</span>
    <div className="pick-list row">
      {parts.map((part, i) => <button key={part.start} lang="en" title={'移除「' + part.quote.slice(0, 100) + '」'}
        aria-label={'移除第 ' + (i + 1) + ' 个片段'} onClick={() => remove(i)}>
        <span className="cut">{part.quote.slice(0, 80)}</span><X size={12}/>
      </button>)}
    </div>
    <span className="grow"/>
    <button className="link" onClick={e => menu(e.currentTarget)}>标注</button>
    <button onClick={cancel} aria-label="取消选区">取消<kbd>Esc</kbd></button>
  </div>
}
