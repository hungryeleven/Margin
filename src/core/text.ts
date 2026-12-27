/** All offsets refer to the exact JS string. End offsets are exclusive. */
export interface Span {
  start: number
  end: number
  quote: string
  prefix: string
  suffix: string
}
export interface Anchor extends Span {
  fragments?: Span[]
  orphaned?: true
}
export const maxFragments = 32
export const partsOf = (a: Anchor): Span[] => a.fragments ?? [a]

/** The outside span is a display envelope. Only fragments are paintable. */
export function joinAnchors(text: string, input: Anchor[]): Anchor {
  const ordered = input.flatMap(partsOf).sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: Span[] = []
  for (const part of ordered) {
    const previous = merged.at(-1)
    if (previous && part.start <= previous.end) {
      if (part.end > previous.end) merged[merged.length - 1] = anchorAt(text, previous.start, part.end)
    } else merged.push(anchorAt(text, part.start, part.end))
  }
  if (!merged.length) throw Error('请先划选文字。')
  if (merged.length > maxFragments) throw Error('每条标注最多支持 32 个片段。')
  if (merged.length === 1) return merged[0]
  const first = merged[0], last = merged.at(-1)!
  return {
    start: first.start, end: last.end, prefix: first.prefix, suffix: last.suffix,
    quote: merged.map(p => p.quote).join(' … '), fragments: merged,
  }
}

export function sameLocation(a: Anchor, b: Anchor) {
  const x = partsOf(a), y = partsOf(b)
  return x.length === y.length && x.every((p, i) => p.start === y[i].start && p.end === y[i].end)
}

export function intersects(a: Anchor, b: Anchor) {
  return partsOf(a).some(x => partsOf(b).some(y => x.start < y.end && y.start < x.end))
}

export interface Paragraph { start: number; end: number; text: string }

export function paragraphs(text: string): Paragraph[] {
  const lines: Paragraph[] = []
  for (const match of text.matchAll(/[^\r\n\u2028\u2029]+/gu)) {
    if (match[0].trim()) {
      lines.push({ start: match.index, end: match.index + match[0].length, text: match[0] })
    }
  }
  return lines
}

export function paragraphAt(lines: Paragraph[], offset: number): number {
  let low = 0, high = lines.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (lines[mid].end <= offset) low = mid + 1
    else high = mid
  }
  return low
}

function boundary(text: string, at: number) {
  return !(at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]))
}

export function uniqueQuoteStart(text: string, quote: string) {
  const start = quote ? text.indexOf(quote) : -1
  return start >= 0 && text.indexOf(quote, start + 1) < 0 ? start : -1
}

export function anchorAt(text: string, start: number, end: number): Anchor {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
      end > text.length || !boundary(text, start) || !boundary(text, end)) throw Error('选区位置无效')
  const a = Math.max(0, start - 40), b = Math.min(text.length, end + 40)
  return {
    start, end, quote: text.slice(start, end),
    prefix: text.slice(boundary(text, a) ? a : a + 1, start),
    suffix: text.slice(end, boundary(text, b) ? b : b - 1),
  }
}

export function validShape(a: Anchor): boolean {
  const list = partsOf(a)
  if (!list.every((p, i) => p.end - p.start === p.quote.length && p.end > p.start && (i === 0 || list[i - 1].end < p.start))) return false
  if (!a.fragments) return true
  const last = list.at(-1)
  return !!last && list.length >= 2 && list.length <= maxFragments &&
    a.start === list[0].start && a.end === last.end && a.prefix === list[0].prefix && a.suffix === last.suffix &&
    a.quote === list.map(p => p.quote).join(' … ')
}

export function matches(text: string, a: Anchor): boolean {
  if (a.orphaned || !validShape(a)) return false
  return partsOf(a).every(p => {
    if (p.start < 0 || p.end > text.length || !boundary(text, p.start) || !boundary(text, p.end)) return false
    const expected = anchorAt(text, p.start, p.end)
    return p.quote === expected.quote && p.prefix === expected.prefix && p.suffix === expected.suffix
  })
}

export function trimAnchor(text: string, start: number, end: number): Anchor | null {
  const raw = text.slice(start, end)
  if (!raw.trim()) return null
  return anchorAt(text, start + raw.length - raw.trimStart().length, end - raw.length + raw.trimEnd().length)
}

const tokenChar = /[\p{Script=Latin}\p{M}\p{Nd}.'’‐‑-]/u
// Treat a dotted initialism as one component, including in non-U.S. and U.S.-based.
const atom = /(?:(?:[A-Za-z]\.){2,}(?:[A-Za-z](?![A-Za-z]))?|[A-Z][a-z]{1,2}\.(?:[A-Z]\.)+|[A-Z]\.[A-Z](?![A-Za-z])|[\p{Script=Latin}\p{M}\p{Nd}]+)/u.source
const wordToken = new RegExp(atom + "(?:['’‐‑-]" + atom + ')*', 'gu')

/** Run once on release. Only the two edges need extending, even for a long drag. */
export function smartAnchor(text: string, start: number, end: number, precise = false): Anchor | null {
  const trimmed = trimAnchor(text, start, end)
  if (!trimmed || precise) return trimmed
  let left = trimmed.start, right = trimmed.end
  while (left > 0 && tokenChar.test(text[left - 1])) left--
  while (right < text.length && tokenChar.test(text[right])) right++
  let first = -1, last = -1, count = 0
  for (const m of text.slice(left, right).matchAll(wordToken)) {
    const a = left + m.index, b = a + m[0].length
    if (a >= trimmed.end || b <= trimmed.start) continue
    if (!count++) first = a
    last = b
  }
  if (!count) return trimmed
  // Strip surrounding punctuation for an isolated word. Keep explicitly selected sentence endings.
  if (count === 1 && /^[\p{P}\s]*$/u.test(text.slice(trimmed.start, Math.max(first, trimmed.start)) +
      text.slice(Math.min(last, trimmed.end), trimmed.end))) return anchorAt(text, first, last)
  return anchorAt(text, Math.min(trimmed.start, first), Math.max(trimmed.end, last))
}

function uniqueAt(text: string, value: string) {
  const first = text.indexOf(value)
  return first < 0 || text.indexOf(value, first + 1) >= 0 ? -1 : first
}

/** A change creates a new edition. Only move exact quotes with unique evidence. */
export function reanchor(oldText: string, newText: string, a: Anchor): Anchor {
  if (a.orphaned || oldText === newText) return a
  const lost = { ...a, orphaned: true as const }
  const { quote, prefix, suffix } = a
  const whole = prefix + quote + suffix
  const where = uniqueAt(newText, whole)
  const exactContext = where >= 0 && uniqueAt(oldText, whole) >= 0
  let start = exactContext ? where + prefix.length : uniqueAt(newText, quote)
  if (!exactContext && (start < 0 || uniqueAt(oldText, quote) < 0)) {
    // Avoid silently moving a deleted occurrence to an identical neighbour.
    const candidates = new Set<number>()
    for (const [before, after] of [[prefix, ''], ['', suffix]]) {
      if ((before + after).trim().length < 8) continue
      const phrase = before + quote + after
      const offset = uniqueAt(newText, phrase)
      if (offset !== -1 && uniqueAt(oldText, phrase) !== -1) candidates.add(offset + before.length)
    }
    if (candidates.size !== 1) return lost
    start = [...candidates][0]
  }
  // Preserve existing word boundaries. "law" becoming "lawn" is a changed word.
  const word = /[\p{L}\p{N}\p{M}_]/u
  const changedLeft = word.test(quote[0]) && !word.test(prefix.slice(-1)) && word.test(newText.charAt(start - 1))
  const changedRight = word.test(quote.slice(-1)) && !word.test(suffix.charAt(0)) && word.test(newText.charAt(start + quote.length))
  if (changedLeft || changedRight) return lost
  return anchorAt(newText, start, start + quote.length)
}

export function countWords(text: string) {
  return text.match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu)?.length ?? 0
}

/** An editable local guess for "不懂". Never count the unselected gaps. */
export function difficulty(anchor: Anchor): 'word' | 'phrase' | 'sentence' {
  const segments = partsOf(anchor)
  const words = segments.flatMap(p => Array.from(p.quote.matchAll(wordToken), m => m[0]))
  if (segments.length === 1 && words.length <= 1) return 'word'
  if (words.length >= 9 || segments.some(p => /[\r\n;!?。！？；]|\w\.(?:\s|$)/u.test(p.quote) &&
    !/^(?:[A-Za-z]\.){2,}$/.test(p.quote))) return 'sentence'
  if (words.length >= 3 && /\b(?:is|are|was|were|am|do|does|did|will|would|can|could|has|have|had|should|might|must)\b/i.test(words.join(' '))) return 'sentence'
  if (words.length >= 4 && /^(?:I|you|we|he|she|it|they|if|because|although|when|while)$/i.test(words[0])) return 'sentence'
  return 'phrase'
}

/** Split once at every boundary, retaining all intersecting identities. */
export interface Layer { id: string; anchor: Anchor }
export interface Piece { start: number; text: string; ids: string[] }
export function splitLayers(lines: Paragraph[], layers: Layer[]): Piece[][] {
  const events: { at: number; id: string; open: boolean }[] = []
  for (const { id, anchor } of layers) {
    if (anchor.orphaned) continue
    for (const a of partsOf(anchor)) events.push({ at: a.start, id, open: true }, { at: a.end, id, open: false })
  }
  events.sort((a, b) => a.at - b.at || Number(a.open) - Number(b.open))
  const active = new Set<string>()
  let i = 0
  return lines.map(line => {
    const parts: Piece[] = []
    let pos = line.start
    while (pos < line.end) {
      while (i < events.length && events[i].at <= pos) {
        const event = events[i++]
        if (event.open) active.add(event.id)
        else active.delete(event.id)
      }
      const end = Math.min(line.end, events[i]?.at ?? line.end)
      parts.push({ start: pos, text: line.text.slice(pos - line.start, end - line.start), ids: [...active] })
      pos = end
    }
    return parts
  })
}
