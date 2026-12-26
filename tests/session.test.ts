import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReadingSession } from '../src/client/session.ts'
import { annotate, createFile, uid } from '../src/core/model.ts'
import { anchorAt } from '../src/core/text.ts'
import type { ReaderPort } from '../src/core/port.ts'

function setup() {
  const file = createFile('Delays', 'Who is still reading?')
  const book = { file, revision: 1, feedbackVersion: 0, recovered: false }
  const sent: string[] = []
  let release!: () => void
  const delay = new Promise<void>(resolve => { release = resolve })
  const port: ReaderPort = {
    async open() { return book },
    async create(file) { return { ...book, file: { ...file, article: { ...file.article, id: uid() } } } },
    async archive() {}, async list() { return { items: [], damaged: [] } },
    async save(_, revision) { await delay; return { revision: revision + 1 } },
    async ask(request) { sent.push(request.question) },
  }
  const session = new ReadingSession(port, book)
  const focus = { anchor: anchorAt(file.article.text, 0, 3), annotationId: null, parentId: null }
  return { session, port, file, sent, focus, release }
}

test('stopping or switching to silent while saving never dispatches a prompt', async () => {
  for (const mode of ['stop', 'silent', 'send']) {
    const { session, file, sent, focus, release } = setup()
    session.update(file)
    const control = new AbortController()
    const result = session.ask(focus, 'Why?', control.signal)
    if (mode === 'stop') control.abort()
    if (mode === 'silent') session.update({ ...file, reading: { ...file.reading, assistance: 'silent' } })
    release()
    assert.equal(await result, mode === 'send')
    assert.deepEqual(sent, mode === 'send' ? ['Why?'] : [])
    assert.equal(session.view.dirty, false)
  }
})

test('saving a conflict copy retires the previous writer, including unmount cleanup', async () => {
  const { session, port, file } = setup()
  let writes = 0
  port.save = async () => { writes++; throw Error('conflict') }
  session.update(file, { delay: 1000 })
  await assert.rejects(session.flush(), /conflict/)
  const book = await session.saveCopy()
  assert.notEqual(book.file.article.id, session.id)
  session.update(file)
  await session.flush()
  assert.equal(session.view.dirty, false)
  assert.equal(writes, 1)
})

test('saving a copy does not silently abandon edits made while the copy was in flight', async () => {
  const { session, file, release } = setup()
  const copying = session.saveCopy()
  session.update(file)
  release()
  await assert.rejects(copying, /新改动/)
  await session.flush()
  assert.equal(session.revision, 2)
})

test('scroll updates do not keep an active write loop alive and a mark still saves immediately', async () => {
  const { session, file, release } = setup()
  session.update(file)
  const saving = session.flush()
  for (let i = 0; i < 100; i++) {
    session.update({ ...file, reading: { ...file.reading, progress: i / 100 } }, { delay: 750, progress: true })
  }
  release()
  await saving
  assert.equal(session.revision, 2)
  assert.equal(session.view.dirty, true)
  session.update(session.doc, { undoable: true })
  await session.flush()
  assert.equal(session.revision, 3)
  assert.equal(session.doc.reading.progress, .99)
  assert.equal(session.view.dirty, false)
})

test('progress queued during a slow save cannot defer the mark required by a pending question', async () => {
  const { session, file, port, focus, release } = setup()
  const save = port.save
  let savedCount = -1
  port.save = async (id, rev, data) => {
    const result = await save(id, rev, data)
    savedCount = data.annotations.length
    return result
  }
  port.ask = async request => {
    assert.equal(request.revision, 3)
    assert.equal(savedCount, 1)
  }
  session.update(file)
  const marked = annotate(file, focus.anchor, 'word')
  session.update(marked, { undoable: true })
  const ask = session.ask({ ...focus, annotationId: marked.annotations[0].id }, 'Why?', new AbortController().signal)
  session.update({ ...marked, reading: { ...marked.reading, progress: .5 } }, { delay: 750, progress: true })
  release()
  assert.equal(await ask, true)
})

test('scroll while offline stays in memory without write retries until explicit recovery', async () => {
  const { session, port, file } = setup()
  let attempts = 0
  port.save = async (_, revision, data) => {
    if (++attempts === 1) throw Error('offline')
    assert.equal(data.reading.progress, .85)
    return { revision: revision + 1 }
  }
  session.update(file)
  await assert.rejects(session.flush(), /offline/)
  session.update({ ...file, reading: { ...file.reading, progress: .85 } }, { delay: 750, progress: true })
  assert.equal(attempts, 1)
  assert.equal(session.doc.reading.progress, .85)
  await session.flush()
  assert.equal(session.view.dirty, false)
  assert.equal(attempts, 2)
})
