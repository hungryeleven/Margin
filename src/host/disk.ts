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

  async read(id: string): Promise<Loaded | null> {
    const path = this.path(id)
    const load = async (file: string) => validateRecord(id, JSON.parse(await readFile(file, 'utf8')))
    try { return { record: await load(path) } }
    catch (error) {
      try {
        // A previous version might predate muting, unlinking or a strict exam.
        // The old ID stays available for recovery, never as fresh permission.
        const record = await load(path + '.bak')
        record.bindingUnverified = true
        return { record, recovered: true }
      }
      catch (backupError) {
        if (hasCode(error, 'ENOENT') && hasCode(backupError, 'ENOENT')) return null
        throw Error('文章和上次备份均无法读取。文件已保留，请从 JSON 备份导入。')
      }
    }
  }

  async previous(id: string) {
    const path = this.path(id)
    const old = await this.read(id)
    if (!old?.record.upgraded) return
    const source = path + (old.recovered ? '.bak' : '')
    const raw = JSON.parse(await readFile(source, 'utf8'))
    if (raw.file.version < 3) return raw.file
    const archived = JSON.parse(await readFile(path + '.pre-v3', 'utf8'))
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
      const old = await this.read(id)
      const next = validateRecord(id, change(old?.record ?? null))
      if (old?.record.upgraded) {
        const prior = path + '.pre-v3'
        // Preserve private bindings for a rollback, outside the rotating .bak.
        // Never overwrite the first snapshot, even after repeated upgrades.
        if (!await stat(prior).catch(error => { if (!hasCode(error, 'ENOENT')) throw error })) {
          const source = await readFile(path + (old.recovered ? '.bak' : ''), 'utf8')
          if (JSON.parse(source).file.version < 3) await atomicWrite(prior, source)
        }
      }
      if (old?.recovered) {
        // Preserve unreadable bytes even if the next rename fails.
        try { await rename(path, path + '.' + uid() + '.damaged') }
        catch (error) { if (!hasCode(error, 'ENOENT')) throw error }
      } else if (old) {
        await atomicWrite(path + '.bak', JSON.stringify(old.record))
      }
      await atomicWrite(path, JSON.stringify(next))
      return next
    } finally { await unlink(lock).catch(() => {}) }
  }
}
