import { baseDictionary, offlineLookup, parseDictionary, type Dictionary } from '../core/dictionary.ts'
import type { OfflineDefinition } from '../core/port.ts'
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

// Results from the optional offline list, apart from the Map above. Only cards
// the Map could not answer ask for them, so personal glosses and custom TSV
// entries keep precedence. Answers are remembered per spelling pair.
const offlineCache = new Map<string, Promise<OfflineDefinition | null>>()
const offlineLimit = 500

export function offlineDefinition(lemma: string, form: string): Promise<OfflineDefinition | null> {
  const key = lemma + '\n' + form
  const hit = offlineCache.get(key)
  if (hit) return hit
  const task = offlineLookup(lemma, form).catch(() => null)
  offlineCache.set(key, task)
  while (offlineCache.size > offlineLimit) {
    const oldest = offlineCache.keys().next().value
    if (oldest === undefined) break
    offlineCache.delete(oldest)
  }
  return task
}
