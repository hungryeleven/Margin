import * as React from 'react'
import { useEffect, useState } from 'react'
import { ChevronDown, Feather, X } from 'lucide-react'
import type { Definition } from '../core/dictionary.ts'
import { editMark, now, type Mark, type ReadingFile } from '../core/model.ts'
import type { OfflineDefinition } from '../core/port.ts'
import { labelFor } from '../core/vocabulary.ts'
import { ExamTags } from './ExamLists.tsx'
import { localDictionary, offlineDefinition } from './localDictionary.ts'
import { IconButton } from './ui.tsx'

export function OfflineGloss({ lemma, form }: { lemma: string; form: string }) {
  const [entry, setEntry] = useState<OfflineDefinition | null>()
  useEffect(() => {
    let active = true
    setEntry(undefined)
    void offlineDefinition(lemma, form).then(value => { if (active) setEntry(value) })
    return () => { active = false }
  }, [lemma, form])
  return <p className="dictionary-hint">{entry
    ? <>离线词典 · {entry.word} {entry.phonetic} {entry.pos}　{entry.translation}</>
    : entry === null ? '本地暂无释义' : '正在查词…'}</p>
}

export type WordCard = { id: string; def?: Definition; expanded: boolean }
export function lookUpMark(file: ReadingFile, mark: Mark, expanded: boolean) {
  const dictionary = localDictionary()
  const def = dictionary.get(labelFor(mark, dictionary))
  const card = { id: mark.id, def, expanded }
  const vocabulary = { lemma: '', gloss: '', ...mark.vocabulary, lookedUpAt: now() }
  return { file: editMark(file, mark.id, { vocabulary }), card }
}

export function DefinitionCard({ card, mark, close, ask }: {
  card: WordCard; mark: Mark; close(): void; ask?: () => void
}) {
  const [open, setOpen] = useState(card.expanded)
  const [paused, pause] = useState(false)
  const { def } = card
  // The offline list answers only what the personal gloss, custom TSV and the
  // starter Map could not, and is shown on its own labelled line.
  const [offline, setOffline] = useState<OfflineDefinition | null>(null)
  const lemma = labelFor(mark, localDictionary())
  const quote = mark.anchor.quote
  useEffect(() => {
    if (def) { setOffline(null); return }
    let current = true
    void offlineDefinition(lemma, quote).then(entry => { if (current) setOffline(entry) })
    return () => { current = false }
  }, [def, lemma, quote])
  useEffect(() => {
    if (open || paused) return
    const timer = setTimeout(close, 4700)
    return () => clearTimeout(timer)
  }, [open, paused, close])
  return <section className="definition" aria-label="本地查词" onMouseEnter={() => pause(true)} onMouseLeave={() => pause(false)}>
    <div className="row">
      <button className="row gloss-line" aria-label={open ? '收起词义' : '展开词义'} onClick={() => setOpen(!open)}
        aria-expanded={open}>
        <b lang="en" className="cut">{quote.slice(0, 80)}</b>
        <ExamTags term={lemma}/>
        <span className="cut" role="status">{mark.vocabulary?.gloss || def?.gloss || offline?.translation.split('\n')[0] || '已收录 · 词典暂未收录释义'}</span>
        <ChevronDown size={15}/>
      </button>
      <IconButton label="关闭词义" icon={X} onClick={close}/>
    </div>
    {open && <div className="definition-detail">
      {def ? <>
        <div lang="en">{def.lemma}　{def.pronunciation && '/' + def.pronunciation + '/'}　{def.pos}</div>
        <p>{def.gloss}</p>
        {def.example && <p lang="en">{def.example}</p>}
      </> : <>
        {offline && <>
          <span className="meta">离线词典</span>
          <div lang="en">{offline.word}　{offline.phonetic && '/' + offline.phonetic + '/'}　{offline.pos}</div>
          {offline.translation.split('\n').map((line, i) => <p key={i}>{line}</p>)}
        </>}
        <p>{offline ? '已保存在词汇本。离线词典仅供参考，可修改语境释义。' : '已保存在词汇本。可修改语境释义，或补充本地词典后再查。'}</p>
      </>}
      <div className="row"><span className="meta">本地查词 · 未联网</span><span className="grow"/>
        {ask && <button className="link" onClick={ask}><Feather size={14}/>深入精读</button>}</div>
    </div>}
  </section>
}
