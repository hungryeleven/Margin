import { mkdir, open, readFile, readdir, rename, unlink, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { idSchema, uid } from '../core/model.ts'
import { validateRecord, type Storage, type Loaded, type Stored } from '../core/library.ts'

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code
}

async function atomicWrite(path: string, content: string) {
  const tmp = path + '.' + uid() + '.tmp'
  const file = await open(tmp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content, 'utf8')
      await file.sync()
    } finally { await file.close() }
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

export function dataDirectory() {
  return process.env.MARGIN_LIBRARY_DIR || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'margin', 'library')
}

export class DiskStore implements Storage {
  readonly directory: string
  constructor(directory = dataDirectory()) { this.directory = directory }

  private path(id: string) { return join(this.directory, idSchema.parse(id) + '.json') }

  async ids() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const files = await readdir(this.directory)
    return [...new Set(files.filter(name => /\.json(?:\.bak)?$/.test(name))
      .map(name => name.split('.')[0]).filter(id => idSchema.safeParse(id).success))]
  }

  // Keep the original bytes alongside the validated record only while a
  // transaction is open. The backup must match what the revision check read.
  private async readOriginal(id: string) {
    const path = this.path(id)
    const load = async (file: string) => {
      const source = await readFile(file, 'utf8')
      const raw = JSON.parse(source)
      const record = validateRecord(id, raw)
      return { record, source, version: raw.file.version as number, recovered: false }
    }
    try { return await load(path) }
    catch (error) {
      try {
        // A previous version might predate muting, unlinking or a strict exam.
        // The old ID stays available for recovery, never as fresh permission.
        const backup = await load(path + '.bak')
        backup.record.bindingUnverified = true
        return { ...backup, recovered: true }
      }
      catch (backupError) {
        if (hasCode(error, 'ENOENT') && hasCode(backupError, 'ENOENT')) return null
        throw Error('文章和上次备份均无法读取。文件已保留，请从 JSON 备份导入。')
      }
    }
  }

  async read(id: string): Promise<Loaded | null> {
    const entry = await this.readOriginal(id)
    if (!entry) return null
    return { record: entry.record, ...(entry.recovered ? { recovered: true } : {}) }
  }

  async previous(id: string) {
    const path = this.path(id)
    const old = await this.readOriginal(id)
    if (!old?.record.upgraded) return
    if (old.version < 4) return JSON.parse(old.source).file
    const snapshot = await readFile(path + '.pre-v4', 'utf8').catch(error => {
      if (!hasCode(error, 'ENOENT')) throw error
      return readFile(path + '.pre-v3', 'utf8')
    })
    const archived = JSON.parse(snapshot)
    validateRecord(id, archived)
    return archived.file
  }

  async transaction(id: string, change: (old: Stored | null) => Stored) {
    const path = this.path(id), lock = path + '.lock'
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    // DSH Web and Desktop may share a home. A lock covers the revision check AND rename.
    const deadline = Date.now() + 5000
    for (;;) {
      try {
        const handle = await open(lock, 'wx', 0o600)
        await handle.close()
        break
      } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error
        const info = await stat(lock).catch(() => null)
        if (info && Date.now() - info.mtimeMs > 120_000) {
          // Retain an abandoned lock for diagnosis instead of touching a data file.
          await rename(lock, lock + '.' + uid() + '.stale').catch(() => {})
        }
        if (Date.now() > deadline) throw Error('书库忙，请稍后再试。')
        await delay(20)
      }
    }
    try {
      const old = await this.readOriginal(id)
      const next = validateRecord(id, change(old?.record ?? null))
      if (old && old.version < 4) {
        const prior = path + (old.version === 3 ? '.pre-v4' : '.pre-v3')
        const existing = await readFile(prior, 'utf8').catch(error => { if (!hasCode(error, 'ENOENT')) throw error })
        if (existing === undefined) await atomicWrite(prior, old.source)
        // A second upgrade following a rollback may contain new work. Preserve
        // the first immutable snapshot and keep the changed version separately.
        else if (existing !== old.source) await atomicWrite(prior + '.' + uid(), old.source)
      }
      if (old?.recovered) {
        // Preserve unreadable bytes even if the next rename fails.
        try { await rename(path, path + '.' + uid() + '.damaged') }
        catch (error) { if (!hasCode(error, 'ENOENT')) throw error }
      } else if (old) {
        await atomicWrite(path + '.bak', old.source)
      }
      await atomicWrite(path, JSON.stringify(next))
      return next
    } finally { await unlink(lock).catch(() => {}) }
  }
}
