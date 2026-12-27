import * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, ChevronRight, Download, FileUp, Pencil, Search } from 'lucide-react'
import { editable, editMark, now, type Mark } from '../core/model.ts'
import type { Catalog, Book } from '../core/library.ts'
import type { ReaderPort } from '../core/port.ts'
import { baseDictionary } from '../core/dictionary.ts'
import { examLocked } from '../core/questions.ts'
import { groupName, sourceOptions } from '../core/source.ts'
import { OfflineGloss } from './Definition.tsx'
import { glossIndex, highlightRanges, type GlossHit, occurrences, vocabulary, type Occurrence, type VocabFilter } from '../core/vocabulary.ts'
import { type ReadingSession, errorText } from './session.ts'
import { addDefinitions, localDictionary } from './localDictionary.ts'
import { ExamOptions, ExamTags, enabledLists, saveLists } from './ExamLists.tsx'
import { ShelfPage } from './ShelfPage.tsx'
import { Dialog, downloadJSON } from './ui.tsx'
import { GroupFilters } from './Groups.tsx'
import { personalMarks } from './sample.ts'

interface Props {
  port: ReaderPort; active?: ReadingSession; choose(book: Book, markId?: string): void
  catalog: Catalog; initialGroup: string; close(): void; back(): void
}
type Edit = { item: Occurrence; lemma: string; gloss: string; review: boolean; adopting?: boolean; replace?: boolean }

function highlighted(text: string, query: string) {
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (const { index, length } of highlightRanges(text, query)) {
    parts.push(text.slice(cursor, index), <mark key={index}>{text.slice(index, index + length)}</mark>)
    cursor = index + length
  }
  return [...parts, text.slice(cursor)]
}

function Answer({ hit, query, adopt }: { hit: GlossHit; query: string; adopt?: (text: string) => void }) {
  const [expanded, expand] = useState(false)
  const [excerpt, select] = useState('')
  const partial = hit.batch || hit.message.length > 600
  const matched = highlightRanges(hit.message, query).length || highlightRanges(hit.question, query).length
  const source = { manual: '主动提问', automatic: '自动建议', vocabulary: '集中查词', unknown: '历史记录' }[hit.origin]
  const draft = partial ? excerpt.trim() : hit.message
  return <details className="word-answer" onToggle={e => expand(e.currentTarget.open)}>
    <summary>{hit.batch ? '本批原答' : 'AI 原答'} · {source} · {hit.createdAt.slice(0, 10)}{matched ? ' · 命中搜索' : ''}</summary>
    {expanded && <>
      {hit.origin !== 'automatic' && hit.origin !== 'vocabulary' && <p className="subtle">{highlighted(hit.question, query)}</p>}
      <p>{highlighted(hit.message, query)}</p>
      {adopt && partial && <>
        <label>选取本处相关段落，可编辑（最多 600 字）
          <select aria-label="选取原答段落" value="" onChange={e => select(e.target.value)}>
            <option value="" disabled>选择一段，或在下方填写摘录</option>
            {hit.message.split(/\n+/u).filter(line => line.trim()).map((line, i) =>
              <option key={i} value={line}>{i + 1} · {line.slice(0, 36)}{line.length > 36 ? '…' : ''}</option>)}
          </select>
        </label>
        <textarea aria-label="本处摘录" rows={3} value={excerpt} onChange={e => select(e.target.value)}/>
        {draft.length > 600 && <p role="alert">已选 {draft.length} 字，请精简到 600 字以内。</p>}
      </>}
      {adopt && <button className="link small" disabled={!draft || draft.length > 600} onClick={() => adopt(draft)}>带入编辑框</button>}
    </>}
  </details>
}

export function Vocabulary({ port, active, choose, catalog, initialGroup, close, back }: Props) {
  const [filter, setFilter] = useState<VocabFilter>({ group: initialGroup })
  const [lists, setLists] = useState(enabledLists)
  const [limit, setLimit] = useState(40)
  const [records, setRecords] = useState<Occurrence[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [skipped, setSkipped] = useState(0)
  const [reload, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<Edit>()
  const [message, setMessage] = useState('')
  const [opened, open] = useState('')
  const [recent, setRecent] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const revisions = useRef(new Map<string, number>())
  const dictionary = localDictionary()
  const [answers, setAnswers] = useState(new Map<Occurrence, GlossHit[]>())
  const query = filter.search ?? ''
  const entries = useMemo(() => vocabulary(records, filter, item => answers.get(item)), [records, filter, answers])
  const options = useMemo(() => sourceOptions(catalog.items), [catalog])
  const books = useMemo(() => new Map(catalog.items.map(book => [book.id, book])), [catalog])
  function change(data: VocabFilter) { setFilter({ ...filter, ...data }); setLimit(40); open('') }
  useEffect(() => {
    let stopped = false
    setLoading(true)
    async function collect() {
      const all: Occurrence[] = []
      const linked = new Map<Occurrence, GlossHit[]>()
      let failed = catalog.damaged.length
      for (const summary of catalog.items) {
        if (stopped) return
        if (!summary.count || summary.strict) continue
        try {
          const book = await port.open(summary.id)
          if (stopped) return
          revisions.current.set(summary.id, book.revision)
          const file = personalMarks(book.file)
          const index = glossIndex(file)
          for (const item of occurrences(file, dictionary)) {
            all.push(item)
            const hits = index.get(item.markId)
            if (hits) linked.set(item, hits)
          }
        } catch { failed++ }
      }
      if (!stopped) {
        setAnswers(linked); setRecords(all); setLoading(false); setSkipped(failed)
      }
    }
    void collect()
    return () => { stopped = true }
  }, [catalog, port, reload, dictionary])

  async function run(work: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await work() } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  async function validate(item: Occurrence) {
    const book = await port.open(item.articleId)
    if (book.revision !== revisions.current.get(item.articleId) || (active?.id === item.articleId && active.revision !== book.revision)) {
      throw Error('文章已有新修改，请返回书库重新打开。')
    }
    if (examLocked(book.file.task)) throw Error('当前处于严格考试，交卷后再查看。')
    const mark = book.file.annotations.find(m => m.id === item.markId)
    if (!mark || mark.updatedAt !== item.updatedAt) throw Error('标注已变化，请重新打开词汇本。')
    return { book, mark }
  }
  async function visit(item: Occurrence) {
    const { book, mark } = await validate(item)
    if (books.get(item.articleId)?.archived) {
      await port.archive(item.articleId, book.revision, false)
      choose(await port.open(item.articleId), mark.id)
    } else choose(book, mark.id)
  }
  async function update(data: Edit) {
    const { item, lemma, gloss, review } = data
    if (data.adopting && (!gloss.trim() || (item.gloss && !data.replace))) return
    const { book, mark } = await validate(item)
    const patch: Pick<Mark, 'review' | 'vocabulary'> = {
      review: data.adopting ? mark.review : review,
      vocabulary: { ...mark.vocabulary, lemma: data.adopting ? mark.vocabulary?.lemma ?? '' : lemma.trim(), gloss: gloss.trim() },
    }
    if (active?.id === item.articleId) {
      active.update(editMark(active.doc, mark.id, patch), { undoable: true })
      await active.flush()
    } else {
      await port.save(item.articleId, book.revision, editable(editMark(book.file, mark.id, patch)))
    }
    setEdit(undefined); refresh(n => n + 1)
    setMessage('已更新这一处标注。其他语境的释义保持原样。')
  }
  async function importGlossary(file: File) {
    if (file.size > 3_000_000) throw Error('请选择 100 万字符以内的 UTF-8 词典。')
    const tsv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    const count = addDefinitions(tsv)
    setMessage('已在本设备保存 ' + count + ' 条自定义释义。')
    refresh(n => n + 1)
  }
  const locked = catalog.items.filter(b => b.strict).length
  if (edit) return <Dialog title="校正词条" close={() => { if (!busy) setEdit(undefined) }}>
    <form className="stack" onSubmit={e => { e.preventDefault(); void run(() => update(edit)) }}>
      <blockquote lang="en" className="quote word">{edit.item.form}</blockquote>
      <p lang="en" className="example-sentence">{edit.item.sentence}</p>
      <label>词条原形<input disabled={edit.adopting} aria-label="词条原形" maxLength={120} value={edit.lemma}
        placeholder="留空则按本地规则归并" onChange={e => setEdit({ ...edit, lemma: e.target.value })}/></label>
      {edit.adopting && edit.item.gloss && <p className="subtle">原语境释义 · {edit.item.gloss}</p>}
      <label>语境释义<textarea aria-label="语境释义" maxLength={600} rows={3} value={edit.gloss}
        placeholder={edit.item.interpretation?.slice(0, 100) || '只记录这一句里的意思'} onChange={e => setEdit({ ...edit, gloss: e.target.value })}/></label>
      <label className="row checkline"><input type="checkbox" disabled={edit.adopting} checked={edit.review}
        onChange={e => setEdit({ ...edit, review: e.target.checked })}/>加入复习</label>
      {edit.adopting && edit.item.gloss && <label className="row checkline"><input type="checkbox" checked={!!edit.replace}
        onChange={e => setEdit({ ...edit, replace: e.target.checked })}/>替换这一处的原释义</label>}
      <p className="subtle">只改这一处的词条归属和释义，原文、笔记与个人理解不变。</p>
      {error && <div role="alert">{error}</div>}
      <footer className="row modal-foot"><span className="grow"/>
        <button className="secondary" type="button" disabled={busy} onClick={() => setEdit(undefined)}>取消</button>
        <button className="primary" type="submit" disabled={busy || !!(edit.adopting && (!edit.gloss.trim() || (edit.item.gloss && !edit.replace)))}>保存词条</button></footer>
    </form>
  </Dialog>
  return <ShelfPage title="词汇本" close={close} back={back} busy={busy}>
    <div className="wordbook">
      <div className="row wordbook-tools">
        <label className="search"><Search size={15}/><input type="search" aria-label="搜索词汇本"
          placeholder="搜索词形、释义、原答或文章" value={filter.search ?? ''} onChange={e => change({ search: e.target.value })}/></label>
        <button className="secondary" disabled={loading || !entries.length || busy} onClick={() => downloadJSON(
          'Margin-' + now().slice(0, 10) + '.vocabulary.json',
          JSON.stringify({ format: 'margin-vocabulary', version: 1, createdAt: now(), entries: entries.map(({ viaGloss, ...entry }) => entry) }, null, 2))}>
          <Download size={14}/>导出词汇本</button>
      </div>
      <div className="row group-filters">
        <GroupFilters {...options} group={filter.group ?? ''} tag={filter.tag ?? ''}
          changeGroup={group => change({ group })} changeTag={tag => change({ tag })}/>
        <select aria-label="词条来源" value={filter.origin ?? ''} onChange={e => change({ origin: e.target.value as VocabFilter['origin'] })}>
          <option value="">全部来源</option><option value="course">教材</option><option value="exam">四六级与真题</option>
          <option value="both">教材与真题都出现</option>
        </select>
      </div>
      <div className="row wordbook-filters">
        <div className="choice">
          {([['', '全部'], ['word', '生词'], ['phrase', '搭配']] as const).map(([type, label]) =>
            <button key={label} aria-pressed={(filter.kind ?? '') === type} onClick={() => change({ kind: type || undefined })}>{label}</button>)}
        </div>
        <select aria-label="标注次数" value={filter.minCount ?? 1} onChange={e => change({ minCount: +e.target.value })}>
          <option value="1">全部次数</option><option value="2">至少 2 次</option><option value="3">至少 3 次</option><option value="5">至少 5 次</option>
        </select>
        <label className="row checkline"><input type="checkbox" checked={recent}
          onChange={e => { setRecent(e.target.checked); change({ since: e.target.checked ? Date.now() - 7 * 86400000 : undefined }) }}/>近 7 天</label>
        <label className="row checkline"><input type="checkbox" checked={!!filter.reviewOnly}
          onChange={e => change({ reviewOnly: e.target.checked })}/>只看复习</label>
        <ExamOptions value={lists} change={next => { setLists(next); saveLists(next) }}/>
      </div>
      {!!skipped && <p role="alert">{skipped} 篇无法读取，列表与导出只包含可读取的文章。</p>}
      {!!locked && <p className="subtle">已隐藏 {locked} 篇未交卷的严格考试文章。</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p className="subtle" role="status">{message}</p>}
      <div className="vocab-list" aria-busy={loading}>
        {loading ? <p className="empty">正在从本地标注整理…</p> : !entries.length ?
          <div className="empty">{records.length ? '没有匹配的词条。' : '划选后标成生词或搭配，就会在这里自动收录。'}
            {!!records.length && <button className="link" onClick={() => { setFilter({}); setRecent(false) }}>清除筛选</button>}</div> :
          entries.slice(0, limit).map(entry => {
            const key = entry.type + entry.lemma
            const def = dictionary.get(entry.lemma)
            const glosses = [...new Set(entry.items.map(i => i.gloss || i.interpretation).filter(Boolean))]
            return <section key={key} className="vocab-entry">
              <button className="row vocab-heading" aria-label={'展开词条 ' + entry.lemma} aria-expanded={opened === key}
                onClick={() => open(key === opened ? '' : key)}>
                <ChevronRight size={14}/><span className="lemma cut" lang="en">{entry.lemma}</span>
                <ExamTags lists={lists} term={entry.lemma}/>
                <span className="cut gloss">{entry.viaGloss ? '原答命中 · 展开查看' : glosses.join(' / ') || def?.gloss || (entry.type === 'phrase' ? '搭配' : '待补释义')}</span>
                <span className="grow"/><span className="meta">{entry.count} 处 · {entry.articles} 篇</span>
              </button>
              {opened === key && <div className="occurrences">
                {def ? <p className="dictionary-hint">基础词典 · {def.pos} {def.pronunciation}　{def.gloss}</p>
                  : <OfflineGloss lemma={entry.lemma} form={entry.items[0].form}/>}
                {entry.items.map(item => {
                  const archived = !!books.get(item.articleId)?.archived
                  return <div key={item.articleId + item.markId + item.createdAt} className="occurrence">
                    <div className="row">
                      <b lang="en" className="cut">{item.form}</b>
                      {item.review && <span className="meta">复习</span>}
                      <span className="grow"/><span className="meta">{item.createdAt.slice(0, 10)}</span>
                    </div>
                    {item.gloss && <p className="own-gloss">我保存的语境义 · {highlighted(item.gloss, query)}</p>}
                    {item.interpretation && <p className="subtle">我的理解 · {highlighted(item.interpretation, query)}</p>}
                    {item.orphaned ? <p className="subtle">引文待核对</p> : <p className="example-sentence"><span className="meta">原句 · </span><span lang="en">{item.sentence}</span></p>}
                    <p className="source-path">来源 · {groupName(item.source.path) || '未分类'} · {highlighted(item.title, query)}{archived && ' · 已归档，恢复后可编辑'}</p>
                    {answers.get(item)?.map(hit => <Answer key={hit.feedbackId} hit={hit} query={query}
                      adopt={archived || busy ? undefined : gloss => {
                        setError('')
                        setEdit({ item, lemma: item.lemma, gloss, review: item.review, adopting: true })
                      }}/>)}

                    <div className="row">
                      {!archived && <button className="link small" disabled={busy} onClick={() => {
                        setError('')
                        setEdit({ item, lemma: item.lemma.slice(0, 120), gloss: item.gloss.slice(0, 600), review: item.review })
                      }}><Pencil size={13}/>校正词条</button>}
                      <span className="grow"/>
                      <button className="link small" disabled={busy || item.orphaned} onClick={() => void run(() => visit(item))}>
                        <BookOpen size={13}/>{archived ? '恢复文章并回看' : '回到原文'}</button>
                    </div>
                  </div>
                })}
              </div>}
            </section>
          })}
        {entries.length > limit && <button className="link more-words" onClick={() => setLimit(limit + 40)}>再显示 40 条</button>}
      </div>
      <footer className="modal-foot">
        <div className="row"><span className="meta">{entries.length} 个词条 · {entries.reduce((n, entry) => n + entry.count, 0)} 处标注</span>
          <span className="grow"/><button className="link" disabled={busy} onClick={() => input.current?.click()}>
            <FileUp size={15}/>补充本地词典</button>
          <button className="secondary" onClick={back} disabled={busy}>返回书库</button>
        </div>
        <details className="dict-help"><summary>词典与统计说明</summary>
          <p className="subtle">内置 {baseDictionary.size} 个示例词条。可用 UTF-8 的 TSV 补充，依次填写词条、简释、词性、音标、例句，以制表符分隔，前两项必填。自定义词典保存在本设备，请另存原文件。</p>
          <p className="subtle">四、六级标签按当前词条匹配 ECDICT（39cfb96）的 cet4 / cet6 标记，非官方大纲。两表可同时命中。若原形有误，可校正词条。</p>
          <p className="subtle">预置示例标注不计入，主动查词或编辑后收录。相同标注随备份恢复只计一次。教材与真题依据分组或标签中的“教材”“四级”“六级”“真题”“Unit 1”等字样识别。导出包含筛选到的词条、原句与个人理解，恢复请用书库备份。</p>
        </details>
        <input hidden type="file" ref={input} accept=".txt,.tsv" aria-label="导入本地词典" onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void run(() => importGlossary(file))
        }}/>
      </footer>
    </div>
  </ShelfPage>
}
