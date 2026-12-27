import * as React from 'react'
import { useState } from 'react'
import { Check, ChevronLeft, ChevronRight, FilePen, ListPlus, Plus, Trash2, X } from 'lucide-react'
import type { Reading, Task } from '../core/model.ts'
import { blankQuestion, buildTask, examLocked, maxQuestions, parseQuestions, type DraftQuestion } from '../core/questions.ts'
import { Dialog, IconButton } from './ui.tsx'
import { errorText } from './session.ts'

export interface QuestionsDraft {
  items: DraftQuestion[]
  source: string
  mode: Task['mode']
}
export function initialQuestions(task?: Task | null): QuestionsDraft {
  return { source: '', mode: examLocked(task ?? null) ? 'strict' : 'training',
    items: task?.questions.map(({ id, number, stem, options }) => ({ id, number, stem, options })) ?? [] }
}
export function confirmedQuestions(draft: QuestionsDraft, reading: Reading, previous?: Task | null) {
  if (draft.source.trim()) throw Error('还有粘贴的题目未识别，请先点「识别并检查」或清空题目文本。')
  return buildTask(draft.items, draft.mode, reading, previous)
}

export function QuestionEditor({ draft, set, previous }: {
  draft: QuestionsDraft; set(d: QuestionsDraft): void; previous?: Task | null
}) {
  const { items, mode, source } = draft
  const [index, select] = useState(Math.max(0, items.findIndex(q => q.id === previous?.currentId)))
  const [info, setInfo] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [paste, showPaste] = useState(!items.length)
  const item = items[index]
  function go(i: number) { select(i); setConfirm(false) }
  function edit(data: Partial<DraftQuestion>) {
    set({ ...draft, items: items.map((q, i) => index === i ? { ...q, ...data } : q) })
  }
  function add(next: DraftQuestion[]) {
    if (items.length + next.length > maxQuestions) throw Error('每篇最多 100 道题。')
    go(items.length)
    set({ ...draft, source: '', items: [...items, ...next] })
    showPaste(false)
  }
  function parse() {
    try {
      const result = parseQuestions(source)
      if (!result.items.length) throw Error('请粘贴题干和选项。')
      add(result.items)
      setInfo('已识别 ' + result.items.length + ' 道题。' + result.warnings.join(''))
    } catch (e) { setInfo(errorText(e)) }
  }
  function remove() {
    if (!confirm) { setConfirm(true); return }
    set({ ...draft, items: items.filter((_, i) => i !== index) })
    go(Math.max(0, index - 1))
    if (items.length === 1) showPaste(true)
    setInfo('保存后将移除这道题及关联的作答和证据。取消编辑可放弃修改。')
  }
  const letters = [...'ABCDEFGH'].filter(label => !item?.options.some(o => o.label === label))
  return <section className="question-editor stack" aria-label="练习题编辑">
    <div className="row">
      <b>练习题{items.length ? ' · ' + items.length : ''}</b>
      <span className="grow"/>
      {!paste && <button className="link" type="button" onClick={() => showPaste(true)}><ListPlus size={15}/>继续粘贴</button>}
      <button className="link" type="button" disabled={items.length >= maxQuestions || !!source.trim()} onClick={() =>
        add([blankQuestion((items.at(-1)?.number ?? 0) + 1)])}><Plus size={15}/>手动加题</button>
    </div>
    {paste && <>
      <label>粘贴题干与选项
        <textarea rows={5} aria-label="粘贴题目" value={source} spellCheck={false}
          placeholder={'46. What does the writer suggest?\nA) …    B) …    C) …    D) …\n47. …'}
          onChange={e => set({ ...draft, source: e.target.value })}/>
      </label>
      <div className="row">
        <span className="meta">每题另起一行，只在本地识别。</span><span className="grow"/>
        <button className="secondary" type="button" disabled={!source.trim()} onClick={parse}>识别并检查</button>
      </div>
    </>}
    {info && <p role="status" className="subtle">{info}</p>}
    {item && <>
      <div className="row edit-nav">
        <IconButton label="检查上一题" icon={ChevronLeft} onClick={() => go(index - 1)} disabled={!index}/>
        <select aria-label="检查题目" value={index} onChange={e => go(Number(e.target.value))}>
          {items.map((q, i) => <option value={i} key={q.id}>{i + 1} / {items.length}　{q.number || '…'}. {q.stem.slice(0, 48)}</option>)}
        </select>
        <IconButton label="检查下一题" icon={ChevronRight} onClick={() => go(index + 1)} disabled={index === items.length - 1}/>
        <IconButton label="移除这道题" icon={Trash2} onClick={remove}/>
      </div>
      {confirm && <div className="row"><span className="subtle">此题的作答和证据会一起移除。</span><span className="grow"/>
        <button className="link danger" type="button" onClick={remove}>确认移除</button>
        <button className="link" type="button" onClick={() => setConfirm(false)}>保留</button></div>}
      <div className="edit-stem">
        <label>题号<input inputMode="numeric" aria-label="题号" value={item.number || ''} maxLength={4}
          onChange={e => edit({ number: Number(e.target.value.replace(/\D/g, '')) })}/></label>
        <label>题干<textarea rows={2} aria-label="题干" spellCheck={false} value={item.stem}
          onChange={e => edit({ stem: e.target.value })}/></label>
      </div>
      <div className="edit-options">
        {item.options.map((o, i) => <div className="row" key={i}>
          <select aria-label={'第 ' + (i + 1) + ' 个选项字母'} value={o.label} onChange={e =>
            edit({ options: item.options.map((p, j) => j === i ? { ...p, label: e.target.value } : p) })}>
            {[...'ABCDEFGH'].map(l => <option key={l}>{l}</option>)}
          </select>
          <textarea rows={1} aria-label={'选项 ' + o.label} value={o.text} spellCheck={false} onChange={e =>
            edit({ options: item.options.map((p, j) => j === i ? { ...p, text: e.target.value } : p) })}/>
          <IconButton label={'移除选项 ' + o.label} icon={X} onClick={() => edit({ options: item.options.filter((_, j) => i !== j) })}/>
        </div>)}
      </div>
      <div className="row">
        <button type="button" className="link" disabled={!letters.length} onClick={() =>
          edit({ options: [...item.options, ...letters.slice(0, item.options.length ? 1 : 4).map(label => ({ label, text: '' }))] })}>
          <Plus size={14}/>添加选项
        </button>
        <span className="meta">{!item.options.length ? '仅有题干时可直接记录 A–D。' : '请核对字母、选项和题干。'}</span>
      </div>
    </>}
    <div className="choice" role="group" aria-label="题目任务">
      <button type="button" disabled={examLocked(previous ?? null)} aria-pressed={mode === 'training'}
        onClick={() => set({ ...draft, mode: 'training' })}>日常训练</button>
      <button type="button" aria-pressed={mode === 'strict'} onClick={() => set({ ...draft, mode: 'strict' })}>严格考试</button>
    </div>
    <p className="subtle">{mode === 'strict' ? '交卷前暂停伴读和 AI 总结，隐藏已有 AI 内容。请勿导入答案或解析。' :
      '自由切换题目，按需提问。可先记录证据和自己的选择。'}</p>
    {previous && <p className="meta">编辑保留原题的证据和仍有效的答案字母。修改选项后请核对作答。{previous.submittedAt && '保存修改将开启新一轮练习。'}</p>}
  </section>
}

export function QuestionDialog({ task, close, save }: {
  task: Task | null; close(): void; save(draft: QuestionsDraft): void
}) {
  const [draft, set] = useState(() => initialQuestions(task))
  const [error, setError] = useState('')
  return <Dialog title={task ? '编辑练习题' : '添加练习题'} close={close} size="wide">
    <form className="stack" onSubmit={e => {
      e.preventDefault()
      try { save(draft) } catch (e) { setError(errorText(e)) }
    }}>
      <QuestionEditor {...{ draft, set }} previous={task}/>
      {error && <p role="alert">{error}</p>}
      <footer className="row modal-foot"><FilePen size={15}/><span className="meta">按原题号追踪，无需填写答案</span>
        <span className="grow"/><button type="button" className="secondary" onClick={close}>取消</button>
        <button type="submit" className="primary"><Check size={15}/>保存题目</button></footer>
    </form>
  </Dialog>
}
