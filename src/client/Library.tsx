import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowRight, BookMarked, Check, Download, FileUp, FolderInput, History, LibraryBig, ListChecks, Plus, Search } from 'lucide-react'
import { createFile, maxBytes, maxChars, newEdition, parseFile, type ReadingFile, type ReadingMode } from '../core/model.ts'
import { ReadingChoice } from './Settings.tsx'
import { backupShelf, libraryBytes, parseBackup, restoreShelf, type Backup } from '../core/backup.ts'
import type { Book, Catalog, Summary } from '../core/library.ts'
import { countWords } from '../core/text.ts'
import type { ReaderPort } from '../core/port.ts'
import { Dialog, download, downloadJSON, elapsed, IconButton, localStamp } from './ui.tsx'
import { confirmedQuestions, initialQuestions, QuestionEditor } from './Questions.tsx'
import { errorText, linkPreference, rememberLink, type ReadingSession } from './session.ts'
import { groupName, inGroup, makeSource, sourceOptions } from '../core/source.ts'
import { GroupFilters, Organize, SourceFields } from './Groups.tsx'
import { HistoryPage, ShelfPage } from './ShelfPage.tsx'
import { Vocabulary } from './Vocabulary.tsx'
import { practiceFile, sampleFile } from './sample.ts'

type Common = { close(): void; port: ReaderPort; choose(book: Book, markId?: string): void }
/** Only an article with a verified session binding has anything to link. */
const linkable = (m: Summary) => m.sessionArchived !== undefined
export function BookList({ port, active, choose, close, add, exportCurrent }: Common & {
  active?: ReadingSession
  add(): void
  exportCurrent?(): void
}) {
  const [catalog, setCatalog] = useState<Catalog>()
  const activeId = active?.id
  const [group, setGroup] = useState('')
  const [tag, setTag] = useState('')
  const [review, setReview] = useState<'words' | 'history'>()
  const [organizing, setOrganizing] = useState<Summary[]>()
  const [batch, setBatch] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [archived, setArchived] = useState(false)
  // Archive and restore remember their own link choice on this device; both start off.
  const [links, setLinks] = useState(() => ({ archive: linkPreference('archive'), restore: linkPreference('restore') }))
  const linked = archived ? links.restore : links.archive
  function setLinked(value: boolean) {
    const direction = archived ? 'restore' : 'archive'
    setLinks(current => ({ ...current, [direction]: value }))
    rememberLink(direction, value)
  }
  const [confirming, setConfirming] = useState<Summary>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = React.useCallback(() => port.list().then(setCatalog).catch(e => setError(errorText(e))), [port])
  useEffect(() => { void refresh() }, [refresh])
  const items = catalog?.items.filter(m => m.archived === archived && m.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    && inGroup(m.source, group) && (!tag || m.source?.tags.includes(tag)))

  async function run(task: () => Promise<void>) {
    if (busy) return
    setError(''); setBusy(true)
    try { await task() } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  function switchArchive(item: Summary) {
    void run(async () => {
      try { await port.archive(item.id, item.revision, !archived, linkable(item) && linked) }
      finally { await refresh() }
    })
  }
  // A remembered choice only pre-fills the confirmation; a linked article always asks first.
  function requestArchive(item: Summary) {
    if (linkable(item)) setConfirming(item)
    else switchArchive(item)
  }
  const back = () => { setReview(undefined); void refresh() }
  if (catalog && review === 'words') return <Vocabulary {...{ port, active, choose, catalog, close, back }} initialGroup={group}/>
  if (catalog && review === 'history') return <HistoryPage {...{ catalog, port, close, back }} active={activeId}/>
  if (catalog && organizing) return <Organize books={organizing} all={catalog.items}
    close={() => { setOrganizing(undefined); void refresh() }} save={async changes => {
      let count = 0
      for (const { book, source } of changes) {
        try {
          if (active && book.id === active.id) {
            if (active.revision !== book.revision) throw Error('文章有更新，请重新打开书库。')
            active.update({ ...active.doc, source })
            await active.flush()
          } else if (port.organize) await port.organize(book.id, book.revision, source)
          else throw Error('请更新插件后再试。')
          count++
        } catch (e) {
          throw Error('已整理 ' + count + ' / ' + changes.length + ' 篇。「' + book.title + '」未确认。' + errorText(e) + ' 请返回书库核对。')
        }
      }
      setBatch(false); setSelected([]); setGroup(''); setTag('')
      await refresh(); setOrganizing(undefined)
    }}/>
  const strict = catalog?.items.find(item => item.id === activeId)?.strict
  return <ShelfPage title="我的书库" close={close} busy={busy}>
    <div className="row shelf-search">
      <label className="search"><Search size={16}/><input type="search" value={search} data-focus=""
        placeholder="搜索文章标题" aria-label="搜索文章标题" onChange={e => setSearch(e.target.value)}/></label>
      <button className="secondary" disabled={!catalog || busy || strict} onClick={() => setReview('words')} title={strict ? '交卷后开放' : undefined}>
        <BookMarked size={16}/>词汇本</button>
      <button className="secondary" disabled={!catalog || busy || strict} onClick={() => setReview('history')}
        title={strict ? '交卷后开放' : undefined}>问答与复盘</button>
      <button className="primary" disabled={busy} onClick={add}><Plus size={16}/>导入文章</button>
    </div>
    <div className="row group-filters">
      <GroupFilters {...sourceOptions(catalog?.items ?? [])} {...{ group, tag }} changeGroup={setGroup} changeTag={setTag}/>
      <button className="link" disabled={busy} onClick={() => { setBatch(!batch); setSelected([]) }}>
        {batch ? '取消批量' : '批量整理'}</button>
    </div>
    {batch && <div className="row batch-options">
      <button className="link" onClick={() => setSelected(items?.map(i => i.id) ?? [])}>全选当前列表</button>
      <button className="link" onClick={() => setSelected([])}>清空选择</button><span className="grow"/>
      <button className="primary" disabled={!selected.length} onClick={() => setOrganizing(catalog!.items.filter(b => selected.includes(b.id)))}>
        移动或加标签 · {selected.length}</button>
    </div>}
    <div className="row tabs">
      <button className={!archived ? 'chosen' : ''} onClick={() => setArchived(false)}>阅读中</button>
      <button className={archived ? 'chosen' : ''} onClick={() => setArchived(true)}>已归档</button>
      <span className="grow"/>
      <span className="meta">{port.ask ? 'DSH 本地书库' : '此浏览器的本地书库'}</span>
    </div>
    {port.syncArchive && !!items?.some(linkable) && <label className="row checkline">
      <input type="checkbox" checked={linked} onChange={e => setLinked(e.target.checked)}/>
      {archived ? '恢复文章时一并恢复对应的 DSH 会话' : '归档文章时一并归档对应的 DSH 会话'}
      <span className="meta">仅对有伴读会话的文章生效，执行前可改</span>
    </label>}
    {confirming && <Dialog size="small" title={archived ? '恢复文章' : '归档文章'} close={() => setConfirming(undefined)}>
      <div className="stack">
        <p><b className="cut">{confirming.title}</b></p>
        <p className="subtle">{archived ? '文章将回到「阅读中」，标注和问答都会保留。' : '文章移入「已归档」，标注和问答都会保留，随时可以恢复。'}</p>
        <label className="row checkline"><input type="checkbox" data-focus="" checked={linked} onChange={e => setLinked(e.target.checked)}/>
          {archived ? '同时恢复对应的 DSH 会话' : '同时归档对应的 DSH 会话'}</label>
        <p className="subtle">这篇文章有伴读会话。勾选按归档、恢复分别在本设备记住，下次执行前仍可更改。</p>
        <footer className="row modal-foot"><span className="grow"/>
          <button type="button" className="secondary" onClick={() => setConfirming(undefined)}>取消</button>
          <button type="button" className="primary" disabled={busy} onClick={() => { const item = confirming; setConfirming(undefined); switchArchive(item) }}>
            {archived ? '确认恢复' : '确认归档'}</button>
        </footer>
      </div>
    </Dialog>}
    {error && <p role="alert">{error}</p>}
    {!!catalog?.damaged.length && <p role="alert">{catalog.damaged.length} 篇文件无法读取。原文件已保留，请从 JSON 备份恢复。</p>}
    <div className="books">
      {!items ? <p className="empty">正在打开书库…</p> : !items.length && <p className="empty">
        {search || tag || group ? '没有匹配的文章。' : archived ? '还没有归档的文章。' : '从一篇想读的英文开始。'}
      </p>}
      {items?.map(item => <div key={item.id} className="row book-row" aria-current={item.id === activeId || undefined}>
        {batch && <input type="checkbox" aria-label={'选取「' + item.title + '」'} checked={selected.includes(item.id)}
          onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}/>}
        <button className="book-main" disabled={busy || archived || batch} title={item.title}
          onClick={() => void run(async () => { if (item.id === activeId) close(); else choose(await port.open(item.id)) })}>
          <div className="row">{activeId === item.id && <Check size={16}/>}<b className="cut">{item.title}</b></div>
          <div className="cut source-path">
            {groupName(item.source?.path ?? []) || '未分类'} {item.source?.tags.map(t => ' #' + t).join('')}
          </div>
          <div className="meta">{item.status}{item.status === '阅读中' && ' · 估算 ' + Math.round(item.estimate * 100) + '%'}
            {item.rounds > Number(item.finished) && ' · 已完成 ' + item.rounds + ' 次'}
            {item.seconds > 0 && ' · ' + elapsed(item.seconds)} · {item.words.toLocaleString()} 词 · {item.count} 条标注
            {!!item.questions && ' · 已答 ' + item.answered + '/' + item.questions}
            {item.sessionArchived !== undefined && (item.sessionArchived ? ' · 会话已归档' : ' · 会话未归档')}
            {item.recovered && ' · 从备份恢复'} · 创建 {localStamp(item.createdAt)}</div>
          {item.bindingUnverified && <div className="meta">伴读暂停 · 请核对备份后重连</div>}
        </button>
        {item.sessionArchived !== undefined && item.sessionArchived !== archived && port.syncArchive &&
          <button className="link" disabled={busy} onClick={() => void run(async () => {
            try { await port.syncArchive!(item.id, item.revision) } finally { await refresh() }
          })}>{archived ? '归档会话' : '恢复会话'}</button>}
        {!batch && <button className="tool organize" aria-label="整理分组与标签" title="整理分组与标签"
          disabled={busy} onClick={() => setOrganizing([item])}><FolderInput size={16}/><span>整理</span></button>}
        {item.upgraded && port.previous && <IconButton label="下载升级前的 JSON" icon={History} disabled={busy}
          onClick={() => void run(async () => downloadJSON(item.title.slice(0, 85) + '.original.margin.json', await port.previous!(item.id)))}/>}
        <IconButton label="导出这篇文章的 JSON" disabled={busy} icon={Download} onClick={() => void run(async () => {
          if (item.id === activeId && exportCurrent) exportCurrent()
          else download((await port.open(item.id)).file)
        })}/>
        {item.id !== activeId && <IconButton disabled={busy} label={archived ? '恢复到书库' : '归档文章'}
          icon={archived ? ArchiveRestore : Archive} onClick={() => requestArchive(item)}/>}
      </div>)}
    </div>
    <footer className="row modal-foot shelf-foot">
      <button className="link" disabled={busy} onClick={() => void run(async () => choose(await port.create(sampleFile())))}>
        <LibraryBig size={15}/>添加示例副本
      </button>
      <button className="link" disabled={busy} onClick={() => void run(async () => choose(await port.create(practiceFile())))}>
        <ListChecks size={15}/>添加逐题练习
      </button>
      <span className="grow"/><button className="secondary" disabled={busy} onClick={close}>完成</button>
      <button className="primary" disabled={busy || !catalog?.items.length} onClick={() => void run(async () => {
        const backup = await backupShelf(port)
        downloadJSON('Margin-' + backup.createdAt.slice(0, 10) + '.library.json', JSON.stringify(backup))
      })}><Download size={14}/>备份整库</button>
    </footer>
  </ShelfPage>
}

export async function readInput(file: File) {
  if (file.size > libraryBytes) throw Error('文件超过 64 MB，请先拆分。')
  if (!/\.(txt|json)$/i.test(file.name)) throw Error('请选择 UTF-8 文本文件（.txt）或 Margin 备份（.json）。')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { throw Error('文字编码不兼容。请用记事本另存为 UTF-8 再导入。') }
  if (text.includes('\0')) throw Error('文件含有二进制或非 UTF-8 内容。')
  if (/\.json$/i.test(file.name)) {
    let raw
    try { raw = JSON.parse(text.replace(/^\uFEFF/, '')) }
    catch { throw Error('JSON 格式不完整，原有书库未改变。') }
    if (raw?.format === 'margin-library') return { shelf: parseBackup(raw) }
    if (file.size > maxBytes * 2) throw Error('单篇备份超过 18 MiB，请先拆分。')
    return { backup: parseFile(raw) }
  }
  if (text.length > maxChars) throw Error('正文超过 50 万字符，请先拆分。')
  return { text, title: file.name.slice(0, -4).slice(0, 180) }
}
export function ImportDialog({ close, port, choose, previous, openShelf }: Common & { previous?: ReadingFile; openShelf(): void }) {
  const [title, setTitle] = useState(previous?.article.title ?? '')
  const [text, setText] = useState(previous?.article.text ?? '')
  const [goal, setGoal] = useState('')
  const [mode, setMode] = useState<ReadingMode>('extensive')
  const [path, setPath] = useState('')
  const [tags, setTags] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const [backup, setBackup] = useState<ReadingFile>()
  const [shelf, setShelf] = useState<Backup>()
  const [withQuestions, setWithQuestions] = useState(false)
  const [draft, setDraft] = useState(() => initialQuestions())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const words = React.useMemo(() => countWords(text), [text])
  async function load(file?: File) {
    if (!file || busy) return
    setBusy(true); setError('')
    setBackup(undefined); setShelf(undefined)
    try {
      const result = await readInput(file)
      if (result.backup || result.shelf) {
        if (previous) throw Error('修订时请选择 TXT 文件。')
        setBackup(result.backup)
        setShelf(result.shelf)
      } else {
        setBackup(undefined)
        setTitle(result.title!)
        setText(result.text!)
      }
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      if (shelf) {
        await restoreShelf(port, shelf)
        openShelf()
        return
      }
      const doc = backup ?? (previous ? newEdition(previous, title, text) : createFile(title, text, mode, goal))
      if (withQuestions && !backup && !previous) doc.task = confirmedQuestions(draft, doc.reading)
      if (!backup && !previous && (path.trim() || tags.trim())) doc.source = makeSource(path, tags)
      choose(await port.create(doc))
    } catch (error) { setError(errorText(error)); setBusy(false) }
  }
  return <Dialog close={() => { if (!busy) close() }} size="wide" title={previous ? '修订原文' : '导入文章'}>
    <form className={'stack import-form' + (drag ? ' dragging' : '')} onSubmit={submit}
      onDragOver={e => { e.preventDefault(); setDrag(true) }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); void load(e.dataTransfer.files[0]) }}>
      {previous && <p className="subtle">修订会新建一篇文章，原版保留。无法准确定位的标注会列为待核对。</p>}
      <input hidden type="file" ref={input} aria-label="导入文件" accept={previous ? '.txt' : '.txt,.json'}
        onChange={e => void load(e.target.files?.[0])}/>
      <button type="button" className="drop" disabled={busy} onClick={() => input.current?.click()}>
        <FileUp size={19}/><b>选择文件</b><span>或拖入 {previous ? 'TXT' : 'TXT / Margin JSON 备份'}</span>
      </button>
      {shelf ? <section className="import-preview">
        <p className="eyebrow">恢复整库备份</p>
        <h3>{shelf.entries.length} 篇文章，其中 {shelf.entries.filter(e => e.archived).length} 篇已归档</h3>
        <p className="subtle">保留现有书库。同 ID 的文章会另建副本，导入的文章不连接旧会话。导入完成后请在书库选读。</p>
        <button className="link" type="button" disabled={busy} onClick={() => setShelf(undefined)}>返回粘贴正文</button>
      </section> : backup ? <section className="import-preview">
        <p className="eyebrow">恢复备份</p>
        <h3>{backup.article.title}</h3>
        <p>{backup.annotations.length} 条标注 · {backup.feedback.length} 条伴读批注 · {backup.task?.questions.length ?? 0} 道题 · {backup.reviews.length} 份总结</p>
        <p className="subtle">作为独立文章导入，保留原有书库。{port.ask && '普通问答只存本篇，AI 总结等任务才会新建会话。'}</p>
        <button className="link" type="button" disabled={busy} onClick={() => setBackup(undefined)}>返回粘贴正文</button>
      </section> : <>
        <label>标题 <span className="meta">选填</span>
          <input placeholder="留空时使用正文开头" aria-label="文章标题" value={title} maxLength={180} onChange={e => setTitle(e.target.value)}/>
        </label>
        <label>正文 <span className="meta">{words.toLocaleString()} 词</span>
          <textarea data-focus="" aria-label="英文正文" className="paste" placeholder="在这里粘贴英文文章…" value={text}
            spellCheck={false} onChange={e => setText(e.target.value)}/>
        </label>
        {!previous && <ReadingChoice mode={mode} change={setMode}/>}
        {!previous && <label>阅读目标 <span className="meta">选填</span><input placeholder="例如，弄清作者支持哪一种观点" maxLength={600}
          value={goal} aria-label="阅读目标" onChange={e => setGoal(e.target.value)}/></label>}
        {!previous && <details className="import-source" onToggle={e => {
          if (e.currentTarget.open) void port.list().then(c => setGroups(sourceOptions(c.items).groups)).catch(() => {})
        }}>
          <summary>分组与标签</summary>
          <div className="stack"><SourceFields {...{ path, tags, groups, setPath, setTags }}/></div>
        </details>}
        {!previous && <button type="button" className="link" aria-expanded={withQuestions} onClick={() => setWithQuestions(!withQuestions)}>
          <ListChecks size={16}/>{withQuestions ? '仅导入正文' : '附上练习题'}</button>}
        {withQuestions && <QuestionEditor draft={draft} set={setDraft}/>}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer className="row modal-foot">
        <span className="meta">{port.ask ? '导入不会调用模型' : '保存在此浏览器中'}</span>
        <span className="grow"/>
        <button type="button" className="secondary" disabled={busy} onClick={close}>取消</button>
        <button className="primary" type="submit" disabled={busy || (!backup && !shelf && !text.trim())}>
          {busy ? '处理中…' : previous ? '创建修订版' : shelf ? '恢复到书库' : backup ? '恢复并阅读' : '导入并打开'}<ArrowRight size={15}/>
        </button>
      </footer>
    </form>
  </Dialog>
}
