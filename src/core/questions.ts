import type { Question, Reading, Task } from './model.ts'
import { matches, sameLocation, type Anchor } from './text.ts'

export type DraftQuestion = Pick<Question, 'id' | 'number' | 'stem' | 'options'>
export const maxQuestions = 100
export const maxEvidence = 32

// Only recognise numbering at a line boundary. Decimal numbers inside a
// question and initials inside a sentence must never split the article.
const numbered = /^\s*(?:(?:question|ques|q)\.?\s*|第\s*)?(?:[(（【[]\s*)?(\d{1,4})(?:(?:\s*题)?\s*[.．、:：)）\]】](?!\d)|\s*题\s*|\s+(?=[A-Z“"‘']))\s*/iu
const option = /(?:^|\s)(?:[[(（【]\s*([A-H])\s*[\])）】]|([A-H])[)）.．、:：\]])\s*/gu
export function blankQuestion(number = 1): DraftQuestion {
  return { id: crypto.randomUUID(), number, stem: '', options: [] }
}

export function parseQuestions(input: string) {
  if (input.length > 150_000) throw Error('题目过长，请分批粘贴。')
  const items: DraftQuestion[] = []
  const warnings = new Set<string>()
  let current: DraftQuestion | undefined
  const add = (n: number) => {
    if (items.length >= maxQuestions) throw Error('每篇最多支持 100 道题。')
    current = blankQuestion(n)
    items.push(current)
    return current
  }
  function append(text: string) {
    if (!text.trim()) return
    const item = current ?? add(1)
    const last = item.options.at(-1)
    if (last) last.text = [last.text, text.trim()].filter(Boolean).join(' ')
    else item.stem = [item.stem, text.trim()].filter(Boolean).join('\n')
  }
  const source = input.trim().split(/\r\n?|\n|\u2028|\u2029/u)
  const first = source.findIndex(s => numbered.test(s))
  if (first > 0) warnings.add('首题前的说明未导入，请核对题干。')
  for (let line of source.slice(Math.max(first, 0))) {
    const match = numbered.exec(line)
    if (match) {
      add(Number(match[1]))
      line = line.slice(match[0].length)
    }
    if (/^\s*(?:参考答案|答案|answer\s*key)\s*[:：]?/iu.test(line)) {
      warnings.add('检测到答案区，已跳过该行及后续内容。')
      break
    }
    let start = 0
    for (const token of line.matchAll(option)) {
      const label = token[1] ?? token[2]
      // "Mr. A. Smith" and "the U.S. ..." are not options. An inline A.
      // needs evidence of a second option, or a question mark before it.
      if (token.index > 0 && token[2] && token[0].includes('.') &&
        !current?.options.length && !/[?？]\s*$/u.test(line.slice(0, token.index)) &&
        !/\sB[.．)）]/u.test(line.slice(token.index + token[0].length))) continue
      append(line.slice(start, token.index))
      const item = current ?? add(1)
      if (item.options.some(o => o.label === label)) warnings.add('发现重复选项，请修正或补上题号。')
      if (item.options.length >= 8) throw Error('单题最多 8 个选项，请检查分题格式。')
      item.options.push({ label, text: '' })
      start = token.index + token[0].length
    }
    append(line.slice(start))
  }
  if (first === -1 && items.length) warnings.add('未找到题号，暂按一道题处理。')
  if (items.some(q => q.options.length !== 4)) warnings.add('有题目未识别到四个选项，请逐题核对。')
  return { items, warnings: [...warnings] }
}

export function choices(q: DraftQuestion) {
  return q.options.length ? q.options : [...'ABCD'].map(label => ({ label, text: '' }))
}
export function checkQuestions(questions: DraftQuestion[]) {
  if (!questions.length || questions.length > maxQuestions) throw Error('请添加 1 至 100 道题。')
  const seen = new Set<number>()
  for (const [index, q] of questions.entries()) {
    if (!Number.isInteger(q.number) || q.number < 1 || q.number > 9999) throw Error('请核对第 ' + (index + 1) + ' 道题的题号。')
    if (seen.has(q.number)) throw Error('题号 ' + q.number + ' 重复，请修改。')
    seen.add(q.number)
    const prefix = '第 ' + q.number + ' 题'
    if (!q.stem.trim() || q.stem.length > 3000) throw Error(prefix + '需要 1 至 3000 字的题干。')
    if (q.options.length === 1 || q.options.length > 8) throw Error(prefix + '请填写 2 至 8 个选项，或仅保留题干。')
    if (new Set(q.options.map(o => o.label)).size !== q.options.length) throw Error(prefix + '存在重复的选项字母。')
    if (q.options.some(o => !/^[A-H]$/.test(o.label) || !o.text.trim() || o.text.length > 1500)) {
      throw Error(prefix + '的选项需要 A 至 H 的字母和 1 至 1500 字的内容。')
    }
  }
}
export function currentQuestion(task: Task | null) { return task?.questions.find(q => q.id === task.currentId) }
export function examLocked(task: Task | null) { return task?.mode === 'strict' && !task.submittedAt }

type Place = Pick<Reading, 'progress' | 'position'>
function place({ position, progress }: Place) { return { position, progress } }

export function buildTask(items: DraftQuestion[], mode: Task['mode'], reading: Place, previous?: Task | null): Task {
  checkQuestions(items)
  const currentId = items.find(q => q.id === previous?.currentId)?.id ?? items[0].id
  const questions = items.map((q): Question => {
    const old = previous?.questions.find(o => o.id === q.id)
    const { id, number, stem, options } = q
    const keepAnswer = old?.answer && choices(q).some(o => o.label === old.answer)
    return {
      id, number, stem: stem.trim(), options: options.map(o => ({ label: o.label, text: o.text.trim() })),
      answer: keepAnswer ? old.answer : null, unsure: old?.unsure ?? false,
      start: old?.start ?? (id === currentId ? place(reading) : null),
      last: old?.last ?? null, evidence: old?.evidence ?? [],
    }
  })
  return { currentId, questions, mode, pinned: previous?.pinned ?? true, submittedAt: null }
}

export function updateCurrent(task: Task, patch: Partial<Pick<Question, 'answer' | 'unsure' | 'evidence'>>) {
  return { ...task, questions: task.questions.map(q => q.id === task.currentId ? { ...q, ...patch } : q) }
}

export function switchQuestion(task: Task, id: string, reading: Place): Task {
  if (task.currentId === id || !task.questions.some(q => q.id === id)) return task
  return { ...task, currentId: id, questions: task.questions.map(q => {
    if (q.id === task.currentId) return { ...q, last: place(reading) }
    if (q.id === id && !q.start) return { ...q, start: place(reading) }
    return q
  }) }
}

export function addEvidence(task: Task, text: string, anchor: Anchor) {
  const q = currentQuestion(task)!
  if (!matches(text, anchor)) throw Error('证据与原文不符，请重新划选。')
  if (q.evidence.some(a => !a.orphaned && sameLocation(a, anchor))) throw Error('这处证据已经关联。')
  if (q.evidence.length >= maxEvidence) throw Error('每题最多关联 32 组证据。')
  return updateCurrent(task, { evidence: [...q.evidence, anchor] })
}
