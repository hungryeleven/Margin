import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Library, type Storage, type Stored } from '../src/core/library.ts'
import { createFile } from '../src/core/model.ts'
import { linkPreference, rememberLink } from '../src/client/session.ts'

function memory(): Storage {
  const rows = new Map<string, Stored>()
  return {
    ids: async () => [...rows.keys()],
    read: async id => rows.has(id) ? { record: structuredClone(rows.get(id)!) } : null,
    transaction: async (id, change) => {
      const next = change(rows.has(id) ? structuredClone(rows.get(id)!) : null)
      rows.set(id, next)
      return next
    },
  }
}

test('the shelf summary carries the original creation time through grouping, archiving and copies', async () => {
  const shelf = new Library(memory())
  const book = await shelf.create(createFile('Created time', 'A short note about a quiet harbor.'))
  const id = book.file.article.id
  const first = (await shelf.list()).items[0]
  assert.equal(first.createdAt, book.file.article.createdAt)
  assert.equal(first.title, 'Created time')

  await shelf.organize(id, 1, { path: ['Unit 1'], tags: [] })
  const grouped = (await shelf.list()).items[0]
  assert.equal(grouped.createdAt, first.createdAt)
  assert.notEqual(grouped.updatedAt, first.updatedAt, 'grouping updates the edit time, not the creation time')

  const archived = await shelf.archive(id, grouped.revision, true)
  const restored = await shelf.archive(id, archived, false)
  assert.equal(restored, archived + 1)
  const back = (await shelf.list()).items[0]
  assert.equal(back.createdAt, first.createdAt)
  assert.equal(back.archived, false)

  // Importing the same file again never reuses the identity; the copy keeps when it was written.
  const copy = await shelf.create(book.file)
  assert.notEqual(copy.file.article.id, id)
  assert.equal(copy.file.article.createdAt, first.createdAt)
  const items = (await shelf.list()).items
  assert.deepEqual(items.map(item => item.createdAt), [first.createdAt, first.createdAt])
})

test('only a verified session binding is offered a session link', async () => {
  const storage = memory()
  const shelf = new Library(storage)
  await shelf.create(createFile('Plain', 'No companion session here.'))
  const bound = await shelf.create(createFile('Bound', 'A verified companion session.'))
  const unverified = await shelf.create(createFile('Unverified', 'A binding restored from a backup.'))
  await storage.transaction(bound.file.article.id, current => ({ ...current!, sessionId: 'session-1' }))
  await storage.transaction(unverified.file.article.id, current => ({ ...current!, sessionId: 'session-2', bindingUnverified: true }))
  const archived = new Set<string>()
  const items = (await shelf.list(sid => archived.has(sid))).items
  const byTitle = Object.fromEntries(items.map(item => [item.title, item]))
  assert.equal(byTitle.Plain.sessionArchived, undefined)
  assert.equal(byTitle.Plain.bindingUnverified, false)
  assert.equal(byTitle.Bound.sessionArchived, false)
  assert.equal(byTitle.Unverified.sessionArchived, undefined, 'an unverified binding is never treated as linkable')
  assert.equal(byTitle.Unverified.bindingUnverified, true)
  archived.add('session-1')
  assert.equal((await shelf.list(sid => archived.has(sid))).items.find(item => item.title === 'Bound')!.sessionArchived, true)
})

test('archive and restore remember their link choice independently and start off', async t => {
  const values = new Map<string, string>()
  let blocked = false
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { if (blocked) throw Error('disabled'); values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  })
  assert.equal(linkPreference('archive'), false)
  assert.equal(linkPreference('restore'), false)
  rememberLink('archive', true)
  assert.equal(linkPreference('archive'), true)
  assert.equal(linkPreference('restore'), false, 'remembering archive must not touch restore')
  rememberLink('restore', true)
  rememberLink('archive', false)
  assert.equal(linkPreference('archive'), false)
  assert.equal(linkPreference('restore'), true, 'the two choices never overwrite each other')
  rememberLink('restore', false)
  assert.equal(linkPreference('restore'), false)
  // A blocked storage must not stop a manual operation or throw into the page.
  blocked = true
  assert.doesNotThrow(() => rememberLink('archive', true))
  assert.equal(linkPreference('archive'), false)
  values.set('margin.v1.linkArchive', 'unexpected')
  assert.equal(linkPreference('archive'), false, 'only the exact stored value counts')
})
