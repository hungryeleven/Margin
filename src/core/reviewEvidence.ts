import type { Feedback, Mark } from './model.ts'
import { autoQuestion, vocabularyQuestion } from './wordReview.ts'
import { uniqueQuoteStart } from './text.ts'

// These notes predate provenance fields. A lookup can change updatedAt
// without changing a single word of the example note.
export const exampleNotes = {
  'She had other plans.': '她想教的，和我想学的一样吗？',
  receded: '看看上下文，海水是靠近还是退远？',
}
export function matchesExampleNote(mark: Mark) {
  const quote = mark.anchor.quote
  return (quote === 'She had other plans.' || quote === 'receded') && mark.note === exampleNotes[quote]
}

// One submitted question can produce several notes. Older notes may have no
// turn identifier. Never turn a note count into an estimate of questions.
export function feedbackOrigin(note: Feedback) {
  if (note.question === autoQuestion) return 'automatic'
  if (note.question === vocabularyQuestion) return 'vocabulary'
  if (note.wordIds || !note.turnId || !note.question.trim()) return 'unknown'
  return 'manual'
}

export function reviewActivity(feedback: Feedback[]) {
  const turns = { manual: new Set<string>(), automatic: new Set<string>(), vocabulary: new Set<string>() }
  let uncountedNotes = 0
  for (const note of feedback) {
    const origin = feedbackOrigin(note)
    if (!note.turnId || origin === 'unknown') uncountedNotes++
    else turns[origin].add(note.turnId)
  }
  return { manualTurns: turns.manual.size, automaticBatches: turns.automatic.size,
    vocabularyBatches: turns.vocabulary.size, uncountedNotes }
}

// A model-provided heading alone is never evidence. Only show a separately
// attributed passage when its whole text can be located unambiguously.
export function reviewExcerpt(text: string, message: string) {
  const block = message.split(/\r?\n(?:[ \t]*\r?\n)+/u, 1)[0]
  const match = /^原文摘录\r?\n([^\r\n]{1,400})$/u.exec(block)
  if (!match) return
  const quote = match[1].trim()
  const start = uniqueQuoteStart(text, quote)
  if (start < 0) return
  return { quote: text.slice(start, start + quote.length), start, rest: message.slice(block.length).trim() }
}
