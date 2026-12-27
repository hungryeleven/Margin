import text from '../../examples/What the Tide Leaves Behind.txt'
import repair from '../../examples/What the Repair Table Could Not Count.txt'
import questions from '../../examples/Repair Table - Questions.txt'
import { annotate, createFile, type ReadingFile } from '../core/model.ts'
import { buildTask, parseQuestions } from '../core/questions.ts'
import { anchorAt } from '../core/text.ts'
import { exampleNotes } from '../core/reviewEvidence.ts'

export function practiceFile() {
  const file = createFile('What the Repair Table Could Not Count', repair.trim().replaceAll('\r\n', '\n'),
    'extensive', '逐题阅读，给自己的选择找一处原文证据。')
  file.task = buildTask(parseQuestions(questions).items, 'training', file.reading)
  return file
}

export const sampleTitle = 'What the Tide Leaves Behind'
export const sampleText = text.trim().replaceAll('\r\n', '\n')
// The built-in example (also shipped in 0.1) isn't a reader encounter.
// Any deliberate edit, lookup or review of it brings it into the wordbook.
export function personalMarks(file: ReadingFile): ReadingFile {
  if (file.article.text !== sampleText) return file
  return { ...file, annotations: file.annotations.filter(mark => !(mark.type === 'word' &&
    mark.anchor.quote === 'receded' && mark.note === exampleNotes.receded && mark.createdAt === mark.updatedAt &&
    !mark.interpretation && !mark.review && !mark.vocabulary && !mark.resolved)) }
}
export function sampleFile() {
  let file = createFile(sampleTitle, sampleText, 'extensive', '找出作者对海岸的看法发生了什么变化。')
  const mark = (quote: string) => {
    const start = sampleText.indexOf(quote)
    return anchorAt(sampleText, start, start + quote.length)
  }
  file = annotate(file, mark('She had other plans.'), 'key', exampleNotes['She had other plans.'])
  file = annotate(file, mark('receded'), 'word', exampleNotes.receded)
  return annotate(file, mark('The tide had receded so slowly that, had we been standing there all night, we might never have noticed it moving.'), 'sentence')
}
