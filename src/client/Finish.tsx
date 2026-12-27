import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, BookCheck, Check, ChevronLeft, Feather, History, Square } from 'lucide-react'
import { modeLabels, readingMode, reviewKinds, reviewLabels, type ReadingFile, type Review, type ReviewKind } from '../core/model.ts'
import { feedbackOrigin, matchesExampleNote, reviewActivity, reviewExcerpt } from '../core/reviewEvidence.ts'
import { paragraphAt, paragraphs } from '../core/text.ts'
import { examLocked } from '../core/questions.ts'
import { readingStatus } from '../core/reading.ts'
import { vocabularyKind } from '../core/marks.ts'
import { WordStudy } from './WordStudy.tsx'
import { Dialog, elapsed } from './ui.tsx'

interface Props {
  doc: ReadingFile
  seconds: number
  connected: boolean
  busy: boolean
  reviewing: boolean
  analyzing: boolean
  analyze(ids: string[]): void
  error: string
  close(): void
  complete(kind?: ReviewKind): Promise<void>
  cancel(): void
  resume(): void
  change(text: string): void
  /** The whole article fits on one screen, so a scroll percentage would be misleading. */
  single?: boolean
}
const description = {
  quick: '用几句话理清主旨和行文结构，找一处值得回看的原文。',
  personal: '对照标注、理解、问答与做题证据，找到可以略过的困难和下一次练习的重点。',
  check: '先用自己的话写下主旨和理由，再请伴读对照原文，指出准确和需要调整的部分。',
}
function date(value: string) { return new Date(value).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }

export function ReadingEvidence({ doc }: { doc: ReadingFile }) {
  const [open, setOpen] = useState(false)
  const activity = reviewActivity(doc.feedback)
  const questions = new Map<string, string>()
  if (open) for (const note of doc.feedback) {
    if (note.turnId && feedbackOrigin(note) === 'manual') questions.set(note.turnId, note.question)
  }
  return <details className="reading-evidence" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>本篇当前记录 · 可核对的手动提问 {activity.manualTurns} 轮</summary>
    {open && <>
      <p>自动建议 {activity.automaticBatches} 批 · 集中查词 {activity.vocabularyBatches} 批
        {!!activity.uncountedNotes && <> · 另有 {activity.uncountedNotes} 条批注无法计次</>}</p>
      <p className="subtle">只统计已保存且可识别轮次的记录。以下标注可能在复盘后改过。「已解决」只表示手动标记。</p>
      {[...questions].map(([id, question]) => <p key={id}>我的提问 · {question}</p>)}
      {doc.annotations.filter(m => m.interpretation || m.note || m.resolved).map(m => <section key={m.id}>
        <b lang="en">{m.anchor.quote.slice(0, 160)}</b>{m.anchor.orphaned && ' · 引文待核对'}
        {m.interpretation && <p>我的理解 · {m.interpretation}</p>}
        {m.note && <p>{matchesExampleNote(m) ? '示例备注' : '我的备注'} · {m.note}</p>}
        {m.resolved && <p>标注状态 · 已解决</p>}
      </section>)}
    </>}
  </details>
}

export function ReviewRecord({ review, text }: { review: Review; text: string }) {
  const excerpt = reviewExcerpt(text, review.message)
  const message = excerpt?.rest ?? review.message
  return <section className="review-record">
    {review.self && <div className="own-summary"><b>我当时写的总结</b><p>{review.self}</p></div>}
    {excerpt && <div className="source-quote">
      <b>原文摘录 · 第 {paragraphAt(paragraphs(text), excerpt.start) + 1} 段</b>
      <p lang="en">{excerpt.quote}</p>
    </div>}
    {review.coverage === 'partial' && <p className="subtle">本次只读取了部分材料，请结合原文核对。</p>}
    {!excerpt && review.message.startsWith('原文摘录') && <p className="subtle">未能唯一定位 AI 引文，请回原文核对。</p>}
    <div className="ai-attribution"><b>AI 分析与推测</b> · 仅供核对，不代表你已确认或掌握</div>
    <div className="review-text" tabIndex={0} aria-label="总结内容">
      {message.split(/\r?\n(?:[ \t]*\r?\n)+/u).map((block, index) => {
        const lines = block.split(/\r?\n/u)
        const heading = lines.length > 1 && /^(主旨与结构|AI 推测|待核对|值得回看|下篇练习)$/u.test(lines[0]) ? lines.shift() : undefined
        return <div key={index}>{heading && <h4>{heading}</h4>}<p>{lines.join('\n')}</p></div>
      })}
    </div>
  </section>
}

export function Finish({ doc, seconds, connected, busy, reviewing, analyzing, analyze, error, close, complete, cancel, resume, change, single }: Props) {
  const { reviews, task, completion, reading } = doc
  const mode = readingMode(reading.mode)
  const locked = examLocked(task)
  const enabled = connected && !locked && reading.assistance === 'passive'
  const [study, setStudy] = useState(analyzing)
  const hasWords = !locked && doc.annotations.some(m => !m.anchor.orphaned && vocabularyKind(m))
  const [kind, setKind] = useState<ReviewKind>('quick')
  const [open, setOpen] = useState(!!reviews.length && !!completion.finishedAt && !reviewing)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(reviews.at(-1)?.id)
  const latest = reviews.at(-1)?.id
  const seen = useRef(latest)
  useEffect(() => {
    if (latest && latest !== seen.current) { setOpen(true); setSaved(latest) }
    seen.current = latest
  }, [latest])
  const selected = reviews.find(r => r.id === saved)
  const history = open && selected && !locked
  const done = !!completion.finishedAt
  const finish = async (request?: ReviewKind) => {
    if (saving) return
    setSaving(true)
    try { await complete(request) } finally { setSaving(false) }
  }
  return <Dialog title={done ? '阅读总结' : '完成阅读'} close={close} size="wide">
    <div className="finish-body stack">
      <section className="finish-title">
        <p className="eyebrow"><BookCheck size={15}/>{modeLabels[mode]} · {done ? '已读完' : '本次阅读'}</p>
        <h3 lang="en">{doc.article.title}</h3>
        <p className="meta">第 {(completion.previous?.length ?? 0) + 1} 次 · {elapsed(seconds)} · {single ? '全文一屏' : '估算已浏览 ' + Math.round(readingStatus(doc).estimate * 100) + '%'} · {doc.annotations.length} 条标注
          {task && ' · 已答 ' + task.questions.filter(q => q.answer).length + '/' + task.questions.length}
          {!locked && ' · ' + doc.feedback.length + ' 条伴读批注'}</p>
      </section>
      {hasWords && study ? <WordStudy doc={doc} busy={busy} pending={analyzing} error={error}
        cancel={cancel} request={enabled ? analyze : undefined} back={() => setStudy(false)}/> : <>
      {hasWords && !reviewing && <button className="link study-start" aria-label="集中查词" onClick={() => setStudy(true)}>
        <BookOpen size={16}/>集中查词<span className="meta">先看本地结果</span></button>}
      {history ? <>
        <div className="row review-select">
          <span className="row"><Feather size={16}/>已保存的总结</span><span className="grow"/>
          <select aria-label="选择历史总结" value={selected.id} onChange={e => setSaved(e.target.value)}>
            {reviews.slice().reverse().map(r => <option key={r.id} value={r.id}>{reviewLabels[r.kind]} · {date(r.createdAt)}</option>)}
          </select>
        </div>
        {done && !reviewing && <button className="link" onClick={resume}>重新阅读</button>}
        <ReadingEvidence doc={doc}/>
        <ReviewRecord key={selected.id} review={selected} text={doc.article.text}/>
        <footer className="row modal-foot">
          <button className="link" onClick={() => setOpen(false)}><ChevronLeft size={14}/>{enabled ? '写总结或重新复盘' : '查看个人总结'}</button>
          <span className="grow"/>
          <button className="primary" onClick={close}>返回文章</button>
        </footer>
      </> : <>
        {enabled && <>
          <div className="choice">
            {reviewKinds.map(k => <button key={k} aria-pressed={k === kind} disabled={reviewing}
              onClick={() => setKind(k)}>{reviewLabels[k]}</button>)}
          </div>
          <p className="subtle">{description[kind]}</p>
        </>}
        <label>我的总结 <span className="meta">自动保存在本篇{kind !== 'check' && ' · 选填'}</span>
          <textarea value={completion.self} aria-label="我的总结" maxLength={4000} rows={kind === 'check' ? 5 : 3}
            placeholder={mode === 'extensive' ? '这篇文章主要讲了什么？有没有遗漏关键转折？' : '哪句原文支持我的理解？我怎样判断句子关系和语境义？'}
            onChange={e => change(e.target.value)}/>
        </label>
        {enabled ? <p className="subtle">点击「请 AI 总结」会使用 DSH 模型，读取本篇材料并产生用量。直接完成会停止计时，保留文章和会话。</p> :
          <p className="subtle">{locked ? '严格考试交卷前暂停 AI 总结。完成阅读不会自动交卷。' :
            connected ? '当前为静默模式，个人总结会保存在本地。' : '离线版支持本地总结。用 JSON 在 DSH 插件中继续，可按需请 AI 复盘。'}</p>}
        {reviewing && <div className="row review-wait" role="status">
          <Feather size={16}/>正在复盘，可以先回到文章。<span className="grow"/>
          <button className="link" onClick={cancel}><Square size={12}/>停止总结</button></div>}
        {error && <p role="alert">{error}</p>}
        <footer className="row modal-foot">
          {!locked && !!reviews.length && <button className="link" onClick={() => setOpen(true)}><History size={14}/>历史总结</button>}
          {done && !reviewing && <button className="link" onClick={resume}>重新阅读</button>}
          <span className="grow"/>
          <button className={enabled ? 'secondary' : 'primary'} disabled={saving} onClick={() => void finish()}>
            <Check size={15}/>{done ? '返回文章' : '直接完成'}</button>
          {enabled && !reviewing && <button className="primary" disabled={saving || busy || (kind === 'check' && !completion.self.trim())}
            onClick={() => void finish(kind)}><Feather size={15}/>请 AI 总结</button>}
        </footer>
      </>}
      </>}
    </div>
  </Dialog>
}
