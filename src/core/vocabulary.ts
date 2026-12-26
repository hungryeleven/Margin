import { keyOf, vocabularyKind } from './marks.ts'
import { type Dictionary, baseDictionary, headword, normalizeWord } from './dictionary.ts'
import { type Mark, type ReadingFile, type Source } from './model.ts'
import { examLocked } from './questions.ts'
import { emptySource, inGroup, sources } from './source.ts'
import { partsOf } from './text.ts'

export type Occurrence = {
  articleId: string; copyOf?: string; title: string; source: Source
  markId: string; createdAt: string; updatedAt: string; type: 'word' | 'phrase'
  start: number; end: number; fragments?: { start: number; end: number; quote: string }[]
  form: string; lemma: string; gloss: string; sentence: string; review: boolean
  lookedUpAt?: string; orphaned: boolean; interpretation?: string
}
export type Entry = {
  lemma: string; type: Occurrence['type']; count: number; articles: number; items: Occurrence[]
}
export type VocabFilter = {
  kind?: Occurrence['type']; search?: string; group?: string; tag?: string
  minCount?: number; since?: number; reviewOnly?: boolean; origin?: 'exam' | 'course' | 'both'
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

export function vocabulary(records: Occurrence[], filter: VocabFilter = {}): Entry[] {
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
    if (query && !items.some(i => i.lemma.includes(query) || normalizeWord(i.form).includes(query) ||
      i.gloss.toLowerCase().includes(query) || i.interpretation?.toLowerCase().includes(query) || i.title.toLowerCase().includes(query))) continue
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    result.push({ lemma: items[0].lemma, type: items[0].type, items, count: items.length,
      articles: new Set(items.map(i => i.copyOf ?? i.articleId)).size })
  }
  return result.sort((a, b) => b.count - a.count || b.items[0].createdAt.localeCompare(a.items[0].createdAt) ||
    a.lemma.localeCompare(b.lemma, 'en'))
}
