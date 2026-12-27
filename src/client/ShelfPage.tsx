import * as React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, BookOpen } from 'lucide-react'
import type { ReaderPort } from '../core/port.ts'
import type { Catalog } from '../core/library.ts'
import { reviewLabels, type ReadingFile } from '../core/model.ts'
import { examLocked } from '../core/questions.ts'
import { errorText } from './session.ts'
import { Brand } from './ui.tsx'
import { ReadingEvidence, ReviewRecord } from './Finish.tsx'
import { feedbackOrigin } from '../core/reviewEvidence.ts'

type PageProps = {
  title: string
  close(): void
  back?(): void
  busy?: boolean
  children: React.ReactNode
}

// The page occupies Margin's own bounds. It neither makes DSH inert nor
// unmounts the reading area, which keeps both scroll positions and selection.
export function ShelfPage({ title, close, back, busy, children }: PageProps) {
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const node = page.current!
    const target = node.querySelector<HTMLElement>('[data-focus]') ?? node
    target.focus({ preventScroll: true })
  }, [])
  return <main ref={page} className="shelf-page" tabIndex={-1} aria-label={title} onKeyDown={e => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.stopPropagation()
    if (!busy) (back ?? close)()
  }}>
    <header className="bar row">
      <button className="wordmark" onClick={close} disabled={busy}><Brand/>Margin</button>
      <span className="separator"/>
      {back && <button className="link" onClick={back} disabled={busy}><ArrowLeft size={15}/>书库</button>}
      <span className="grow"/>
      <button className="link" disabled={busy} onClick={close}><BookOpen size={16}/>{back ? '返回阅读' : '继续阅读'}</button>
    </header>
    <div className="shelf-body"><div className="shelf-inner">
      <h1>{title}</h1>
      {children}
    </div></div>
  </main>
}

export function HistoryPage({ catalog, port, back, close, active }: {
  catalog: Catalog; port: ReaderPort; back(): void; close(): void; active?: string
}) {
  const available = catalog.items.filter(it => !it.strict)
  const [id, choose] = useState(available.find(it => it.id === active)?.id ?? available[0]?.id)
  const [file, show] = useState<ReadingFile>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    setError('')
    if (!id) return
    void port.open(id).then(book => {
      if (book.file.article.id !== id || examLocked(book.file.task)) throw Error('这篇文章暂时无法查看，请回到书库核对。')
      if (current) show(book.file)
    }).catch(e => { if (current) setError(errorText(e)) })
    return () => { current = false }
  }, [port, id])
  const doc = file?.article.id === id ? file : undefined
  return <ShelfPage title="问答与复盘" back={back} close={close}>
    <div className="history-page">
      {!!available.length && <label>来源文章<select value={id} onChange={e => { show(undefined); choose(e.target.value) }}>
        {available.map(b => <option key={b.id} value={b.id}>{b.title}{b.archived ? ' · 已归档' : ''}</option>)}
      </select></label>}
      {error && <p role="alert">{error}</p>}
      {!available.length ? <p className="empty">还没有可查看的文章。严格考试交卷后开放。</p> : doc ? <>
        {!!doc.completion.self && <section className="own-summary"><b>我的总结</b><p>{doc.completion.self}</p></section>}
        {!!(doc.reviews.length || doc.feedback.length) && <ReadingEvidence doc={doc}/>}
        {!doc.completion.self && !doc.reviews.length && !doc.feedback.length && <p className="empty">这篇还没有留下问答或总结。</p>}
        {doc.reviews.slice().reverse().map(r => <details key={r.id}>
          <summary>{reviewLabels[r.kind]} · {r.createdAt.slice(0,10)}</summary>
          <ReviewRecord review={r} text={doc.article.text}/>
        </details>)}
        {doc.feedback.slice().reverse().map(f => <details key={f.id}>
          <summary>{feedbackOrigin(f) === 'manual' && '我的提问 · '}{f.question || '伴读批注'} · {f.createdAt.slice(0,10)}</summary>
          <blockquote lang="en">{f.anchor.quote}</blockquote>
          {f.anchor.orphaned && <p className="subtle">引文待核对</p>}
          <p>AI 回复 · {f.message}</p>
        </details>)}
      </> : !error && <p className="empty">正在读取本地记录…</p>}
    </div>
  </ShelfPage>
}
