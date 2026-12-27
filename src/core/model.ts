import { z } from 'zod'
import { changeLabel, contentKind, hasStudyData, kindsOf, labeled, marksAt, reconcileLegacy, type LabelAction } from './marks.ts'
import { joinAnchors, matches, maxFragments, paragraphs, partsOf, reanchor, validShape, type Anchor } from './text.ts'
import { checkQuestions, choices, currentQuestion, maxEvidence, maxQuestions } from './questions.ts'

export const kinds = ['word', 'sentence', 'key', 'phrase', 'doubt', 'note'] as const
export type Kind = typeof kinds[number]
export const labels: Record<Kind, string> = {
  word: '生词', sentence: '难句', key: '关键句', phrase: '搭配', doubt: '存疑', note: '备注',
}
export const modes = ['extensive', 'intensive'] as const
export type ReadingMode = typeof modes[number]
export const modeLabels = { extensive: '泛读', intensive: '精读' }
// Preserve the original v4 field through saves and export until the reader
// explicitly chooses a reading style. Task permissions never depend on it.
const storedModes = [...modes, 'exam', 'training', 'review'] as const
export function readingMode(stored: Reading['mode']): ReadingMode {
  return stored === 'intensive' ? 'intensive' : 'extensive'
}
export const decisions = ['skip', 'tone', 'infer', 'focus', 'reply'] as const
export const decisionLabels = { skip: '可以略过', tone: '抓住语气', infer: '试着推断', focus: '值得细读', reply: '伴读提示' }
export const maxChars = 500_000
// v0.1 accepted 8 MiB. Leave room to materialize the v3 fields and record
// subsequent progress even for a completely full v1/v2 document.
export const maxBytes = 9 * 1024 * 1024
export const maxMarks = 3000
export const maxFeedback = 1500
export const reviewKinds = ['quick', 'personal', 'check'] as const
export const reviewLabels = { quick: '快速总结', personal: '个性化复盘', check: '检查我的总结' }

const stamp = z.iso.datetime()
export const idSchema = z.uuid().lowercase()
const offset = z.int().min(0).max(maxChars)
const spanSchema = z.strictObject({
  start: offset, end: offset, quote: z.string().min(1).max(maxChars).regex(/\S/u),
  prefix: z.string().max(40), suffix: z.string().max(40),
})
export const anchorSchema = spanSchema.extend({
  quote: z.string().min(1).max(maxChars + 3 * maxFragments).regex(/\S/u),
  fragments: z.array(spanSchema).min(2).max(maxFragments).optional(),
  orphaned: z.literal(true).optional(),
})
const content = z.enum(['word', 'phrase', 'sentence'])
export const markSchema = z.strictObject({
  id: idSchema, type: z.enum(kinds), anchor: anchorSchema,
  note: z.string().max(4000), interpretation: z.string().max(4000),
  also: z.array(z.enum(kinds)).min(1).max(kinds.length - 1).optional(),
  guess: content.optional(), choice: content.optional(), retained: z.literal(true).optional(),
  review: z.boolean().optional(),
  vocabulary: z.strictObject({
    lemma: z.string().max(120), gloss: z.string().max(600), lookedUpAt: stamp.optional(),
  }).optional(),
  resolved: z.boolean(), createdAt: stamp, updatedAt: stamp,
})
export const feedbackSchema = z.strictObject({
  id: idSchema, anchor: anchorSchema, annotationId: idSchema.nullable(),
  turnId: idSchema.optional(), wordIds: z.array(idSchema).min(1).max(6).optional(),
  parentId: idSchema.nullable(), kind: z.enum(['hint', 'comment', 'highlight']),
  decision: z.enum(decisions), question: z.string().max(2000), message: z.string().max(8000).regex(/\S/u),
  source: z.enum(['tool', 'assistant']), createdAt: stamp,
})
const actionSchema = z.strictObject({
  type: z.enum(['create', 'annotate', 'edit', 'delete', 'resolve', 'reopen', 'undo', 'redo', 'revise', 'reattach']),
  annotationId: idSchema.nullable(), at: stamp,
})
const placeSchema = z.strictObject({ position: offset, progress: z.number().min(0).max(1) })
const letter = z.string().regex(/^[A-H]$/)
const questionSchema = z.strictObject({
  id: idSchema, number: z.int().min(1).max(9999), stem: z.string().max(3000).regex(/\S/u),
  options: z.array(z.strictObject({ label: letter, text: z.string().max(1500).regex(/\S/u) })).max(8),
  answer: letter.nullable(), unsure: z.boolean(), start: placeSchema.nullable(), last: placeSchema.nullable(),
  evidence: z.array(anchorSchema).max(maxEvidence),
})
export const taskSchema = z.strictObject({
  mode: z.enum(['training', 'strict']), submittedAt: stamp.nullable(),
  currentId: idSchema, pinned: z.boolean(), questions: z.array(questionSchema).min(1).max(maxQuestions),
})
const selfSummary = z.string().max(4000)
const name = z.string().min(1).max(60).regex(/\S/u).refine(v => v === v.trim() && !/[\n\r\t/\\>→,，]/u.test(v))
export const sourceSchema = z.strictObject({
  path: z.array(name).max(8), tags: z.array(name).max(24).refine(tags => new Set(tags).size === tags.length),
})
export type Source = z.infer<typeof sourceSchema>
const earlierReading = z.strictObject({
  startedAt: stamp.nullable(), finishedAt: stamp, seconds: z.int().min(0), self: selfSummary,
})
export const reviewSchema = z.strictObject({
  id: idSchema, kind: z.enum(reviewKinds), self: selfSummary, message: z.string().max(8000).regex(/\S/u),
  createdAt: stamp, coverage: z.enum(['complete', 'partial']), source: z.enum(['tool', 'assistant']),
  seconds: z.int().min(0), progress: z.number().min(0).max(1),
})
const legacyReader = z.strictObject({
  reading: z.strictObject({
    position: offset, progress: z.number().min(0).max(1), furthest: offset,
    seconds: z.int().min(0), mode: z.enum(storedModes), goal: z.string().max(600),
    assistance: z.enum(['passive', 'silent']), selection: anchorSchema.nullable(),
    lastAnnotationId: idSchema.nullable(),
  }),
  annotations: z.array(markSchema).max(maxMarks),
  recentActions: z.array(actionSchema).max(60),
  updatedAt: stamp,
})

export const readerSchema = legacyReader.extend({
  reading: legacyReader.shape.reading.extend({ startedAt: stamp.optional(), bookmark: offset.optional() }),
  source: sourceSchema.optional(),
  task: taskSchema.nullable(),
  completion: z.strictObject({ finishedAt: stamp.nullable(), self: selfSummary, previous: z.array(earlierReading).max(500).optional() }),
})
export const fileSchema = readerSchema.extend({
  format: z.literal('margin'), version: z.literal(4),
  article: z.strictObject({
    id: idSchema, title: z.string().min(1).max(180).regex(/\S/u), text: z.string().max(maxChars).regex(/\S/u),
    createdAt: stamp, revisionOf: idSchema.nullable(), copyOf: idSchema.optional(),
  }),
  feedback: z.array(feedbackSchema).max(maxFeedback),
  reviews: z.array(reviewSchema).max(100),
})

export type Question = z.infer<typeof questionSchema>
export type Task = z.infer<typeof taskSchema>
export type Review = z.infer<typeof reviewSchema>
export type ReviewKind = Review['kind']
export type ReadingFile = z.infer<typeof fileSchema>
export type ReaderData = z.infer<typeof readerSchema>
export type Mark = z.infer<typeof markSchema>
export type Feedback = z.infer<typeof feedbackSchema>
export type Reading = ReadingFile['reading']
export type Action = ReadingFile['recentActions'][number]['type']

export function now() { return new Date().toISOString() }
export function uid() { return crypto.randomUUID() }

export function parseFile(input: unknown): ReadingFile {
  const original = input && typeof input === 'object' && 'version' in input ? input : null
  const legacy = original?.version === 1 || original?.version === 2
  if (legacy) {
    if ('task' in original || 'reviews' in original || 'completion' in original || 'source' in original) throw Error('备份字段与版本不符。')
    input = { ...original, version: 4, task: null, completion: { finishedAt: null, self: '' }, reviews: [] }
  } else if (original?.version === 3) {
    input = { ...original, version: 4 }
  } else if (original && original.version !== 4) {
    throw Error('无法读取此版本的 Margin 备份，请检查版本或升级后再试。')
  }
  const result = fileSchema.safeParse(input)
  if (!result.success) {
    const field = result.error.issues[0].path.join('.') || '文件'
    throw Error('无效的 Margin 数据，请检查 ' + field + '。')
  }
  const doc = result.data
  if (legacy && (doc.article.copyOf || doc.reading.startedAt || doc.reading.bookmark !== undefined ||
    doc.annotations.some(m => m.vocabulary || m.review !== undefined))) throw Error('标注或阅读记录字段与版本不符。')
  if (legacy && doc.feedback.some(f => f.turnId)) throw Error('批注字段与版本不符。')
  if (original?.version === 1 && (doc.reading.selection?.fragments || doc.annotations.some(m => m.anchor.fragments) ||
      doc.feedback.some(m => m.anchor.fragments))) throw Error('联合选区需要使用 Margin 数据版本 2。')
  const { text } = doc.article
  const { position, furthest, selection, lastAnnotationId } = doc.reading
  const bookmark = doc.reading.bookmark
  if (position > text.length || furthest > text.length || (selection && !matches(text, selection)) ||
      (bookmark !== undefined && (bookmark >= text.length || !paragraphs(text).some(p => p.start === bookmark)))) {
    throw Error('阅读位置或选区与原文不符。')
  }
  const ids = new Set<string>()
  function unique(id: string) {
    if (ids.has(id)) throw Error('标注、批注、总结或题目 ID 重复。')
    ids.add(id)
  }
  function checkAnchor(a: Anchor) {
    if (a.orphaned ? !validShape(a) : !matches(text, a)) {
      throw Error('引文与原文不一致，已停止导入。请在旧版中用「修订原文」生成新版。')
    }
  }
  for (const m of doc.annotations) {
    unique(m.id); checkAnchor(m.anchor)
    if (original?.version !== 4 && (m.also || m.retained || m.guess || m.choice)) throw Error('组合标注与版本不符。')
    const tags = kindsOf(m)
    if (tags.length !== new Set(tags).size || (m.retained && m.also)) throw Error('组合标注的标签重复或无效。')
  }
  if (lastAnnotationId && !ids.has(lastAnnotationId)) throw Error('最近标注不存在。')
  const replies = new Set<string>()
  for (const note of doc.feedback) {
    unique(note.id)
    if (note.wordIds && (original?.version !== 4 || new Set(note.wordIds).size !== note.wordIds.length))
      throw Error('批注的词条关联无效。')
    checkAnchor(note.anchor)
    if (note.parentId && !replies.has(note.parentId)) throw Error('批注的追问关系无效。')
    replies.add(note.id)
  }
  if (doc.task) {
    const { questions, mode, submittedAt } = doc.task
    checkQuestions(questions)
    if (!currentQuestion(doc.task)?.start) throw Error('当前题目或阅读起点无效。')
    if (mode !== 'strict' && submittedAt) throw Error('训练题的交卷状态无效。')
    for (const q of questions) {
      unique(q.id)
      if (q.answer && !choices(q).some(o => o.label === q.answer)) throw Error('所选答案不存在。')
      for (const place of [q.start, q.last]) {
        if (place && place.position > text.length) throw Error('题目阅读位置超出原文。')
      }
      q.evidence.forEach(checkAnchor)
    }
  }
  for (const review of doc.reviews) {
    unique(review.id)
    if (review.kind === 'check' && !review.self.trim()) throw Error('缺少要检查的个人总结。')
  }
  // A collision creates a fixed-size copyOf field (UUID plus JSON syntax).
  // It must not make an otherwise valid, full-size backup impossible to copy.
  const copyBytes = doc.article.copyOf ? ',"copyOf":""'.length + doc.article.copyOf.length : 0
  if (new TextEncoder().encode(JSON.stringify(doc)).length > maxBytes + copyBytes) {
    throw Error('本篇数据超过 9 MiB。请撤销过大的改动或缩短内容后重试。超限的应急导出不能直接导入。')
  }
  if (original?.version !== 4) reconcileLegacy(doc)
  return doc
}

export function importJSON(source: string): ReadingFile {
  let raw: unknown
  try { raw = JSON.parse(source.replace(/^\uFEFF/, '')) }
  catch { throw Error('JSON 格式不完整，原有书库未改变。') }
  return parseFile(raw)
}

export function createFile(title: string, text: string, mode: Reading['mode'] = 'extensive', goal = ''): ReadingFile {
  if (!text.trim()) throw Error('请先输入英文正文。')
  if (text.length > maxChars) throw Error('正文过长，请按每篇 50 万字符以内分篇阅读。')
  const date = now()
  return parseFile({
    format: 'margin', version: 4, task: null, completion: { finishedAt: null, self: '' }, reviews: [],
    article: { id: uid(), title: title.trim() || text.trim().split(/[\r\n]/)[0].slice(0, 64), text, revisionOf: null, createdAt: date },
    updatedAt: date,
    reading: { position: 0, progress: 0, furthest: 0, seconds: 0, mode, goal: goal.trim(),
      assistance: 'passive', selection: null, lastAnnotationId: null },
    annotations: [], recentActions: [{ type: 'create', annotationId: null, at: date }], feedback: [],
  })
}

export function editable(doc: ReadingFile): ReaderData {
  const { annotations, reading, recentActions, updatedAt, task, completion, source } = doc
  return { annotations, reading, recentActions, updatedAt, task, completion, ...(source ? { source } : {}) }
}

export function recent(doc: ReadingFile): Mark | undefined {
  return doc.annotations.find(m => m.id === doc.reading.lastAnnotationId)
}

function record(doc: ReadingFile, type: Action, id: string | null, annotations: Mark[], last: string | null): ReadingFile {
  const at = now()
  const selection = type === 'annotate' || type === 'reattach' ? null : doc.reading.selection
  return {
    ...doc, updatedAt: at, annotations, reading: { ...doc.reading, selection, lastAnnotationId: last },
    recentActions: [...doc.recentActions.slice(-59), { type, annotationId: id, at }],
  }
}

export function annotate(doc: ReadingFile, anchor: Anchor, type: Kind, note = '', interpretation = '') {
  if (!matches(doc.article.text, anchor) || !anchor.quote.trim()) throw Error('请重新选择原文。')
  if (doc.annotations.length >= maxMarks) throw Error('单篇最多支持 3000 条标注。')
  const at = now()
  const item: Mark = { id: uid(), type, anchor, note, interpretation, resolved: false, createdAt: at, updatedAt: at }
  return record(doc, 'annotate', item.id, [...doc.annotations, item], item.id)
}

// All reader label actions go through this identity check. Imports and sample
// fixtures can still represent separate conflicting records at one location.
export function toggleMark(doc: ReadingFile, anchor: Anchor, action: LabelAction, targetId?: string): ReadingFile {
  if (!matches(doc.article.text, anchor)) throw Error('请重新选择原文。')
  const group = marksAt(doc.annotations, anchor)
  if (group.length > 1 && !targetId) throw Error('这里有多条旧记录，请先选择要修改的一条。')
  const old = targetId ? group.find(m => m.id === targetId) : group[0]
  if (targetId && !old) throw Error('标注已变动，请重新选择。')
  if (!old && action === 'clear') return doc
  if (!old && doc.annotations.length >= maxMarks) throw Error('单篇最多支持 3000 条标注。')
  const at = now()
  const item = changeLabel(old ?? { id: uid(), anchor, type: 'note', retained: true, resolved: false,
    note: '', interpretation: '', updatedAt: at, createdAt: at }, action)
  item.updatedAt = at
  if (item.retained && !hasStudyData(doc, item)) {
    const next = removeMark(doc, item.id)
    next.reading.selection = null
    return next
  }
  const list = old ? doc.annotations.map(m => m.id === old.id ? item : m) : [...doc.annotations, item]
  return record(doc, 'annotate', item.id, list, item.id)
}

export function editMark(doc: ReadingFile, id: string, patch: Partial<Pick<Mark, 'type' | 'note' | 'interpretation' | 'resolved' | 'anchor' | 'vocabulary' | 'review'>>) {
  if (patch.anchor && !matches(doc.article.text, patch.anchor)) throw Error('新位置与原文不符。')
  const updatedAt = now()
  const changed = patch.resolved !== undefined && doc.annotations.find(m => m.id === id)?.resolved !== patch.resolved
  const action = patch.anchor ? 'reattach' : !changed ? 'edit' : patch.resolved ? 'resolve' : 'reopen'
  const items = doc.annotations.map(m => {
    if (m.id !== id) return m
    if (patch.anchor && !m.anchor.orphaned && marksAt(doc.annotations, patch.anchor).some(other => other.id !== id))
      throw Error('目标位置已有标注，请在原处调整标签。')
    let result = { ...m, ...patch, updatedAt }
    if (patch.type && patch.type !== m.type) {
      result = labeled(result, [patch.type, ...(m.also ?? [])])
      if (contentKind(patch.type)) result.choice = patch.type
    }
    return result
  })
  return record(doc, action, id, items, doc.reading.lastAnnotationId)
}

export function removeMark(doc: ReadingFile, id: string) {
  const items = doc.annotations.filter(m => m.id !== id)
  return record(doc, 'delete', id, items, doc.reading.lastAnnotationId === id ? items.at(-1)?.id ?? null : doc.reading.lastAnnotationId)
}

export type HistoryStep = Pick<ReadingFile, 'annotations'> & { last: string | null }
export function snapshot(doc: ReadingFile): HistoryStep {
  return { annotations: doc.annotations, last: doc.reading.lastAnnotationId }
}
export function restoreStep(doc: ReadingFile, step: HistoryStep, action: 'undo' | 'redo') {
  return record(doc, action, step.last, step.annotations, step.last)
}

export function newEdition(doc: ReadingFile, title: string, text: string): ReadingFile {
  const next = createFile(title, text, doc.reading.mode, doc.reading.goal)
  if (doc.source) next.source = doc.source
  next.article.revisionOf = doc.article.id
  // Co-located marks may move together. Distinct old occurrences must never collapse into one.
  const bySource = new Map<string, Anchor>()
  const occupied = new Map<string, string>()
  const ambiguous = new Set<string>()
  const key = (a: Anchor) => a.start + ':' + a.end
  const evidence = doc.task?.questions.flatMap(q => q.evidence) ?? []
  for (const anchor of [...doc.annotations.map(m => m.anchor), ...doc.feedback.map(f => f.anchor), ...evidence]) {
    if (anchor.orphaned) continue
    for (const part of partsOf(anchor)) {
      if (bySource.has(key(part))) continue
      const result = reanchor(doc.article.text, text, part)
      bySource.set(key(part), result)
      if (result.orphaned) continue
      const other = occupied.get(key(result))
      if (other) { ambiguous.add(other); ambiguous.add(key(part)) }
      occupied.set(key(result), key(part))
    }
  }
  const move = <T extends { anchor: Anchor }>(item: T) => {
    if (item.anchor.orphaned) return item
    const original = partsOf(item.anchor)
    const moved = original.map(p => bySource.get(key(p))!)
    // Keep the whole expression for review if even one occurrence is uncertain or out of order.
    const lost = moved.some((p, i) => p.orphaned || ambiguous.has(key(original[i])) || (i && moved[i - 1].end >= p.start))
    const anchor = lost ? { ...item.anchor, orphaned: true as const } : joinAnchors(text, moved)
    return { ...item, anchor }
  }
  next.feedback = doc.feedback.map(move)
  if (doc.task) {
    next.task = { ...doc.task, submittedAt: null, questions: doc.task.questions.map(q => ({
      ...q, start: q.id === doc.task!.currentId ? { position: 0, progress: 0 } : null,
      last: null, evidence: q.evidence.map(anchor => move({ anchor }).anchor),
    })) }
  }
  // Summaries describe the previous full text. Keep them with the original,
  // and carry the reader's own draft forward for revision.
  next.completion.self = doc.completion.self
  next.reading.assistance = doc.reading.assistance
  const moved = doc.annotations.map(move)
  return parseFile(record(next, 'revise', null, moved, doc.reading.lastAnnotationId))
}
