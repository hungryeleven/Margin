// The DSH host serves the full offline list from the package's resources/
// directory. Nothing is opened until the first definition request, reads are
// positional, and a missing or damaged file answers nulls instead of failing.
import { open, type FileHandle } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { EcdictIndex, ecdictKey, type EcdictCodec, type EcdictSource } from '../core/ecdict.ts'
import type { OfflineDefinition, ReaderPort } from '../core/port.ts'

const inflate = promisify(gunzip)
/** Resolved from dist/host.js, so it survives packing and relocation of the package. */
export const dictionaryPath = fileURLToPath(new URL(
  import.meta.url.endsWith('/dictionary.ts') ? '../../resources/dictionary/ecdict-full.bin' : '../resources/dictionary/ecdict-full.bin',
  import.meta.url))
export const maxDefineWords = 500
export const maxDefineLength = 120

export const dictionaryCodec: EcdictCodec = { decompress: async bytes => new Uint8Array(await inflate(bytes)) }

/** Positional reads of one file. The size is known up front; the handle opens on the first read. */
export function fileSource(path: string): EcdictSource {
  let handle: Promise<FileHandle> | undefined
  const size = statSync(path).size
  return {
    size: () => size,
    read: async (start, end) => {
      handle ??= open(path, 'r')
      const file = await handle
      const buffer = new Uint8Array(end - start)
      let filled = 0
      while (filled < buffer.length) {
        const { bytesRead } = await file.read(buffer, filled, buffer.length - filled, start + filled)
        if (!bytesRead) break
        filled += bytesRead
      }
      return buffer.subarray(0, filled)
    },
  }
}

export async function openDictionary(path = dictionaryPath) {
  return EcdictIndex.open(fileSource(path), dictionaryCodec)
}

/** Results carry the `ecdict` source marker; the position of every input word is preserved. */
export function dictionaryHandler(index: EcdictIndex) {
  return async (words: readonly string[]): Promise<(OfflineDefinition | null)[]> => {
    const found = await index.lookupMany(words)
    return found.map(entry => entry && { ...entry, source: 'ecdict' as const })
  }
}

/** Lazily opens the list on first use. Any failure is reported once and yields nulls. */
export function hostDefine(path = dictionaryPath): NonNullable<ReaderPort['define']> {
  let index: Promise<EcdictIndex> | undefined
  // A missing file throws synchronously in statSync; the promise keeps every failure on one path.
  const load = () => index ??= Promise.resolve().then(() => openDictionary(path)).catch(error => {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    console.warn('[margin] 离线词典不可用：' + (code === 'ENOENT' ? '包内缺少 resources/dictionary/ecdict-full.bin' : error instanceof Error ? error.message : String(error)))
    throw error
  })
  return async (words, signal) => {
    // Non-strings and positions past the bound answer null; every input keeps its slot.
    const list = Array.isArray(words) ? words.map(w => typeof w === 'string' ? w : '') : []
    if (!list.length) return []
    let ready: EcdictIndex
    try { ready = await load() } catch { return list.map(() => null) }
    if (signal?.aborted) return list.map(() => null)
    // The reader sends one or two words; bound what a single request can cost.
    const found = await ready.lookupMany(list.slice(0, maxDefineWords).map(w => ecdictKey(w.slice(0, maxDefineLength))))
    return list.map((word, i) => (word && found[i] && { ...found[i]!, source: 'ecdict' as const }) || null)
  }
}
