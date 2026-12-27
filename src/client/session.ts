import { editable, importJSON, now, restoreStep, snapshot, uid, type Feedback, type HistoryStep, type ReadingFile } from '../core/model.ts'
import type { Ask, ReaderPort, Target } from '../core/port.ts'
import { examLocked } from '../core/questions.ts'
import type { Book } from '../core/library.ts'

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

export function preference(key: string) {
  try { return localStorage.getItem('margin.v1.' + key) }
  catch { return null }
}
export function remember(key: string, value: string) {
  try { localStorage.setItem('margin.v1.' + key, value) } catch { /* preferences are optional */ }
}

export type LinkDirection = 'archive' | 'restore'
const linkKeys = { archive: 'linkArchive', restore: 'linkRestore' }
/** Archiving and restoring remember their session-link choice separately. Absent means off. */
export function linkPreference(direction: LinkDirection) { return preference(linkKeys[direction]) === 'on' }
export function rememberLink(direction: LinkDirection, value: boolean) { remember(linkKeys[direction], value ? 'on' : 'off') }

type SessionView = {
  doc: ReadingFile
  dirty: boolean
  error: string | null
  canUndo: boolean
  canRedo: boolean
}
export function clearDraft(key: string) {
  try { localStorage.removeItem(key) } catch { /* storage may be disabled */ }
}
export function drafts(port: ReaderPort) {
  const entries: { key: string; file: ReadingFile }[] = []
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(draftPrefix(port))) continue
      try { entries.push({ key, file: importJSON(localStorage.getItem(key)!) }) } catch { /* leave untouched */ }
    }
  } catch { /* some private browser policies block localStorage */ }
  return entries
}
function draftPrefix(port: ReaderPort) { return 'margin.v1.draft.' + (port.ask ? 'host.' : 'local.') }

/** Mutable I/O queue with immutable snapshots. A single writer drains edits in order. */
export class ReadingSession {
  readonly port: ReaderPort
  readonly id: string
  private readonly key: string
  private listeners = new Set<() => void>()
  private past: HistoryStep[] = []
  private future: HistoryStep[] = []
  private timer?: ReturnType<typeof setTimeout>
  private deadline = 0
  capturePosition?: () => void
  captureTime?: () => void
  private saving?: Promise<void>
  private sequence = 0
  private committed = 0
  private lastContent = 0
  private required = 0
  private retired = false
  revision: number
  feedbackVersion: number
  view: SessionView

  constructor(port: ReaderPort, book: Book) {
    this.port = port
    this.id = book.file.article.id
    this.key = draftPrefix(port) + this.id + '.' + uid()
    this.revision = book.revision
    this.feedbackVersion = book.feedbackVersion
    this.view = { doc: book.file, dirty: false, error: null, canUndo: false, canRedo: false }
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  get = () => this.view
  get doc() { return this.view.doc }

  forExport() {
    this.capturePosition?.()
    this.captureTime?.()
    return this.doc
  }

  private notify(next: Partial<SessionView>) {
    this.view = { ...this.view, ...next, canUndo: !!this.past.length, canRedo: !!this.future.length }
    this.listeners.forEach(fn => fn())
  }
  update(doc: ReadingFile, options: { undoable?: boolean; delay?: number; progress?: boolean; timerOnly?: boolean } = {}) {
    if (this.retired) return
    if (doc.article.id !== this.id) throw Error('文章已切换。')
    if (options.undoable) {
      this.past = [...this.past.slice(-39), snapshot(this.doc)]
      this.future = []
    }
    this.sequence++
    if (!options.timerOnly) this.lastContent = this.sequence
    this.notify({ doc: { ...doc, updatedAt: now() }, dirty: true })
    if (this.view.error) { if (!options.progress) this.protect(); return }
    if (!options.delay) { this.saveSoon(); return }
    // Debounce motion, but bound the loss window and never postpone a pending selection.
    const at = Date.now()
    const deadline = at + (options.progress ? 6000 : options.delay)
    this.deadline = this.timer ? Math.min(deadline, this.deadline) : deadline
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.saveSoon(), Math.min(options.delay, Math.max(0, this.deadline - at)))
  }
  history(action: 'undo' | 'redo') {
    const list = action === 'undo' ? this.past : this.future
    const destination = action === 'undo' ? this.future : this.past
    const step = list.pop()
    if (step) {
      destination.push(snapshot(this.doc))
      this.update(restoreStep(this.doc, step, action))
    }
  }
  receive(feedback: Feedback[], version: number, reviews = this.doc.reviews) {
    if (version <= this.feedbackVersion) return
    this.feedbackVersion = version
    this.notify({ doc: { ...this.doc, feedback, reviews } })
  }
  protect() {
    // An on-hide clock tick alone should not create a recovery copy of an
    // otherwise saved book. An earlier pending edit must still be protected.
    if (!this.view.dirty || this.committed >= this.lastContent) return true
    try { localStorage.setItem(this.key, JSON.stringify(this.doc)); return true }
    catch { return false }
  }
  private discardDraft() { clearDraft(this.key) }

  async saveCopy() {
    const snapshot = this.doc
    const book = await this.port.create(snapshot)
    if (this.doc !== snapshot) throw Error('已另存上一份快照。保存期间有新改动，请再次另存。')
    clearTimeout(this.timer)
    this.retired = true
    this.notify({ dirty: false })
    this.discardDraft()
    return book
  }

  async ask(target: Target, question: string, signal: AbortSignal, options: Pick<Ask, 'inline' | 'turnId' | 'review' | 'automatic' | 'vocabularyIds'> = {}) {
    const questionId = this.doc.task?.currentId ?? null
    this.captureTime?.()
    await this.flush()
    if (signal.aborted || this.retired || this.doc.reading.assistance === 'silent' || examLocked(this.doc.task) || !this.port.ask) return false
    if (questionId !== (this.doc.task?.currentId ?? null)) throw Error('当前题目已切换，请确认后再提问。')
    await this.port.ask({ id: this.id, revision: this.revision, target, question, questionId, ...options })
    return true
  }

  private saveSoon() { void this.flush().catch(() => { /* writeSnapshot reports the error */ }) }
  async flush() {
    this.capturePosition?.()
    clearTimeout(this.timer)
    this.timer = undefined
    // A later scroll may set a new timer. It must not defer this caller's earlier edits.
    this.required = this.sequence
    while (!this.retired && this.committed < this.required) {
      this.saving ??= this.writeSnapshot().finally(() => { this.saving = undefined })
      await this.saving
    }
  }
  private async writeSnapshot() {
    const writing = this.sequence
    clearTimeout(this.timer)
    this.timer = undefined
    this.notify({ error: null })
    try {
      const result = await this.port.save(this.id, this.revision, editable(this.doc))
      this.revision = result.revision
      this.committed = writing
      if (writing === this.sequence) {
        this.notify({ dirty: false })
        this.discardDraft()
      }
    } catch (error) {
      this.protect()
      this.notify({ error: errorText(error) })
      throw error
    }
  }
}
