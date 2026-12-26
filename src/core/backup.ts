import { z } from 'zod'
import { now, parseFile, type ReadingFile } from './model.ts'
import type { ReaderPort } from './port.ts'

export const libraryBytes = 64 * 1024 * 1024
export const envelope = z.strictObject({
  format: z.literal('margin-library'), version: z.literal(1), createdAt: z.iso.datetime(),
  entries: z.array(z.strictObject({ archived: z.boolean(), file: z.unknown() })).min(1),
})
type Entry = { archived: boolean; file: ReadingFile }
export type Backup = Omit<z.infer<typeof envelope>, 'entries'> & { entries: Entry[] }

function checkSize(bytes: number) {
  if (bytes > libraryBytes) throw Error('整库备份超过 64 MB，请改用单篇备份。')
}
export function parseBackup(input: unknown): Backup {
  const result = envelope.safeParse(input)
  if (!result.success) throw Error('书库备份格式或版本无效，请检查文件。')
  const ids = new Set<string>()
  const entries = result.data.entries.map(({ archived, file }, index) => {
    try {
      const doc = parseFile(file)
      if (ids.has(doc.article.id)) throw Error('备份内的文章 ID 重复。')
      ids.add(doc.article.id)
      return { archived, file: doc }
    } catch (error) {
      throw Error('书库第 ' + (index + 1) + ' 篇无效。' + (error instanceof Error ? error.message : ''))
    }
  })
  const backup = { ...result.data, entries }
  checkSize(new TextEncoder().encode(JSON.stringify(backup)).length)
  return backup
}

// No public backup includes private session IDs, revisions, host configuration
// or unresolved emergency drafts. Never claim success for an incomplete shelf.
export async function backupShelf(port: ReaderPort): Promise<Backup> {
  const { items, damaged } = await port.list()
  if (damaged.length) throw Error('有文章无法读取，请先恢复或逐篇导出可用文章。')
  if (!items.length) throw Error('书库中还没有文章。')
  const entries: Entry[] = []
  const encoder = new TextEncoder()
  let bytes = 0
  for (const item of items) {
    const book = await port.open(item.id)
    if (book.revision !== item.revision) throw Error('备份期间书库有修改，请稍后再试。')
    const entry = { archived: item.archived, file: book.file }
    bytes += encoder.encode(JSON.stringify(entry)).length
    checkSize(bytes)
    entries.push(entry)
  }
  return parseBackup({ format: 'margin-library', version: 1, createdAt: now(), entries })
}

export async function restoreShelf(port: ReaderPort, input: unknown) {
  const { entries } = parseBackup(input)
  // Validate the whole envelope before the first write. A storage failure is
  // recoverable without deleting successful imports or replacing local items.
  let imported = 0
  for (const entry of entries) {
    try {
      await port.create(entry.file, entry.archived)
      imported++
    } catch (e) {
      throw Error('已确认恢复 ' + imported + ' / ' + entries.length + ' 篇，在「' + entry.file.article.title +
        '」处中断。请先核对书库，重复导入会新建副本。' + (e instanceof Error ? e.message : ''))
    }
  }
  return imported
}
