import { z } from 'zod'
import { countWords } from './text.ts'
import { readingStatus } from './reading.ts'
import { examLocked } from './questions.ts'
import { idSchema, maxBytes, now, parseFile, readerSchema, sourceSchema, uid, type ReaderData, type ReadingFile, type Source } from './model.ts'

const localRecord = z.strictObject({
  revision: z.int().positive(),
  feedbackVersion: z.int().nonnegative(),
  archived: z.boolean(),
  sessionId: z.string().min(1).max(256).nullable(),
  upgraded: z.literal(true).optional(),
  bindingUnverified: z.literal(true).optional(),
  previousV3: z.string().max(maxBytes + 128).optional(),
  previousFile: z.string().max(maxBytes).optional(), // IndexedDB only, same atomic put
  file: z.unknown().transform(file => parseFile(file)),
})
export type Stored = z.infer<typeof localRecord>
export type Loaded = { record: Stored; recovered?: boolean }
export type Summary = ReturnType<typeof summarize>
export type Catalog = { items: Summary[]; damaged: string[] }
export type Book = ReturnType<typeof publicBook>
export interface Storage {
  ids(): Promise<string[]>
  read(id: string): Promise<Loaded | null>
  previous?(id: string): Promise<unknown>
  /** Atomically read, transform and persist. A thrown error cancels the write. */
  transaction(id: string, change: (current: Stored | null) => Stored): Promise<Stored>
}

export function validateRecord(id: string, raw: unknown) {
  const value = localRecord.parse(raw)
  if (value.file.article.id !== id) throw Error('书库标识不匹配。')
  if ((raw as Stored).file.version !== 4) value.upgraded = true
  return value
}
export function requireRecord(value: Stored | null | undefined) {
  if (!value) throw Error('这篇文章已不可用，请重新打开书库。')
  return value
}

function publicBook(record: Stored, recovered = false) {
  const { file, revision, feedbackVersion } = record
  return { file, revision, feedbackVersion, recovered, ...(record.bindingUnverified ? { bindingUnverified: true } : {}) }
}

function summarize({ record, recovered }: Loaded, isArchived?: (sid: string) => boolean) {
  const { file, archived, revision } = record
  return {
    id: file.article.id, title: file.article.title, updatedAt: file.updatedAt,
    // Original creation, never the group/archive time that bumps updatedAt.
    createdAt: file.article.createdAt, archived,
    revision, recovered: Boolean(recovered), words: countWords(file.article.text),
    bindingUnverified: !!record.bindingUnverified,
    sessionArchived: !record.bindingUnverified && record.sessionId && isArchived ? isArchived(record.sessionId) : undefined,
    count: file.annotations.length, progress: file.reading.progress, seconds: file.reading.seconds,
    ...readingStatus(file), source: file.source, strict: examLocked(file.task),
    finished: !!file.completion.finishedAt, questions: file.task?.questions.length ?? 0,
    upgraded: !!record.upgraded,
    answered: file.task?.questions.filter(q => q.answer !== null).length ?? 0,
  }
}

export const conflictMessage = '这篇文章在别处有更新，已保留本次修改。请先另存副本或导出备份。'
export function checkRevision(record: Stored, expected: number) {
  if (record.revision !== expected) throw Error(conflictMessage)
}

export class Library {
  readonly storage: Storage
  constructor(storage: Storage) { this.storage = storage }

  async list(isArchived?: (sid: string) => boolean): Promise<Catalog> {
    const items: Summary[] = [], damaged: string[] = []
    for (const id of await this.storage.ids()) {
      try {
        const entry = await this.storage.read(id)
        if (entry) items.push(summarize(entry, isArchived))
      } catch { damaged.push(id) }
    }
    return { items: items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), damaged }
  }

  async open(id: string): Promise<Book> {
    const loaded = await this.storage.read(idSchema.parse(id))
    return publicBook(requireRecord(loaded?.record), loaded?.recovered)
  }

  async previous(id: string) {
    const raw = await this.storage.previous?.(idSchema.parse(id))
    if (!raw || typeof raw !== 'object' || !('version' in raw) || (raw.version !== 1 && raw.version !== 2 && raw.version !== 3) ||
      parseFile(raw).article.id !== id) throw Error('未能核对升级前的记录，请使用原有备份。')
    return JSON.stringify(raw)
  }

  async create(input: ReadingFile, archived = false): Promise<Book> {
    const doc = parseFile(input)
    // An import never overwrites an existing article or reuses its Agent session.
    const ids = await this.storage.ids()
    if (ids.includes(doc.article.id)) {
      // Provenance is used only for encounter statistics. It is never a
      // lookup key for opening an article, saving a record or binding a chat.
      doc.article.copyOf ??= doc.article.id
      doc.article.id = uid()
    }
    const saved = await this.storage.transaction(doc.article.id, current => {
      if (current) throw Error('文章标识已存在，请重试导入。')
      return { file: doc, archived, revision: 1, feedbackVersion: 0, sessionId: null }
    })
    return publicBook(saved)
  }

  async save(id: string, expected: number, update: ReaderData) {
    const data = readerSchema.parse(update)
    const saved = await this.storage.transaction(idSchema.parse(id), old => {
      const current = requireRecord(old)
      checkRevision(current, expected)
      if (current.archived) throw Error('文章已归档，请先恢复。')
      if (examLocked(current.file.task) && data.task?.mode !== 'strict') throw Error('严格考试请先交卷。')
      // Browser edits never replace server-owned feedback, the original, or a session binding.
      const file = parseFile({ ...current.file, ...data })
      return { ...current, revision: current.revision + 1, file }
    })
    return { revision: saved.revision }
  }

  async organize(id: string, expected: number, input: Source) {
    const source = sourceSchema.parse(input)
    await this.storage.transaction(idSchema.parse(id), old => {
      const current = requireRecord(old)
      checkRevision(current, expected)
      return { ...current, revision: current.revision + 1, file: { ...current.file, source, updatedAt: now() } }
    })
  }

  async archive(id: string, expected: number, archived: boolean) {
    const result = await this.storage.transaction(idSchema.parse(id), old => {
      const current = requireRecord(old)
      checkRevision(current, expected)
      return { ...current, archived, revision: current.revision + 1, file: { ...current.file, updatedAt: now() } }
    })
    return result.revision
  }
}
