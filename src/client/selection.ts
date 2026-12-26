import { anchorAt, paragraphAt, paragraphs, partsOf, smartAnchor, type Anchor, type Paragraph, type Span } from '../core/text.ts'

function lineOf(node: Node) {
  return (node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : node.parentElement)?.closest<HTMLElement>('[data-line]')
}
function offsetAt(article: HTMLElement, node: Node, offset: number, end: boolean) {
  let line = lineOf(node)
  if (!line) {
    if (node !== article) return null
    const child = article.children[Math.max(0, offset - (end ? 1 : 0))]
    line = child?.querySelector<HTMLElement>('[data-line]')
    if (!line) return null
    return Number(line.dataset.start) + (end ? line.textContent?.length ?? 0 : 0)
  }
  if (!article.contains(line)) return null
  const prefix = document.createRange()
  prefix.setStart(line, 0)
  prefix.setEnd(node, offset)
  return Number(line.dataset.start) + prefix.toString().length
}

function domPoint(article: HTMLElement, lines: Paragraph[], position: number, tail: boolean): [Node, number] {
  const index = paragraphAt(lines, tail ? position - 1 : position)
  const line = article.children[index]?.querySelector('[data-line]')
  if (line) {
    let offset = position - lines[index].start
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      const length = node.textContent!.length
      if (offset >= 0 && (offset < length || (tail && offset === length))) return [node, offset]
      offset -= length
    }
  }
  throw Error('请从可见的正文位置重新划选。')
}

function domRange(article: HTMLElement, lines: Paragraph[], span: Span) {
  const range = document.createRange()
  range.setStart(...domPoint(article, lines, span.start, false))
  range.setEnd(...domPoint(article, lines, span.end, true))
  return range
}

/** The browser owns the current drag. Other pieces are visual ranges only, never DOM wrappers. */
export function showHeld(article: HTMLElement, lines: Paragraph[], anchor: Anchor) {
  return highlight(article, lines, [anchor], 'margin-held')
}
export function highlight(article: HTMLElement, lines: Paragraph[], anchors: Anchor[], key: string) {
  if (!CSS.highlights || typeof Highlight === 'undefined') return
  const ranges = anchors.filter(a => !a.orphaned).flatMap(partsOf).flatMap(span => {
    try { return [domRange(article, lines, span)] }
    catch { return [] } // An older file may start inside a non-rendered blank line.
  })
  const highlight = new Highlight(...ranges)
  CSS.highlights.set(key, highlight)
  return () => { if (CSS.highlights.get(key) === highlight) CSS.highlights.delete(key) }
}

/** Measure the current text nodes, including after a mark or a reply split them. */
export function visibleAnchor(area: HTMLElement, lines: Paragraph[], anchor: Anchor, preferred?: number) {
  const article = area.querySelector<HTMLElement>('[data-article]')
  if (!article || anchor.orphaned) return
  const viewport = area.getBoundingClientRect()
  const parts = partsOf(anchor).slice().reverse()
  if (preferred !== undefined) parts.sort((a, b) => Number(b.start <= preferred && b.end > preferred) - Number(a.start <= preferred && a.end > preferred))
  for (const part of parts) {
    try {
      const rects = Array.from(domRange(article, lines, part).getClientRects()).filter(rect =>
        rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top + 4 && rect.top < viewport.bottom - 4)
      if (rects.length) return { first: rects[0], last: rects[rects.length - 1] }
    } catch { /* unavailable or blank line, try another fragment */ }
  }
}

export function placeNear(el: HTMLElement, first: DOMRect, last: DOMRect, boundary?: HTMLElement) {
  const parent = el.offsetParent?.getBoundingClientRect()
  if (!parent) return
  const box = boundary?.getBoundingClientRect() ?? parent
  const { width, height } = el.getBoundingClientRect()
  const above = first.top - box.top - 10, below = box.bottom - last.bottom - 10
  const top = above >= height + 6 || (below < height + 6 && above > below)
  const point = top ? first : last
  const x = Math.max(box.left - parent.left + 8, Math.min(box.right - parent.left - width - 8, point.left + point.width / 2 - parent.left - width / 2))
  const ideal = top ? first.top - height - 10 : last.bottom + 10
  const y = Math.max(box.top + 6, Math.min(box.bottom - height - 6, ideal)) - parent.top
  el.style.left = x + 'px'
  el.style.top = y + 'px'
  el.style.visibility = 'visible'
}

export function selectionIn(article: HTMLElement, text: string, lines: Paragraph[], precise: boolean) {
  const selection = window.getSelection()
  if (!selection || !selection.rangeCount || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const start = offsetAt(article, range.startContainer, range.startOffset, false)
  const end = offsetAt(article, range.endContainer, range.endOffset, true)
  if (start === null || end === null || end <= start) return null
  const anchor = smartAnchor(text, start, end, precise)
  if (!anchor) { selection.removeAllRanges(); return null }
  const corrected = domRange(article, lines, anchor)
  if (start !== anchor.start || end !== anchor.end) {
    const reverse = selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
    const first = [corrected.startContainer, corrected.startOffset] as const
    const last = [corrected.endContainer, corrected.endOffset] as const
    if (reverse) selection.setBaseAndExtent(...last, ...first)
    else selection.setBaseAndExtent(...first, ...last)
  }
  const rects = Array.from(corrected.getClientRects()).filter(r => r.width && r.height)
  return rects.length ? { anchor, first: rects[0], last: rects[rects.length - 1] } : null
}

function caretRect(node: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  let current
  while ((current = walker.nextNode())) {
    const size = current.textContent!.length
    if (offset < size) {
      const range = document.createRange()
      // A collapsed caret at a wrapping boundary may sit on the previous
      // line. Measure the actual first character we recorded instead.
      range.setStart(current, Math.max(offset, 0))
      range.setEnd(current, Math.max(offset, 0) + 1)
      const rect = range.getBoundingClientRect()
      if (rect.height) return rect
      break
    }
    offset -= size
  }
  return node.getBoundingClientRect()
}
export function jump(scroll: HTMLElement, lines: Paragraph[], offset: number, align: 'reading' | 'center' = 'center', progress?: number) {
  if (offset === 0 && align === 'reading') { scroll.scrollTop = 0; return }
  const index = paragraphAt(lines, offset)
  const line = scroll.querySelector<HTMLElement>('[data-line="' + index + '"]')
  if (!line) return
  const caret = caretRect(line, offset - lines[index].start)
  const top = scroll.scrollTop + caret.top - scroll.getBoundingClientRect().top
  if (align === 'center') { scroll.scrollTop = top - scroll.clientHeight * .31; return }
  const centered = top + caret.height / 2 - 14
  const saved = progress !== undefined ? progress * (scroll.scrollHeight - scroll.clientHeight) : undefined
  // Preserve the exact scroll on a matching layout. After a reflow, put
  // the anchored line back under the same sampling point as viewport().
  scroll.scrollTop = saved !== undefined && Math.abs(saved - centered) < Math.max(24, caret.height) ? saved : centered
}

function firstVisible(scroll: HTMLElement, lines: Paragraph[], y: number) {
  let low = 0, high = lines.length - 1
  const article = scroll.querySelector<HTMLElement>('[data-article]')!
  while (low < high) {
    const mid = (low + high) >>> 1
    const el = article.children[mid]
    if (el && el.getBoundingClientRect().bottom < y) low = mid + 1
    else high = mid
  }
  const element = article.children[low]?.querySelector<HTMLElement>('[data-line]')
  if (!element) return lines[low].start
  const rect = element.getBoundingClientRect()
  if (rect.top >= y || rect.bottom <= y) return lines[low].start
  const caret = document.caretRangeFromPoint?.(rect.left + 2, y)
  if (caret && element.contains(caret.startContainer)) {
    return offsetAt(article, caret.startContainer, caret.startOffset, false) ?? lines[low].start
  }
  return lines[low].start
}
export function viewport(scroll: HTMLElement, lines: Paragraph[], textLength: number) {
  const top = scroll.getBoundingClientRect().top
  const max = scroll.scrollHeight - scroll.clientHeight
  const progress = max <= 1 ? 0 : Math.min(1, Math.max(0, scroll.scrollTop / max))
  const position = scroll.scrollTop < 2 ? 0 : firstVisible(scroll, lines, top + 14)
  const furthest = progress > 0.999 || max <= 1 ? textLength : firstVisible(scroll, lines, top + scroll.clientHeight - 4)
  return { progress, position, furthest }
}

export function paragraphAnchor(text: string, position: number, lines = paragraphs(text)): Anchor {
  const p = lines[paragraphAt(lines, position)]
  return anchorAt(text, p.start, p.end)
}
