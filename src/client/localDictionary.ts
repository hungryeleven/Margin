import { baseDictionary, parseDictionary, type Dictionary } from '../core/dictionary.ts'
import { preference } from './session.ts'

let cached: Dictionary | undefined
let raw: string | null | undefined

export function localDictionary() {
  const stored = preference('lexicon')
  if (stored !== raw || !cached) {
    cached = new Map(baseDictionary)
    if (stored) {
      try { for (const [key, value] of parseDictionary(stored)) cached.set(key, value) }
      catch { /* An unreadable optional glossary never blocks the article. */ }
    }
    raw = stored
  }
  return cached
}

export function addDefinitions(tsv: string) {
  const old = preference('lexicon') || ''
  const joined = old ? old + '\n' + tsv.replace(/^\uFEFF/u, '') : tsv
  const result = parseDictionary(joined)
  try { localStorage.setItem('margin.v1.lexicon', joined) }
  catch { throw Error('本地词典空间不足。原有词典未更改，请缩小文件。') }
  cached = undefined
  return result.size
}
