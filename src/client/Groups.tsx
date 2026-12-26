import * as React from 'react'
import { useId, useState } from 'react'
import { FolderInput } from 'lucide-react'
import type { Summary } from '../core/library.ts'
import type { Source } from '../core/model.ts'
import { emptySource, groupName, makeSource, sourceOptions } from '../core/source.ts'
import { Dialog } from './ui.tsx'
import { errorText } from './session.ts'

export function SourceFields({ path, tags, setPath, setTags, groups = [] }: {
  path: string; tags: string; setPath(path: string): void; setTags(tags: string): void; groups?: string[]
}) {
  const list = useId()
  return <>
    <label>来源分组<input aria-label="来源分组" list={list} value={path} onChange={e => setPath(e.target.value)}
      placeholder="大学英语教材 / Unit 1 / Text A"/></label>
    <datalist id={list}>{groups.map(g => <option key={g} value={g}/>)}</datalist>
    <label>跨组标签<input aria-label="跨组标签" value={tags} onChange={e => setTags(e.target.value)}
      placeholder="如 教材，环境，考前复习"/></label>
    <p className="subtle">输入新名称即可建组，用 / 分层。标签用逗号分隔，筛选上级分组会包含下级文章。</p>
  </>
}

export function GroupFilters({ groups, tags, group, tag, changeGroup, changeTag }: {
  groups: string[]; tags: string[]; group: string; tag: string
  changeGroup(value: string): void; changeTag(value: string): void
}) {
  return <>
    <select aria-label="按来源分组筛选" value={group} onChange={e => changeGroup(e.target.value)}>
      <option value="">全部分组</option><option value="/">未分类</option>
      {groups.map(g => <option key={g} value={g}>{g}</option>)}
    </select>
    <select aria-label="按标签筛选" value={tag} onChange={e => changeTag(e.target.value)}>
      <option value="">全部标签</option>
      {tags.map(t => <option key={t}>{t}</option>)}
    </select>
  </>
}

export function Organize({ books, all, close, save }: {
  books: Summary[]; all: Summary[]; close(): void
  save(changes: { book: Summary; source: Source }[]): Promise<void>
}) {
  const single = books.length === 1
  const [path, setPath] = useState(single ? groupName(books[0].source?.path ?? []) : '')
  const [labels, setLabels] = useState(single ? (books[0].source?.tags ?? []).join('，') : '')
  const [move, setMove] = useState(single)
  const [replace, setReplace] = useState(single)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function commit() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const input = makeSource(path, labels)
      const changes = books.map(book => {
        const old = book.source ?? emptySource
        const tags = replace ? input.tags : [...new Set([...old.tags, ...input.tags])]
        if (tags.length > 24) throw Error('「' + book.title + '」超过 24 个标签，请分批整理。')
        return { book, source: { path: move ? input.path : old.path, tags } }
      })
      await save(changes)
    } catch (e) { setError(errorText(e)); setBusy(false) }
  }

  return <Dialog title="整理分组与标签" close={() => { if (!busy) close() }}>
    <form className="stack" onSubmit={e => { e.preventDefault(); void commit() }}>
      <p className="cut">{single ? books[0].title : '已选 ' + books.length + ' 篇文章'}</p>
      <SourceFields path={path} setPath={p => { setPath(p); setMove(true) }} tags={labels}
        setTags={setLabels} groups={sourceOptions(all).groups}/>
      {!single && <>
        <label className="row checkline"><input type="checkbox" checked={move} onChange={e => setMove(e.target.checked)}/>
          {path.trim() ? '移动到以上分组' : '移动到未分类'}</label>
        <label className="row checkline"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)}/>
          替换原标签（不选则追加）</label>
      </>}
      {single && <p className="meta">清空分组即移回未分类。整理不会更换文章或伴读会话。</p>}
      {error && <div role="alert">{error}</div>}
      <footer className="row modal-foot">
        <span className="grow"/><button className="secondary" type="button" disabled={busy} onClick={close}>取消</button>
        <button className="primary" type="submit" disabled={busy || (!move && !replace && !labels.trim())}>
          <FolderInput size={15}/>{busy ? '整理中…' : '保存分组'}</button>
      </footer>
    </form>
  </Dialog>
}
