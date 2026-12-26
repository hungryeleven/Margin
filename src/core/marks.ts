import type { Kind, Mark, ReadingFile } from './model.ts'
import { difficulty, partsOf, sameLocation, type Anchor } from './text.ts'

export type LabelAction = Kind | 'auto' | 'clear'
export type ContentKind = 'word' | 'phrase' | 'sentence'
export const contentKind = (k: Kind): k is ContentKind => k === 'word' || k === 'phrase' || k === 'sentence'
export const kindsOf = (m: Mark): Kind[] => m.retained ? [] : [m.type, ...(m.also ?? [])]
export const hasKind = (m: Mark, k: Kind) => !m.retained && (m.type === k || !!m.also?.includes(k))
export const vocabularyKind = (m: Mark) => hasKind(m, 'word') ? 'word' : hasKind(m, 'phrase') ? 'phrase' : undefined
export const keyOf = (a: Anchor) => partsOf(a).map(p => p.start + '-' + p.end).join(',')
export const marksAt = (list: Mark[], a: Anchor) =>
  list.filter(m => !m.anchor.orphaned && sameLocation(m.anchor, a))

// A primary kind keeps the old renderer and single-type export fields usable.
// Retained records carry study material but contribute no labels or word counts.
export function labeled(m: Mark, kinds: Kind[]): Mark {
  const { also: _also, retained: _retained, ...plain } = m
  const [type, ...rest] = [...new Set(kinds)]
  if (!type) return { ...plain, retained: true }
  return { ...plain, type, ...(rest.length ? { also: rest } : {}) }
}

export function changeLabel(mark: Mark, action: LabelAction): Mark {
  const kinds = kindsOf(mark)
  if (action === 'clear') return labeled(mark, [])
  if (action === 'auto') {
    if (kinds.some(contentKind)) return labeled(mark, kinds.filter(k => !contentKind(k)))
    const guess = difficulty(mark.anchor)
    return labeled({ ...mark, guess }, [mark.choice ?? guess, ...kinds])
  }
  if (kinds.includes(action)) return labeled(mark, kinds.filter(k => k !== action))
  if (contentKind(action)) return labeled({ ...mark, choice: action }, [action, ...kinds])
  return labeled(mark, [...kinds, action])
}

export function hasStudyData(doc: ReadingFile, m: Mark) {
  return !!(m.note || m.interpretation || m.resolved || m.review || m.vocabulary?.lemma || m.vocabulary?.gloss ||
    doc.feedback.some(f => f.annotationId === m.id || f.wordIds?.includes(m.id)))
}

// Only coalesce compatible legacy records. A conflict in any part of a group
// leaves the entire group intact. Never rewrite an AI note or lose a linked ID.
export function reconcileLegacy(doc: ReadingFile) {
  const groups = new Map<string, Mark[]>()
  const linked = new Set(doc.feedback.map(f => f.annotationId))
  for (const m of doc.annotations) {
    if (m.anchor.orphaned) continue
    const key = keyOf(m.anchor)
    const group = groups.get(key)
    if (group) group.push(m)
    else groups.set(key, [m])
  }
  const mapped = new Map<string, string>()
  const merged = new Map<string, Mark>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const referenced = group.filter(m => linked.has(m.id))
    const first = group[0]
    if (referenced.length > 1 || group.some(m => m.note !== first.note || m.interpretation !== first.interpretation ||
      m.resolved !== first.resolved || m.review !== first.review ||
      m.vocabulary?.lemma !== first.vocabulary?.lemma || m.vocabulary?.gloss !== first.vocabulary?.gloss)) continue
    const target = referenced[0] ?? group.find(m => m.id === doc.reading.lastAnnotationId) ?? first
    const combined = labeled(target, [target.type, ...group.map(m => m.type)])
    for (const m of group) {
      if (m.id !== target.id) mapped.set(m.id, target.id)
      if (m.createdAt < combined.createdAt) combined.createdAt = m.createdAt
      if (m.updatedAt > combined.updatedAt) combined.updatedAt = m.updatedAt
      if (m.vocabulary?.lookedUpAt && m.vocabulary.lookedUpAt > (combined.vocabulary?.lookedUpAt ?? '')) combined.vocabulary = m.vocabulary
    }
    merged.set(target.id, combined)
  }
  if (!mapped.size) return
  doc.annotations = doc.annotations.filter(m => !mapped.has(m.id)).map(m => merged.get(m.id) ?? m)
  const redirect = (id: string | null) => id && (mapped.get(id) ?? id)
  doc.reading.lastAnnotationId = redirect(doc.reading.lastAnnotationId)
  for (const a of doc.recentActions) a.annotationId = redirect(a.annotationId)
}
