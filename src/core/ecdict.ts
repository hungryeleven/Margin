// Read-on-demand container for a large offline English–Chinese word list.
// Opening reads only the header, sparse chunk anchors and the chunk table; a
// hit needs one chunk. A gap miss may also verify the next anchor. Nothing here
// touches files, the DOM or word forms: callers inject reads and decompression,
// and inflection merging stays in dictionary.ts. Exam lists never read this.

export type EcdictEntry = { word: string; phonetic: string; pos: string; translation: string }
export interface EcdictSource { size(): number; read(start: number, end: number): Promise<Uint8Array> }
export type EcdictCodec = { decompress(bytes: Uint8Array): Promise<Uint8Array> }
export type EcdictCompressor = (bytes: Uint8Array) => Promise<Uint8Array> | Uint8Array
export type EcdictTier = 'light' | 'full'

export const ecdictMagic = 0x31444345 // "ECD1"
export const ecdictVersion = 1
export const ecdictHeaderSize = 64
export const ecdictRowSize = 12
export const ecdictDefaultChunkEntries = 1500
export const ecdictDefaultCache = 32
/** Highest corpus rank kept in the light tier. Zero means "no rank". */
export const ecdictLightRank = 20_000

export class EcdictFormatError extends Error {
  readonly code = 'ecdict/format'
  constructor(detail: string) {
    super('离线词典文件无效：' + detail)
    this.name = 'EcdictFormatError'
  }
}

/** Exact headword match: surrounding space is ignored and case is folded. */
export function ecdictKey(word: string) {
  return word.trim().toLowerCase()
}

export function ecdictTierName(code: number): EcdictTier | undefined {
  return code === 1 ? 'light' : code === 2 ? 'full' : undefined
}

// Records are "word\tphonetic\tpos\ttranslation" joined by newlines, so the
// four separators are escaped inside a field.
function escapeField(value: string) {
  return value.replace(/[\\\t\n\r]/gu, c => c === '\\' ? '\\\\' : c === '\t' ? '\\t' : c === '\n' ? '\\n' : '\\r')
}
function unescapeField(value: string) {
  if (!value.includes('\\')) return value
  return value.replace(/\\(.)/gu, (_, c: string) => c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c)
}

/** The plain text of one chunk; shared by the encoder and size reports. */
export function ecdictChunkText(entries: readonly EcdictEntry[]) {
  return entries.map(e => [e.word, e.phonetic, e.pos, e.translation].map(escapeField).join('\t')).join('\n')
}

export interface EcdictEncodeOptions {
  tier: EcdictTier
  /** 32 bytes identifying the source data, recorded for provenance only. */
  sha256: Uint8Array
  compress: EcdictCompressor
  chunkEntries?: number
}
export type EcdictEncoded = { bytes: Uint8Array; chunks: number; rawBytes: number }

/**
 * Builds the container: [header 64 B][chunk anchors][chunk table][chunks].
 * Entries must carry unique ascending keys. The same entries, options and
 * compressor always produce the same bytes.
 */
export async function encodeEcdict(entries: readonly EcdictEntry[], options: EcdictEncodeOptions): Promise<EcdictEncoded> {
  const perChunk = options.chunkEntries ?? ecdictDefaultChunkEntries
  if (!(Number.isInteger(perChunk) && perChunk >= 1 && perChunk <= 65_535)) throw new RangeError('chunkEntries must be 1..65535')
  if (options.sha256.length !== 32) throw new RangeError('sha256 must hold 32 bytes')
  if (!(entries.length >= 1 && entries.length <= 0xFFFF_FFFF)) throw new RangeError('entries must number 1..2^32-1')
  let previous = ''
  for (const entry of entries) {
    const key = ecdictKey(entry.word)
    if (!key) throw new RangeError('empty headword')
    if (!(previous < key)) throw new RangeError('headwords must be unique and ascending: ' + key)
    previous = key
  }
  const encoder = new TextEncoder()
  const anchors: Uint8Array[] = []
  const rows: number[] = []
  const blocks: Uint8Array[] = []
  let rawBytes = 0
  const chunks = Math.ceil(entries.length / perChunk)
  for (let c = 0; c < chunks; c++) {
    const slice = entries.slice(c * perChunk, (c + 1) * perChunk)
    const bytes = encoder.encode(ecdictChunkText(slice))
    rawBytes += bytes.length
    const packed = await options.compress(bytes)
    const anchor = encoder.encode(ecdictKey(slice[0].word))
    if (!(anchor.length >= 1 && anchor.length <= 255)) throw new RangeError('chunk anchor must be 1..255 bytes')
    anchors.push(Uint8Array.of(anchor.length), anchor)
    rows.push(packed.length, slice.length)
    blocks.push(packed)
  }
  const anchorBytes = anchors.reduce((n, a) => n + a.length, 0)
  const dataStart = ecdictHeaderSize + anchorBytes + chunks * ecdictRowSize
  const total = dataStart + blocks.reduce((n, b) => n + b.length, 0)
  if (total > 0xFFFF_FFFF) throw new RangeError('container exceeds 4 GiB')
  const bytes = new Uint8Array(total)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, ecdictMagic, true)
  view.setUint16(4, ecdictVersion, true)
  view.setUint8(6, options.tier === 'light' ? 1 : 2)
  view.setUint32(8, entries.length, true)
  view.setUint32(12, chunks, true)
  view.setUint16(16, perChunk, true)
  view.setUint32(20, anchorBytes, true)
  view.setUint32(24, dataStart, true)
  bytes.set(options.sha256, 28)
  let at = ecdictHeaderSize
  for (const anchor of anchors) { bytes.set(anchor, at); at += anchor.length }
  let offset = dataStart
  for (let c = 0; c < chunks; c++) {
    view.setUint32(at, offset, true)
    view.setUint32(at + 4, rows[c * 2], true)
    view.setUint32(at + 8, rows[c * 2 + 1], true)
    at += ecdictRowSize
    offset += rows[c * 2]
  }
  for (const block of blocks) { bytes.set(block, at); at += block.length }
  return { bytes, chunks, rawBytes }
}

type Row = { offset: number; length: number; count: number }
type Chunk = { keys: string[]; entries: EcdictEntry[] }

const utf8 = () => new TextDecoder('utf-8', { fatal: true })
const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')

function search(keys: readonly string[], key: string) {
  let lo = 0, hi = keys.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const at = keys[mid]
    if (at === key) return mid
    if (at < key) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

function decodeChunk(plain: Uint8Array, expected: number): Chunk {
  const lines = utf8().decode(plain).split('\n')
  if (lines.length !== expected) throw new EcdictFormatError('块内条目数不符')
  const keys: string[] = []
  const entries: EcdictEntry[] = []
  for (const line of lines) {
    const fields = line.split('\t')
    if (fields.length !== 4) throw new EcdictFormatError('块内字段数不符')
    const entry: EcdictEntry = { word: unescapeField(fields[0]), phonetic: unescapeField(fields[1]),
      pos: unescapeField(fields[2]), translation: unescapeField(fields[3]) }
    const key = ecdictKey(entry.word)
    if (!key || !(keys.length === 0 || keys[keys.length - 1] < key)) throw new EcdictFormatError('块内词头未排序')
    keys.push(key)
    entries.push(entry)
  }
  return { keys, entries }
}

export interface EcdictOpenOptions { cacheChunks?: number }
export type EcdictStats = { entries: number; chunks: number; loadedChunks: number; cachedChunks: number; tier: EcdictTier }

export class EcdictIndex {
  private readonly cache = new Map<number, Chunk>()
  private readonly pending = new Map<number, Promise<Chunk>>()
  private loads = 0
  private readonly source: EcdictSource
  private readonly codec: EcdictCodec
  private readonly limit: number
  private readonly anchors: string[]
  private readonly rows: Row[]
  readonly tier: EcdictTier
  readonly entries: number
  readonly chunkEntries: number
  readonly chunks: number
  readonly sha256: string

  private constructor(source: EcdictSource, codec: EcdictCodec, limit: number, tier: EcdictTier, entries: number,
    chunkEntries: number, chunks: number, anchors: string[], rows: Row[], sha256: string) {
    this.source = source
    this.codec = codec
    this.limit = limit
    this.tier = tier
    this.entries = entries
    this.chunkEntries = chunkEntries
    this.chunks = chunks
    this.anchors = anchors
    this.rows = rows
    this.sha256 = sha256
  }

  /** Reads and checks the header and index only; rejects any damaged container. */
  static async open(source: EcdictSource, codec: EcdictCodec, options: EcdictOpenOptions = {}): Promise<EcdictIndex> {
    const size = source.size()
    const block = async (start: number, end: number) => {
      if (end > size) throw new EcdictFormatError('文件被截断')
      const bytes = await source.read(start, end)
      if (bytes.byteLength !== end - start) throw new EcdictFormatError('读取长度不符')
      return bytes
    }
    const first = await block(0, ecdictHeaderSize)
    const head = new DataView(first.buffer, first.byteOffset, first.byteLength)
    function fail(): never { throw new EcdictFormatError('头部不符') }
    if (head.getUint32(0, true) !== ecdictMagic) throw new EcdictFormatError('标识不符')
    if (head.getUint16(4, true) !== ecdictVersion) throw new EcdictFormatError('版本不支持')
    const tier = ecdictTierName(head.getUint8(6))
    if (!tier) fail()
    if (head.getUint8(7) || head.getUint16(18, true) || head.getUint32(60, true)) fail()
    const entries = head.getUint32(8, true), chunks = head.getUint32(12, true), chunkEntries = head.getUint16(16, true)
    const anchorBytes = head.getUint32(20, true), dataStart = head.getUint32(24, true)
    if (!(entries >= 1 && chunks >= 1 && chunkEntries >= 1)) fail()
    if (chunks > entries || dataStart !== ecdictHeaderSize + anchorBytes + chunks * ecdictRowSize) fail()
    const sha256 = hex(new Uint8Array(first.buffer, first.byteOffset + 28, 32))
    const index = await block(ecdictHeaderSize, dataStart)
    const anchors: string[] = []
    let at = 0
    for (let i = 0; i < chunks; i++) {
      const n = index[at++]
      if (!(n >= 1) || at + n > anchorBytes) throw new EcdictFormatError('索引锚点损坏')
      anchors.push(utf8().decode(index.subarray(at, at + n)))
      at += n
    }
    if (at !== anchorBytes) throw new EcdictFormatError('索引长度不符')
    const view = new DataView(index.buffer, index.byteOffset, index.byteLength)
    const rows: Row[] = []
    let end = dataStart, total = 0
    for (let i = 0; i < chunks; i++) {
      const offset = view.getUint32(at, true), length = view.getUint32(at + 4, true), count = view.getUint32(at + 8, true)
      at += ecdictRowSize
      // Chunks are contiguous, so a truncated or padded file is refused here.
      if (offset !== end || !(count >= 1)) throw new EcdictFormatError('块表损坏')
      end = offset + length
      total += count
      rows.push({ offset, length, count })
    }
    if (end !== size) throw new EcdictFormatError('文件长度不符')
    if (total !== entries) throw new EcdictFormatError('条目数不符')
    for (let i = 1; i < chunks; i++) if (!(anchors[i - 1] < anchors[i])) throw new EcdictFormatError('索引锚点未排序')
    const limit = options.cacheChunks ?? ecdictDefaultCache
    return new EcdictIndex(source, codec, Number.isInteger(limit) && limit >= 0 ? limit : ecdictDefaultCache,
      tier, entries, chunkEntries, chunks, anchors, rows, sha256)
  }

  /** Exact headword match only; inflection stays with the caller. */
  async lookup(word: string): Promise<EcdictEntry | null> {
    const key = ecdictKey(word)
    const chunk = key ? this.chunkFor(key) : -1
    if (chunk < 0) {
      if (key) await this.load(0)
      return null
    }
    const loaded = await this.load(chunk)
    // A raised next anchor could otherwise hide a real word in this gap.
    if (key > loaded.keys.at(-1)! && chunk + 1 < this.chunks) await this.load(chunk + 1)
    const at = search(loaded.keys, key)
    return at < 0 ? null : loaded.entries[at]
  }

  /** Reads every needed chunk at most once. A chunk that fails to load leaves its words undefined. */
  async lookupMany(words: readonly string[]): Promise<(EcdictEntry | null)[]> {
    const result: (EcdictEntry | null)[] = words.map(() => null)
    const keys = words.map(ecdictKey)
    const wanted = new Map<number, number[]>()
    keys.forEach((key, i) => {
      const chunk = key ? this.chunkFor(key) : -1
      if (chunk < 0) return
      const list = wanted.get(chunk)
      if (list) list.push(i)
      else wanted.set(chunk, [i])
    })
    await Promise.all([...wanted].map(async ([chunk, positions]) => {
      let loaded: Chunk
      try { loaded = await this.load(chunk) } catch { return }
      for (const i of positions) {
        const at = search(loaded.keys, keys[i])
        if (at >= 0) result[i] = loaded.entries[at]
      }
    }))
    return result
  }

  stats(): EcdictStats {
    return { entries: this.entries, chunks: this.chunks, loadedChunks: this.loads, cachedChunks: this.cache.size, tier: this.tier }
  }

  private chunkFor(key: string) {
    const anchors = this.anchors
    if (!(anchors[0] <= key)) return -1
    let lo = 0, hi = anchors.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (anchors[mid] <= key) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  private load(chunk: number): Promise<Chunk> {
    const cached = this.cache.get(chunk)
    if (cached) {
      this.cache.delete(chunk)
      this.cache.set(chunk, cached)
      return Promise.resolve(cached)
    }
    const running = this.pending.get(chunk)
    if (running) return running
    const task = this.read(chunk).finally(() => { this.pending.delete(chunk) })
    this.pending.set(chunk, task)
    return task
  }

  private async read(chunk: number): Promise<Chunk> {
    const row = this.rows[chunk]
    this.loads++
    const bytes = await this.source.read(row.offset, row.offset + row.length)
    if (bytes.byteLength !== row.length) throw new EcdictFormatError('块长度不符')
    const decoded = decodeChunk(await this.codec.decompress(bytes), row.count)
    const next = this.anchors[chunk + 1]
    if (decoded.keys[0] !== this.anchors[chunk] || (next !== undefined && decoded.keys.at(-1)! >= next)) {
      throw new EcdictFormatError('索引锚点与块内词头不符')
    }
    if (this.limit > 0) {
      this.cache.set(chunk, decoded)
      while (this.cache.size > this.limit) {
        const oldest = this.cache.keys().next().value
        if (oldest === undefined) break
        this.cache.delete(oldest)
      }
    }
    return decoded
  }
}

/** A source over bytes already in memory, such as a list embedded in a page. */
export function memorySource(bytes: Uint8Array): EcdictSource {
  return { size: () => bytes.byteLength, read: async (start, end) => bytes.subarray(start, end) }
}
