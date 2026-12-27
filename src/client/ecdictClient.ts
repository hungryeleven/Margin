// The standalone page carries the light list inside its own script. The bytes
// are decoded and indexed on the first definition request, so a cold start
// never touches them. Decompression uses the browser's built-in gzip stream.
import encoded from '../../resources/dictionary/ecdict-light.bin'
import { EcdictIndex, ecdictKey, memorySource, type EcdictCodec } from '../core/ecdict.ts'
import type { ReaderPort } from '../core/port.ts'

const maxDefineWords = 500
const maxDefineLength = 120

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export const browserCodec: EcdictCodec = { decompress: async bytes => {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持离线词典解压。')
  const stream = new DecompressionStream('gzip')
  const writer = stream.writable.getWriter()
  // Reading starts first so the transform can pull while the chunk is written.
  const plain = new Response(stream.readable).arrayBuffer().then(buffer => new Uint8Array(buffer))
  await writer.write(new Uint8Array(bytes)).catch(() => undefined)
  await writer.close().catch(() => undefined)
  return plain
} }

/** Answers the same shape as the host's `define`: one result per input word, `null` when unknown. */
export function embeddedDefine(data: string = encoded): NonNullable<ReaderPort['define']> {
  let index: Promise<EcdictIndex | undefined> | undefined
  const load = () => index ??= (async () => {
    try { return await EcdictIndex.open(memorySource(decodeBase64(data)), browserCodec) }
    catch { return undefined } // An unreadable list answers nothing; the starter Map is unaffected.
  })()
  return async (words, signal) => {
    // Non-strings and positions past the bound answer null; every input keeps its slot.
    const list = Array.isArray(words) ? words.map(w => typeof w === 'string' ? w : '') : []
    if (!list.length) return []
    const ready = await load()
    if (!ready || signal?.aborted) return list.map(() => null)
    const found = await ready.lookupMany(list.slice(0, maxDefineWords).map(w => ecdictKey(w.slice(0, maxDefineLength))))
    return list.map((word, i) => (word && found[i] && { ...found[i]!, source: 'ecdict' as const }) || null)
  }
}
