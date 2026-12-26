import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { watchSidebar, type SidebarHost } from '../src/client/sidebar.ts'
import { nativeSessions, type NativeHost } from '../src/host/native.ts'

function layout() {
  const listeners = new Set<() => void>()
  const info = { sidebar: 345, viewportWidth: 1500, narrowExpanded: false }
  let panelInfo = { activePanelId: null as string | null }
  const store = {
    getSnapshot: () => ({ panelInfo, layoutInfo: info }),
    actions: { setSidebar(n: number) { info.sidebar = n } },
  }
  let toggles = 0, shared = true
  const host: SidebarHost = {
    layout: {
      panelInfo: {
        getSnapshot: () => shared ? panelInfo : { ...panelInfo },
        subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
      },
      toggleSidebar() {
        toggles++
        if (info.viewportWidth < 1024) info.narrowExpanded = !info.narrowExpanded
        else info.sidebar = info.sidebar ? 0 : 280
        listeners.forEach(fn => fn())
      },
    },
    slots: { entries: () => [{ children: { sidebar: {} }, store: { create: () => store } }] },
  }
  async function go(id: string | null) {
    panelInfo = { activePanelId: id }
    listeners.forEach(fn => fn())
    await Promise.resolve()
  }
  return { info, host, go, count: () => toggles, unknown: () => { shared = false } }
}
test('one sidebar decision per visit, restores native width and honours manual changes', async () => {
  const { host, go, info, count } = layout()
  let enabled = true
  const stop = watchSidebar(host, () => enabled)
  await go('margin')
  assert.equal(info.sidebar, 0)
  await go('margin')
  assert.equal(count(), 1)
  await go('other')
  assert.equal(info.sidebar, 345)
  host.layout.toggleSidebar()
  await go('margin')
  assert.equal(info.sidebar, 0)
  host.layout.toggleSidebar()
  await go('margin')
  assert.equal(info.sidebar, 280)
  await go(null)
  assert.equal(info.sidebar, 0)
  enabled = false
  host.layout.toggleSidebar()
  await go('margin')
  stop()
  assert.equal(info.sidebar, 280)
})
test('narrow sidebar uses its own override, unknown snapshots never toggle', async () => {
  const { host, go, info, count, unknown } = layout()
  info.viewportWidth = 950
  info.narrowExpanded = true
  const stop = watchSidebar(host, () => true)
  await go('margin')
  assert.equal(info.narrowExpanded, false)
  await go(null)
  assert.equal(info.narrowExpanded, true)
  assert.equal(info.sidebar, 345)
  unknown()
  await go('margin')
  stop()
  assert.equal(count(), 2)
})
test('DSH grouping is path-based, preserves legacy cwd and rejects missing or changed sessions', async t => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'margin-workspace-')))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const sessionIds: string[] = []
  const group = { id: 'unique', sessionIds, path: folder, async attachSession(id: string) { sessionIds.push(id) } }
  const archivedSessionIds: string[] = []
  let created = 0, released = 0
  const host: NativeHost = {
    workspaceRegistry: {
      async create(path, label) { assert.equal(path, folder); assert.equal(label, 'Margin'); created++; return group },
      archivedSessionIds,
      async archiveSession(id) { archivedSessionIds.push(id) },
      async unarchiveSession(id) { archivedSessionIds.splice(archivedSessionIds.indexOf(id), 1) },
    },
    sessionQuery: { async observeSession(id) {
      if (id === 'gone') throw Object.assign(Error(), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
      if (id === 'io') throw Error('disk')
      return {
        header: { id, cwd: id === 'legacy' ? tmpdir() : folder },
        projections: { values: { agentPreset: id === 'wrong' ? 'other' : 'margin' } },
        [Symbol.dispose]() { released++ },
      }
    } },
    sessionController: {
      async create(args) {
        assert.deepEqual(args, { agentPreset: 'margin', workspaceId: group.id })
        sessionIds.push('s')
        return { sessionId: 's', agentPreset: args.agentPreset }
      },
      async rename() { throw Error('nonessential') }, async prompt() {}, cancel() {}, async updateQueue() {},
    },
    agents: { get: () => undefined },
  }
  const sessions = nativeSessions(host, folder)
  assert.equal(created, 0)
  await sessions.prepare!('legacy')
  assert.equal(created, 0)
  assert.equal(await sessions.create('Reader'), 's')
  sessionIds.length = 0
  await sessions.prepare!('s')
  assert.deepEqual(sessionIds, ['s'])
  await sessions.setArchived!('s', true)
  await assert.rejects(sessions.prepare!('s'), /归档/)
  await sessions.setArchived!('s', false)
  assert.equal(sessions.archived!('s'), false)
  await assert.rejects(sessions.setArchived!('wrong', true), /Margin/)
  await assert.rejects(sessions.prepare!('gone'), /重连/)
  await assert.rejects(sessions.prepare!('io'), /原绑定已保留/)
  assert.equal(released, 6)
  assert.deepEqual(archivedSessionIds, [])
  const removed: string[] = []
  host.agents.get = () => ({ status: 'running', inbox: {
    nextTurn: [{ id: 'not-ours', source: { kind: 'user', rpcId: 'other' } }],
    nextStep: [{ id: 'retry', source: { kind: 'retry', rpcId: 'ours' } }, { id: 'ours-item', source: { kind: 'user', rpcId: 'ours' } }],
  } })
  host.sessionController.updateQueue = async req => {
    assert.deepEqual(req, { sessionId: 's', itemId: 'ours-item', action: { kind: 'remove' } })
    removed.push(req.itemId)
  }
  assert.equal(await sessions.withdraw!('s', 'no-match'), false)
  assert.equal(await sessions.withdraw!('s', 'ours'), true)
  assert.deepEqual(removed, ['ours-item'])
})
