import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import type { Book } from '../core/library.ts'
import type { ReaderPort } from '../core/port.ts'
import { Reader } from './Reader.tsx'
import { BookList, ImportDialog } from './Library.tsx'
import { sampleFile } from './sample.ts'
import { Brand, download, loadPreferences, type Preferences } from './ui.tsx'
import { clearDraft, drafts, errorText, preference, ReadingSession, remember } from './session.ts'
import styles from './styles.css'
import readingStyles from './reading.css'
import bookStyles from './books.css'
import roman from '@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2'

const sheet = '@font-face{font-family:MarginSerif;src:url(' + roman +
  ') format("woff2");font-weight:200 900;font-style:normal;font-display:swap}' + styles + readingStyles + bookStyles
type WindowName = 'library' | 'import' | 'revise'

export function App({ port }: { port: ReaderPort }) {
  const [session, setSession] = useState<ReadingSession>()
  const [prefs, setPrefs] = useState(loadPreferences)
  const [loading, setLoading] = useState(true)
  const [panel, setPanel] = useState<WindowName>()
  const [warning, setWarning] = useState('')
  const [destination, setDestination] = useState<{ markId: string }>()
  const [recover, setRecover] = useState(() => drafts(port))
  const lastKey = port.ask ? 'active.host' : 'active.local'
  const choose = useCallback((book: Book, markId?: string) => {
    setPanel(undefined)
    setDestination(markId ? { markId } : undefined)
    setSession(active => markId && active?.id === book.file.article.id ? active : new ReadingSession(port, book))
    remember(lastKey, book.file.article.id)
    setWarning(book.bindingUnverified ? '已从上次备份恢复，伴读已暂停。请先导出并核对，再从阅读设置重连。'
      : book.recovered ? '主文件读取失败，已打开上一次备份。原文件会保留，建议立即导出。' : '')
  }, [port, lastKey])
  const start = useCallback(async () => {
    setLoading(true); setWarning('')
    try {
      const { items, damaged } = await port.list()
      const id = preference(lastKey)
      // Profiles predating explicit key choices used the six-key layout.
      if (!preference('keys')) {
        const existing = id || items.length || damaged.length
        remember('keys', existing ? 'classic' : 'intuitive')
        if (!existing) remember('firstRead', 'show')
      }
      const next = items.find(it => !it.archived && it.id === id) ?? items.find(it => !it.archived)
      if (next) choose(await port.open(next.id))
      else if (!items.length && !damaged.length) choose(await port.create(sampleFile()))
      if (damaged.length) setWarning('书库中有无法读取的文件，已保留原件。请用备份恢复。')
    } catch (error) { setWarning(errorText(error)) }
    finally { setLoading(false) }
  }, [port, choose, lastKey])
  useEffect(() => { void start() }, [start])
  const open = async (name: WindowName) => {
    try { session?.capturePosition?.(); session?.captureTime?.(); await session?.flush(); setPanel(name) } catch { /* Reader shows recovery controls. */ }
  }
  function change(p: Preferences) { setPrefs(p); remember('type', JSON.stringify(p)) }
  const close = () => setPanel(undefined)
  const first = recover[0]
  const clear = () => { clearDraft(first.key); setRecover(recover.slice(1)) }

  return <div className={'mg-root theme-' + prefs.theme} lang="zh-CN" data-margin="">
    <style>{sheet}</style>
    {warning && <div className="notice row" role="alert">{warning}<span className="grow"/>
      {session && <button onClick={() => download(session.forExport())}>导出 JSON</button>}
      <button onClick={() => setWarning('')}>关闭</button>
    </div>}
    {first && <div className="notice row">
      <span className="cut">发现未确认保存的修改 · {first.file.article.title}</span><span className="grow"/>
      <button onClick={() => void port.create(first.file).then(book => { clear(); choose(book) }).catch(e => setWarning(errorText(e)))}>恢复为副本</button>
      <button onClick={() => download(first.file)}>导出</button><button onClick={clear}>忽略草稿</button>
    </div>}
    {session ? <Reader key={session.id} session={session} inLibrary={panel === 'library'} destination={destination} prefs={prefs} changePrefs={change}
      openLibrary={() => void open('library')} openImport={() => void open('import')} revise={() => void open('revise')}
      copy={async () => choose(await session.saveCopy())}/> :
      <div className="landing">
        <Brand size={44}/><h1>Margin</h1>
        <p>{loading ? '正在打开本地书库…' : '选一篇文章，慢慢读。'}</p>
        {!loading && <div className="row">
          <button className="secondary" onClick={() => setPanel('library')}>我的书库</button>
          <button className="primary" onClick={() => setPanel('import')}>导入文章</button>
          {warning && <button className="link" onClick={() => void start()}>重试</button>}
        </div>}
      </div>}
    {panel === 'library' && <BookList {...{ close, port, choose }} active={session}
      add={() => setPanel('import')} exportCurrent={session ? () => download(session.forExport()) : undefined}/>}
    {(panel === 'import' || panel === 'revise') && <ImportDialog {...{ close, port, choose }}
      openShelf={() => setPanel('library')}
      previous={panel === 'revise' ? session?.doc : undefined}/>}
  </div>
}
