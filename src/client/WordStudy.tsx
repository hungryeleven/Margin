import * as React from 'react'
import { useMemo, useState } from 'react'
import { ArrowLeft, Feather, Square } from 'lucide-react'
import { batchSize } from '../core/suggestions.ts'
import { type ReadingFile } from '../core/model.ts'
import { studyBatch, studyGroups } from '../core/wordReview.ts'
import { OfflineGloss } from './Definition.tsx'
import { localDictionary } from './localDictionary.ts'
import { ExamTags, enabledLists } from './ExamLists.tsx'

type Scope = 'all' | 'priority' | 'custom'
type Props = {
  doc: ReadingFile
  busy: boolean
  pending: boolean
  error: string
  request?: (ids: string[]) => void
  cancel(): void
  back(): void
}

export function WordStudy({ doc, busy, pending, error, request, cancel, back }: Props) {
  const [scope, select] = useState<Scope>('all')
  const [picked, setPicked] = useState(new Set<string>())
  const [limit, show] = useState(40)
  const [preview, confirm] = useState<string[]>()
  const [previewError, warn] = useState('')
  function showPreview() {
    try {
      studyBatch(doc, ids)
      warn(''); confirm(ids)
    } catch (e) {
      warn(e instanceof Error ? e.message : '请重新核对所选词条。')
    }
  }
  const dictionary = localDictionary()
  const lists = enabledLists()
  const groups = useMemo(() => studyGroups(doc, dictionary), [doc.annotations, doc.feedback, doc.task, dictionary])
  const visible = groups.filter(g => scope !== 'priority' || g.priority)
  const selected = visible.filter(g => scope !== 'custom' || picked.has(g.key))
  const fresh = selected.filter(g => !g.prior)
  const ids = fresh.map(g => g.marks[0].id)
  const approved = preview && preview.length === ids.length && ids.every((id,i) => preview[i] === id)
  const prior = [...new Map(selected.flatMap(g => g.prior ? [[g.prior.id, g.prior] as const] : [])).values()]
  const blocked = !ids.length || ids.length > batchSize || fresh.some(g => g.marks[0].anchor.quote.length > 240)

  return <section className="study stack" aria-label="集中查词">
    <div className="row">
      <button className="link" onClick={back}><ArrowLeft size={15}/>返回总结</button>
      <span className="grow"/><span className="meta">本地结果 · {selected.length} 个词条</span>
    </div>
    <div className="choice">
      {([['all','全部'], ['priority','重点'], ['custom','自选']] as const).map(([key,label]) =>
        <button key={key} aria-pressed={scope === key} onClick={() => { select(key); confirm(undefined); warn(''); show(40) }}>{label}</button>)}
    </div>
    <div className="study-list">
      {!visible.length && <p className="empty">还没有同时标为重点的生词或搭配。</p>}
      {visible.slice(0,limit).map(group => {
        const mark = group.marks[0]
        const def = dictionary.get(group.lemma)
        const saved = [...new Set(group.marks.map(m => m.vocabulary?.gloss).filter(Boolean))]
        return <div className="study-row" key={group.key}>
          <div className="row">
            {scope === 'custom' && <input type="checkbox" aria-label={'选择词条 ' + group.lemma}
              checked={picked.has(group.key)} onChange={e => {
                const next = new Set(picked)
                if (e.target.checked) next.add(group.key)
                else next.delete(group.key)
                setPicked(next); warn(''); confirm(undefined)
              }}/>}
            <b lang="en">{mark.anchor.quote}</b><ExamTags term={group.lemma} lists={lists}/>
            <span className="grow"/>
            {group.prior && <span className="meta">已有反馈</span>}
            <span className="meta">{group.marks.length} 处</span>
          </div>
          {saved.length || def ? <p>{saved.length ? saved.join(' / ') : def?.gloss}</p>
            : <OfflineGloss lemma={group.lemma} form={mark.anchor.quote}/>}
        </div>
      })}
      {visible.length > limit && <button className="link" onClick={() => show(limit + 40)}>再看 40 条</button>}
    </div>
    {!!prior.length && <details className="study-prior" open>
      <summary>复用已有反馈 · {prior.length} 条</summary>
      {prior.map(note => <section key={note.id}><b lang="en">{note.anchor.quote}</b><p>{note.message}</p></section>)}
    </details>}
    {pending ? <div className="row review-wait" role="status">
      正在分析，可先回到正文。<span className="grow"/><button className="link" onClick={cancel}><Square size={13}/>停止分析</button>
    </div> : request && !!fresh.length && (approved ? <div className="study-preview">
      <b>确认本次分析 · {ids.length} 个词条</b>
      <p lang="en">{fresh.map(g => g.marks[0].anchor.quote).join('  /  ')}</p>
      <p>每个词条只送一处，优先重点。使用本篇会话和 DSH 额度，伴读可读取本篇上下文。只发一轮，可能含多次推理。确认时关闭本篇自动建议。</p>
      <button className="primary" disabled={busy} onClick={() => { confirm(undefined); request(ids) }}>
        <Feather size={15}/>确认发送一轮</button>
    </div> : <p className="subtle">{blocked ? '请自选 1 至 ' + batchSize + ' 个未答词条，每个不超过 240 字符。' :
      '本地结果无需联网。同一词条只分析一次，已有反馈不会重发。'}</p>)}
    {(previewError || error) && <p role="alert">{previewError || error}</p>}
    <footer className="row modal-foot">
      <button className="secondary" onClick={back}>以后再说</button><span className="grow"/>
      {request && !blocked && !approved && !pending && <button className="primary" disabled={busy} onClick={showPreview}>
        <Feather size={15}/>预览 AI 分析 · {ids.length}</button>}
    </footer>
  </section>
}
