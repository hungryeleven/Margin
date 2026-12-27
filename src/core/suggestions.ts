import { hasKind } from './marks.ts'
import type { Mark, ReadingFile } from './model.ts'
import { joinAnchors } from './text.ts'
import type { Target } from './port.ts'
import { examLocked } from './questions.ts'
import { labelFor } from './vocabulary.ts'

export const automaticPrompt = '智能伴读：请用 margin_read 查看 newWords 中这批新标的生词。结合上下文、阅读目标和当前题，每词只给略过、推断或细读建议，不翻译全文、不泄露答案。不移动正文，用一次 margin_note 保存合并建议。'
export const batchSize = 6
export const maxRounds = 3
export const grantDuration = 60 * 60 * 1000
export const delayMs = 5000

export function maySuggest(file: ReadingFile) {
  return !file.completion.finishedAt && file.reading.assistance === 'passive' && !examLocked(file.task)
}
export function eligibleWord(mark: Mark) {
  return hasKind(mark, 'word') && !mark.anchor.orphaned && !mark.anchor.fragments &&
    /^[a-zA-Z][a-zA-Z'’-]{0,79}$/u.test(mark.anchor.quote)
}
export function wordBatch(file: ReadingFile, ids: string[]) {
  const marks = ids.map(id => file.annotations.find(m => m.id === id))
  if (!maySuggest(file) || !ids.length || ids.length > batchSize ||
    !marks.every((m): m is Mark => !!m && eligibleWord(m))) throw Error('本批生词已变化或不允许自动建议。')
  const target: Target = { anchor: joinAnchors(file.article.text, marks.map(m => m.anchor)),
    annotationId: marks.length === 1 ? marks[0].id : null, parentId: null }
  const words = marks.map(({ id, anchor }) => ({
    id, word: anchor.quote, start: anchor.start, end: anchor.end,
    context: file.article.text.slice(Math.max(0, anchor.start - 140), anchor.end + 140),
  }))
  return { words, target, keys: marks.map(mark => labelFor(mark)) }
}
