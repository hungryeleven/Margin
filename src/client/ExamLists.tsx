import * as React from 'react'
import { normalizeWord } from '../core/dictionary.ts'
import { preference, remember } from './session.ts'
import cet4 from './data/cet4.txt'
import cet6 from './data/cet6.txt'

// Only attested spellings are bundled. The exam tag supplies no definition
// and never follows from a book's title, group, an AI response or a gloss.
const sources = [
  { key: 'cet4', name: '四级', words: new Set(cet4.trim().split(/\s+/)) },
  { key: 'cet6', name: '六级', words: new Set(cet6.trim().split(/\s+/)) },
] as const

export function enabledLists() {
  return { cet4: preference('cet4') === 'on', cet6: preference('cet6') === 'on' }
}
type Lists = ReturnType<typeof enabledLists>
export function saveLists(lists: Lists) {
  for (const { key } of sources) remember(key, lists[key] ? 'on' : 'off')
}

export function ExamOptions({ value, change }: { value: Lists; change(lists: Lists): void }) {
  return <div className="row exam-options" role="group" aria-label="考试词表">
    <span className="meta" title="按显示的英文词条匹配，仅供参考。未命中不代表超纲。">ECDICT 词表</span>
    {sources.map(({ key, name, words }) => <label key={key} className="row checkline">
      <input type="checkbox" aria-label={name + '词表'} checked={value[key]}
        onChange={e => change({ ...value, [key]: e.target.checked })}/>
      {name} <span className="meta">{words.size}</span></label>)}
  </div>
}

export function ExamTags({ term, lists = enabledLists() }: { term: string; lists?: Lists }) {
  const word = normalizeWord(term)
  const hit = sources.filter(s => lists[s.key] && s.words.has(word))
  if (!hit.length) return null
  const names = hit.map(s => s.name).join(' · ')
  return <span className="exam-tag" title={'ECDICT ' + names + '词表收录 ' + word}
    aria-label={word + ' 收录于 ECDICT ' + names + '词表'}>{names}</span>
}
