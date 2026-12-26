import { now, type ReadingFile } from './model.ts'

/** A visit never starts the clock. Starting and finishing are explicit facts.
 * Runtime intervals, focus, pause and idle confirmations stay out of backups. */
export function started(doc: ReadingFile): ReadingFile {
  if (doc.completion.finishedAt || doc.reading.startedAt) return doc
  return { ...doc, reading: { ...doc.reading, startedAt: now() } }
}

export function completed(doc: ReadingFile): ReadingFile {
  if (doc.completion.finishedAt) return doc
  return { ...doc, completion: { ...doc.completion, finishedAt: now() } }
}

export function reread(doc: ReadingFile): ReadingFile {
  const { completion, reading } = doc
  if (!completion.finishedAt) throw Error('当前阅读尚未完成。')
  const previous = completion.previous ?? []
  if (previous.length >= 500) throw Error('本篇已保存 500 次阅读记录，请先导出备份并另建副本。')
  const record = { startedAt: reading.startedAt ?? null, finishedAt: completion.finishedAt,
    seconds: reading.seconds, self: completion.self }
  return {
    ...doc,
    reading: { ...reading, startedAt: now(), position: 0, progress: 0, furthest: 0, seconds: 0, selection: null },
    completion: { finishedAt: null, self: '', previous: [...previous, record] },
  }
}

export function readingStatus(doc: ReadingFile) {
  const { reading, completion, article } = doc
  const rounds = (completion.previous?.length ?? 0) + Number(!!completion.finishedAt)
  const begun = !!(reading.startedAt || reading.seconds || reading.furthest || reading.progress ||
    reading.bookmark !== undefined || doc.task?.questions.some(q => q.answer || q.unsure || q.evidence.length))
  const status = completion.finishedAt ? '已完成' : begun ? '阅读中' : '未开始'
  // Legacy records may have just a fractional position. It is a lower bound,
  // not proof the reader finished or understood anything.
  const estimate = Math.min(1, Math.max(reading.progress, reading.furthest / article.text.length))
  return { status, estimate, rounds }
}

export function setBookmark(doc: ReadingFile, start?: number): ReadingFile {
  const reading = { ...doc.reading }
  if (start === undefined) delete reading.bookmark
  else {
    reading.bookmark = start
    reading.furthest = Math.max(start, reading.furthest)
  }
  return { ...doc, reading }
}
