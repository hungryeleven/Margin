import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { BookmarkCheck, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Flag, Link2,
  ListChecks, MapPin, Pencil, Pin, PinOff, Plus, X } from 'lucide-react'
import type { Reading, ReadingFile, Task } from '../core/model.ts'
import { choices, currentQuestion, examLocked, updateCurrent } from '../core/questions.ts'
import { paragraphAt, partsOf, type Paragraph } from '../core/text.ts'
import { IconButton } from './ui.tsx'

export interface TaskActions {
  edit(): void
  change(task: Task): void
  jump(id: string): void
  link(): void
  visit(position: Pick<Reading, 'position' | 'progress'>): void
  locate(offset: number): void
  submit(): void
}
interface Props { doc: ReadingFile; actions: TaskActions; lines: Paragraph[] }

export function PinnedTask({ task, show, change }: { task: Task; show(): void; change(t: Task): void }) {
  const q = currentQuestion(task)!
  return <section className="pinned-task">
    <div className="row">
      <button className="link" onClick={show}>第 {q.number} 题 · {q.answer ? '已选 ' + q.answer : '未作答'}{q.unsure && ' · 存疑'}</button>
      <span className="grow"/>
      <IconButton icon={task.pinned ? ChevronUp : ChevronDown} label={task.pinned ? '收起题干' : '展开题干'}
        onClick={() => change({ ...task, pinned: !task.pinned })}/>
    </div>
    {task.pinned && <button lang="en" className="stem" onClick={show}>{q.stem}</button>}
  </section>
}

export function TaskPanel({ doc, actions, lines }: Props) {
  const task = doc.task
  const q = currentQuestion(task)
  const scroller = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLDivElement>(null)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="step"]')
    if (current) {
      const parent = nav.current!
      const r = current.getBoundingClientRect(), box = parent.getBoundingClientRect()
      if (r.left < box.left || r.right > box.right) parent.scrollLeft += r.left - box.left - 8
    }
    setConfirm(false)
  }, [q?.id])
  if (!task || !q) return <section className="note-empty">
    <ListChecks size={24}/><h3>带着一道题读</h3>
    <p>粘贴题干和选项，找出原文证据，再决定答案。切到下一题时正文停在原处。</p>
    <button className="primary" onClick={actions.edit}><Plus size={15}/>添加练习题</button>
  </section>
  const { questions, submittedAt } = task
  const index = questions.findIndex(item => item.id === q.id)
  const answered = questions.filter(o => o.answer).length
  const pending = questions.filter(o => o.unsure).length
  const locked = examLocked(task)
  const selection = doc.reading.selection

  return <>
    <div className="task-top">
      <div className="row task-meta">
        <b>{submittedAt ? '已交卷' : locked ? '严格考试' : '日常训练'}</b>
        <span>已答 {answered} / {questions.length}</span>
        {!!pending && <span className="uncertain">{pending} 存疑</span>}
        <span className="grow"/>
        <IconButton icon={Pencil} label="编辑练习题" onClick={actions.edit}/>
      </div>
      <div className="row question-list" ref={nav} aria-label="切换题目">
        {questions.map(item => <button key={item.id} aria-label={'第 ' + item.number + ' 题'}
          title={item.answer ? '已选 ' + item.answer + (item.unsure ? ' · 存疑' : '') : item.unsure ? '存疑' : '未作答'}
          aria-current={item.id === q.id ? 'step' : undefined}
          className={(item.answer ? 'answered ' : '') + (item.unsure ? 'flagged' : '')}
          onClick={() => actions.jump(item.id)}>{item.number}</button>)}
      </div>
    </div>
    <div className="rail-scroll task-scroll" ref={scroller}>
      <div className={'task-stem' + (task.pinned ? ' sticky' : '')}>
        <div className="row">
          <span className="eyebrow">第 {q.number} 题</span>
          <span className="grow"/>
          <IconButton icon={task.pinned ? Pin : PinOff} active={task.pinned}
            label={task.pinned ? '取消题干置顶' : '置顶当前题干'} onClick={() => actions.change({ ...task, pinned: !task.pinned })}/>
        </div>
        <h3 lang="en" className="stem">{q.stem}</h3>
      </div>
      <div className="answers" role="group" aria-label="作答">
        {choices(q).map(o => <button key={o.label} className="answer" aria-label={'选择 ' + o.label}
          aria-pressed={q.answer === o.label} disabled={!!submittedAt}
          onClick={() => actions.change(updateCurrent(task, { answer: q.answer === o.label ? null : o.label }))}>
          <span className="letter">{o.label}</span><span lang="en">{o.text || '选项 ' + o.label}</span>
          {q.answer === o.label && <Check size={15}/>}
        </button>)}
      </div>
      <div className="row task-flag">
        <button className="tool" aria-pressed={q.unsure} onClick={() => actions.change(updateCurrent(task, { unsure: !q.unsure }))}>
          <Flag size={14}/>{q.unsure ? '取消存疑' : '标记存疑'}</button>
        <span className="grow"/><span className="meta">{q.answer ? '已选 ' + q.answer : '未作答'}</span>
      </div>
      <section className="evidence">
        <div className="row">
          <b><Link2 size={15}/>原文证据</b><span className="count">{q.evidence.length}</span>
          <span className="grow"/>
          <button disabled={!selection} className="link small" onClick={actions.link}><Plus size={14}/>关联选区</button>
        </div>
        {!q.evidence.length && <p className="subtle">划选原文后按 E 关联。按住 Ctrl 追加，可以把几处线索放在一起。</p>}
        {q.evidence.map((anchor, i) => <div key={i} className="evidence-group">
          <div className="row">
            <span className="meta">{anchor.orphaned ? '原文已修订 · 待核对' : '证据 ' + (i + 1)}</span>
            <span className="grow"/><IconButton icon={X} label={'移除证据 ' + (i + 1)}
              onClick={() => actions.change(updateCurrent(task, { evidence: q.evidence.filter((_, j) => j !== i) }))}/>
          </div>
          {partsOf(anchor).map((p, j) => <button key={j} className="evidence-part" disabled={anchor.orphaned}
            title={p.quote.slice(0, 500)} onClick={() => actions.locate(p.start)}>
            {!anchor.orphaned && <span>§{paragraphAt(lines, p.start) + 1}</span>}
            <span lang="en">{p.quote.slice(0, 500)}</span>
          </button>)}
        </div>)}
      </section>
      <div className="row task-places">
        {q.start && <button className="link small" onClick={() => actions.visit(q.start!)}><MapPin size={13}/>回到本题起点</button>}
        {q.last && <button className="link small" onClick={() => actions.visit(q.last!)}><BookmarkCheck size={13}/>上次读到</button>}
      </div>
      {locked && <p className="subtle exam-tip">交卷前暂停伴读和 AI 总结。</p>}
    </div>
    <footer className="task-footer">
      {confirm && <div className="submit-check">
        <p>还有 {questions.length - answered} 题未答，{pending} 题存疑。交卷后保留选择并开放伴读。</p>
        <div className="row"><button className="secondary" onClick={() => setConfirm(false)}>继续作答</button>
          <button className="primary" onClick={() => { setConfirm(false); actions.submit() }}>确认交卷</button></div>
      </div>}
      <div className="row">
        <button className="secondary" disabled={!index} onClick={() => actions.jump(questions[index - 1].id)}>
          <ChevronLeft size={14}/>上一题</button>
        {locked && <button className="link" onClick={() => setConfirm(!confirm)}>交卷</button>}
        <button className="primary" disabled={index === questions.length - 1} onClick={() => actions.jump(questions[index + 1].id)}>
          下一题<ChevronRight size={14}/></button>
      </div>
    </footer>
  </>
}
