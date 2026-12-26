import { hasKind, kindsOf } from '../core/marks.ts'
import { z } from 'zod'
import { decisions, labels, modeLabels, recent, type Feedback, type Mark, type ReadingFile, type Task } from '../core/model.ts'
import { currentQuestion } from '../core/questions.ts'
import { problem } from './review.ts'
import { anchorAt, intersects, matches, paragraphAt, paragraphs, partsOf, sameLocation, type Anchor } from '../core/text.ts'
import type { Target } from '../core/port.ts'

const strategies = {
  extensive: '保留阅读节奏。例子或修饰语能跳过就跳过，除非牵涉主旨。',
  intensive: '先说明逻辑作用，再按需要拆分主干、修饰和指代。',
  exam: '依据阅读目标和证据判断是否影响解题，不透露答案。',
  training: '优先给一条线索让学生猜测，确认尝试后再解释。',
  review: '从已标注的证据指出一种可改善的习惯，给下一次阅读一个小任务。',
}
const sliceText = (s: string, n = 600) => s.length > n ? s.slice(0, n) + '…' : s
function linked(anchor: Anchor) {
  if (!anchor.fragments) return {}
  return { fragments: anchor.fragments.map(p => ({ start: p.start, end: p.end, quote: sliceText(p.quote, 250) })) }
}
const brief = (m: Mark) => ({
  id: m.id, type: m.retained ? null : m.type, label: kindsOf(m).map(k => labels[k]).join("、") || "仅保留笔记", tags: kindsOf(m), guess: m.guess, choice: m.choice, quote: sliceText(m.anchor.quote, 1600),
  start: m.anchor.start, end: m.anchor.end, orphaned: Boolean(m.anchor.orphaned),
  interpretation: sliceText(m.interpretation), note: sliceText(m.note), resolved: m.resolved,
  ...linked(m.anchor),
})

export const readSchema = z.strictObject({
  view: z.enum(['focus', 'article', 'annotations', 'history', 'questions']).optional(),
  start: z.int().min(0).optional(),
})
const description = z.strictObject({
  target: z.string().max(80).optional(), quote: z.string().max(2000).regex(/\S/u).optional(),
  paragraph: z.int().positive().optional(),
})
export const noteSchema = description.extend({
  message: z.string().trim().min(1).max(2000),
  decision: z.enum(decisions), kind: z.enum(['hint', 'comment', 'highlight']).optional(),
})
export const locateSchema = description

function forMark(mark?: Mark): Target | undefined {
  return mark && !mark.anchor.orphaned ? { anchor: mark.anchor, annotationId: mark.id, parentId: null } : undefined
}

export function targetOf(doc: ReadingFile, requested: z.infer<typeof description>, pinned?: Target): Target {
  const { article: { text }, reading } = doc
  const { paragraph, quote, target = 'focus' } = requested
  const selection = reading.selection && { anchor: reading.selection, annotationId: null, parentId: null }
  let base: Target | null | undefined
  if (paragraph !== undefined) {
    const line = paragraphs(text)[paragraph - 1]
    if (!line) throw Error('段落编号超出原文范围。')
    base = { anchor: anchorAt(text, line.start, line.end), annotationId: null, parentId: null }
  } else if (target === 'focus') base = pinned ?? selection ?? forMark(recent(doc))
  else if (target === 'selection') base = selection
  else if (target === 'latest') base = forMark(recent(doc))
  else base = forMark(doc.annotations.find(m => m.id === target))
  if (!base && (target !== 'focus' || !quote)) throw Error('没有可定位的目标，请重新调用 margin_read。')
  if (quote) {
    if (base && base.anchor.quote === quote) return base
    let start = -1
    for (const part of base ? partsOf(base.anchor) : []) {
      const local = part.quote.indexOf(quote)
      if (local < 0) continue
      if (start !== -1 || part.quote.indexOf(quote, local + 1) !== -1) throw Error('选区中有重复引文，请提供段落或更长的原句。')
      start = part.start + local
    }
    const withinBase = start >= 0
    if (!withinBase && paragraph === undefined && target === 'focus') {
      const full = text.indexOf(quote)
      if (full >= 0 && text.indexOf(quote, full + 1) === -1) start = full
    }
    if (start < 0) throw Error('引文不存在或重复，请提供包含上下文的唯一原句、段落或标注 ID。')
    return {
      anchor: anchorAt(text, start, start + quote.length),
      annotationId: withinBase ? base!.annotationId : null, parentId: base?.parentId ?? null,
    }
  }
  if (!base || !matches(text, base.anchor)) throw Error('目标与原文不符。')
  return base
}

export function checkTarget(doc: ReadingFile, target: Target) {
  if (!matches(doc.article.text, target.anchor)) throw Error('选区与原文不符，请重新选择。')
  if (target.parentId) {
    const parent = doc.feedback.find(f => f.id === target.parentId)
    if (!parent || parent.anchor.orphaned || !sameLocation(parent.anchor, target.anchor) || parent.annotationId !== target.annotationId) {
      throw Error('无法确定追问位置。')
    }
  } else if (target.annotationId) {
    const mark = doc.annotations.find(m => m.id === target.annotationId)
    if (!mark || mark.anchor.orphaned || !sameLocation(mark.anchor, target.anchor)) {
      throw Error('标注已更新，请重新选择。')
    }
  }
}

function replyContext(feedback: Feedback[], parentId: string | null) {
  const chain = []
  let id = parentId
  while (id && chain.length < 4) {
    const reply = feedback.find(f => f.id === id)
    if (!reply) break
    chain.unshift({ question: sliceText(reply.question), advice: sliceText(reply.message) })
    id = reply.parentId
  }
  return chain
}

/** Do not put any article bytes into a system prompt. Return data only on request. */
export function readingContext(doc: ReadingFile, options: z.infer<typeof readSchema>, pinned?: Target, task: Task | null = doc.task) {
  const { article, reading, annotations } = doc, start = options.start ?? 0
  const { text } = article
  const current = currentQuestion(task)
  const base = {
    articleId: article.id, title: article.title, length: text.length, unit: 'UTF-16, [start,end)',
    task: { mode: modeLabels[reading.mode], strategy: strategies[reading.mode], goal: reading.goal },
    progress: { position: reading.position, furthest: reading.furthest, percent: Math.round(reading.progress * 100), seconds: reading.seconds },
    annotationCount: annotations.length,
    practice: current && task ? {
      mode: task.mode, submitted: !!task.submittedAt, current: problem(current),
      guidance: '根据当前题目判断困难是否值得停下，只给一条线索，不透露答案或代为排除选项。',
    } : null,
  }
  if (options.view === 'questions') {
    return { ...base, items: current && start === 0 ? [problem(current)] : [], next: null }
  }
  if (options.view === 'article') {
    const end = Math.min(text.length, start + 8000)
    return { ...base, start, text: text.slice(start, end), next: end < text.length ? end : null }
  }
  if (options.view === 'annotations') {
    const items = annotations.slice(start, start + 8).map(m => ({
      ...brief(m), note: m.note, interpretation: m.interpretation,
      review: m.review, vocabulary: m.vocabulary,
    }))
    return { ...base, items, next: start + items.length < annotations.length ? start + items.length : null }
  }
  if (options.view === 'history') {
    return { ...base, recentActions: doc.recentActions.slice(-20),
      feedback: doc.feedback.slice(-6).map(f => ({ id: f.id, question: sliceText(f.question), message: sliceText(f.message) })) }
  }

  const lines = paragraphs(text)
  let focus = pinned
  if (!focus && (reading.selection || (recent(doc) && !recent(doc)!.anchor.orphaned))) focus = targetOf(doc, {})
  const range = focus?.anchor, position = range?.start ?? reading.position
  const end = range?.end ?? position
  const paragraph = paragraphAt(lines, position)
  const related = annotations.filter(m => !m.anchor.orphaned && range && intersects(m.anchor, range))
  const focusedMark = annotations.find(m => m.id === focus?.annotationId)
  const last = recent(doc)
  const sentence = annotations.findLast(m => hasKind(m, 'sentence') && !m.anchor.orphaned)
  return {
    ...base, paragraph: paragraph + 1, paragraphCount: lines.length,
    focus: range ? { start: range.start, end, quote: sliceText(range.quote, 3000), annotationId: focus?.annotationId,
      ...linked(range) } : null,
    ...(range?.fragments ? {
      fragmentContext: end - position <= 3000 ? text.slice(position, end) :
        range.fragments.map(p => text.slice(Math.max(0, p.start - 80), Math.min(p.end + 80, p.start + 240))),
    } : {}),
    focusedAnnotation: focusedMark ? brief(focusedMark) : null,
    before: text.slice(Math.max(0, position - 800), position),
    afterInParagraph: text.slice(end, Math.min(end + 380, lines[paragraphAt(lines, Math.max(0, end - 1))].end)),
    selection: reading.selection ? { start: reading.selection.start, end: reading.selection.end,
      quote: sliceText(reading.selection.quote), ...linked(reading.selection) } : null,
    latest: last ? brief(last) : null, latestSentence: sentence ? brief(sentence) : null,
    overlapping: related.slice(-6).map(brief), discussion: replyContext(doc.feedback, focus?.parentId ?? null),
    actions: doc.recentActions.slice(-6),
  }
}
