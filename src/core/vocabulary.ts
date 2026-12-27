import { keyOf, vocabularyKind } from './marks.ts'
import { type Dictionary, baseDictionary, headword, normalizeWord } from './dictionary.ts'
import { type Feedback, type Mark, type ReadingFile, type Source } from './model.ts'
import { examLocked } from './questions.ts'
import { feedbackOrigin } from './reviewEvidence.ts'
import { emptySource, inGroup, sources } from './source.ts'
import { matches, partsOf, sameLocation } from './text.ts'

export type Occurrence = {
  articleId: string; copyOf?: string; title: string; source: Source
  markId: string; createdAt: string; updatedAt: string; type: 'word' | 'phrase'
  start: number; end: number; fragments?: { start: number; end: number; quote: string }[]
  form: string; lemma: string; gloss: string; sentence: string; review: boolean
  lookedUpAt?: string; orphaned: boolean; interpretation?: string
}
export type Entry = {
  lemma: string; type: Occurrence['type']; count: number; articles: number; items: Occurrence[]
  /** The search text only matched inside a linked AI explanation, not the word, gloss or title. */
  viaGloss?: boolean
}
export type VocabFilter = {
  kind?: Occurrence['type']; search?: string; group?: string; tag?: string
  minCount?: number; since?: number; reviewOnly?: boolean; origin?: 'exam' | 'course' | 'both'
}
/** An AI explanation that this article's own records tie to one marked occurrence. */
export type GlossHit = {
  feedbackId: string; parentId: string | null; turnId?: string
  question: string; message: string; source: Feedback['source']; decision: Feedback['decision']
  origin: ReturnType<typeof feedbackOrigin>
  /** One answer covered several marks, so it is shown as the whole batch, never as this word's own gloss. */
  batch: boolean; createdAt: string
}

// Explanations are linked by identity only: a note names this mark through
// annotationId or wordIds. A shared lemma, sentence or overlapping range is
// never enough. The stored anchors must still agree, so a moved or orphaned
// mark explains nothing. Built for display and search; never exported.
export function glossIndex(file: ReadingFile): Map<string, GlossHit[]> {
  const index = new Map<string, GlossHit[]>()
  if (examLocked(file.task)) return index
  const { text } = file.article
  const marks = new Map(file.annotations.map(mark => [mark.id, mark]))
  for (const note of file.feedback) {
    const ids = [...new Set([...(note.annotationId ? [note.annotationId] : []), ...(note.wordIds ?? [])])]
    if (!ids.length || !matches(text, note.anchor)) continue
    const batch = (note.wordIds?.length ?? 0) > 1
    const parts = partsOf(note.anchor)
    for (const id of ids) {
      const mark = marks.get(id)
      if (!mark || mark.anchor.orphaned) continue
      // A batch answer spans several marks; each must coincide with one of its fragments.
      const placed = batch ? partsOf(mark.anchor).every(p => parts.some(q => q.start === p.start && q.end === p.end)) : sameLocation(note.anchor, mark.anchor)
      if (!placed) continue
      const hit: GlossHit = {
        feedbackId: note.id, parentId: note.parentId, ...(note.turnId ? { turnId: note.turnId } : {}),
        question: note.question, message: note.message, source: note.source, decision: note.decision,
        origin: feedbackOrigin(note), batch, createdAt: note.createdAt,
      }
      const list = index.get(id)
      if (list) list.push(hit)
      else index.set(id, [hit])
    }
  }
  return index
}
export const glossesFor = (file: ReadingFile, annotationId: string) => glossIndex(file).get(annotationId) ?? []

/** Case-insensitive substring ranges of a trimmed query, merged and in order. */
export function highlightRanges(text: string, query: string): { index: number; length: number }[] {
  const needle = normalizeWord(query)
  if (!needle) return []
  const haystack = text.toLowerCase().replace(/[’‘]/gu, "'")
  const found: { index: number; length: number }[] = []
  let at = haystack.indexOf(needle)
  while (at >= 0 && found.length < 200) {
    const last = found.at(-1)
    if (last && at <= last.index + last.length) last.length = at + needle.length - last.index
    else found.push({ index: at, length: needle.length })
    at = haystack.indexOf(needle, at + 1)
  }
  return found
}

export function labelFor(mark: Mark, dictionary = baseDictionary) {
  return normalizeWord(mark.vocabulary?.lemma || (vocabularyKind(mark) === 'phrase'
    ? mark.anchor.quote : headword(mark.anchor.quote, dictionary)))
}

// Build on demand from the same anchors as the reader. Importing a second
// copy retains the original mark IDs. An edit can change grouping or sense
// without creating another encounter.
export function occurrences(file: ReadingFile, dictionary: Dictionary = baseDictionary): Occurrence[] {
  if (examLocked(file.task) || !file.annotations.some(vocabularyKind)) return []
  const { article } = file
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' }).segment(article.text)
  const list: Occurrence[] = []
  const encountered = new Set<string>()
  for (const mark of file.annotations) {
    const type = vocabularyKind(mark)
    if (!type) continue
    // Conflicting historical senses remain individually accessible. Identical
    // duplicate encounters must not inflate the wordbook.
    const id = JSON.stringify([keyOf(mark.anchor), type, labelFor(mark, dictionary), mark.vocabulary?.gloss,
      mark.interpretation, mark.review, mark.anchor.orphaned && mark.id])
    if (encountered.has(id)) continue
    encountered.add(id)
    const { anchor } = mark
    const context = new Map<number, string>()
    if (!anchor.orphaned) {
      for (const part of partsOf(anchor)) {
        for (const at of [part.start, part.end - 1]) {
          const hit = sentences.containing(at)
          if (!hit) continue
          // Keep exports compact even for a pathological one-line book.
          const left = Math.max(0, at - hit.index - 360)
          const right = Math.min(hit.segment.length, left + 800)
          context.set(hit.index, (left ? '…' : '') + hit.segment.slice(left, right).trim() + (right < hit.segment.length ? '…' : ''))
        }
      }
    }
    list.push({
      articleId: article.id, ...(article.copyOf ? { copyOf: article.copyOf } : {}), title: article.title, source: file.source ?? emptySource,
      markId: mark.id, createdAt: mark.createdAt, updatedAt: mark.updatedAt, type,
      form: anchor.quote, lemma: labelFor(mark, dictionary), start: anchor.start, end: anchor.end,
      ...(anchor.fragments ? { fragments: anchor.fragments.map(({ start, end, quote }) => ({ start, end, quote })) } : {}),
      sentence: [...context.values()].join(' … '), orphaned: !!anchor.orphaned,
      gloss: mark.vocabulary?.gloss ?? '', ...(mark.interpretation ? { interpretation: mark.interpretation } : {}),
      review: !!mark.review, ...(mark.vocabulary?.lookedUpAt ? { lookedUpAt: mark.vocabulary.lookedUpAt } : {}),
    })
  }
  return list
}

export function vocabulary(records: Occurrence[], filter: VocabFilter = {}, glosses?: (item: Occurrence) => GlossHit[] | undefined): Entry[] {
  const seen = new Map<string, Occurrence>()
  for (const record of records) {
    const key = record.markId + '/' + record.createdAt
    const old = seen.get(key)
    if (!old || old.updatedAt < record.updatedAt || (old.updatedAt === record.updatedAt && old.orphaned && !record.orphaned)) {
      seen.set(key, record)
    }
  }
  const entries = new Map<string, Occurrence[]>()
  const query = normalizeWord(filter.search ?? '')
  const inGloss = (item: Occurrence) => !!query && !!glosses?.(item)?.some(g =>
    normalizeWord(g.message).includes(query) || normalizeWord(g.question).includes(query))
  for (const item of seen.values()) {
    if (filter.kind && item.type !== filter.kind) continue
    if (filter.group && !inGroup(item.source, filter.group)) continue
    if (filter.tag && !item.source.tags.includes(filter.tag)) continue
    if (filter.reviewOnly && !item.review) continue
    if (filter.since && Date.parse(item.createdAt) < filter.since) continue
    if (filter.origin && filter.origin !== 'both' && !sources(item.source)[filter.origin]) continue
    const key = item.type + ':' + item.lemma
    const group = entries.get(key)
    if (group) group.push(item)
    else entries.set(key, [item])
  }
  const result: Entry[] = []
  for (const items of entries.values()) {
    if (items.length < (filter.minCount ?? 1)) continue
    if (filter.origin === 'both') {
      const course = new Set(items.filter(i => sources(i.source).course).map(i => i.copyOf ?? i.articleId))
      if (!course.size || !items.some(i => sources(i.source).exam && (course.size > 1 || !course.has(i.copyOf ?? i.articleId)))) continue
    }
    if (query) {
      const word = items.some(i => i.lemma.includes(query) || normalizeWord(i.form).includes(query) ||
        i.gloss.toLowerCase().includes(query) || i.interpretation?.toLowerCase().includes(query) || i.title.toLowerCase().includes(query))
      const gloss = items.some(inGloss)
      if (!word && !gloss) continue
      const sorted = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      result.push({ lemma: sorted[0].lemma, type: sorted[0].type, items: sorted, count: sorted.length,
        articles: new Set(sorted.map(i => i.copyOf ?? i.articleId)).size, ...(gloss && !word ? { viaGloss: true } : {}) })
      continue
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    result.push({ lemma: items[0].lemma, type: items[0].type, items, count: items.length,
      articles: new Set(items.map(i => i.copyOf ?? i.articleId)).size })
  }
  return result.sort((a, b) => b.count - a.count || b.items[0].createdAt.localeCompare(a.items[0].createdAt) ||
    a.lemma.localeCompare(b.lemma, 'en'))
}
