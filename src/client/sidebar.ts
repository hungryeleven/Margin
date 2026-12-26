import { preference } from './session.ts'

type Panel = { activePanelId: string | null }
interface Geometry { sidebar: number; viewportWidth: number; narrowExpanded: boolean }
interface LayoutStore {
  getSnapshot(): { panelInfo: Panel; layoutInfo: Geometry }
  actions?: { setSidebar?(width: number): void }
}
export interface SidebarHost {
  layout: {
    panelInfo: { getSnapshot(): Panel; subscribe(fn: () => void): () => void }
    toggleSidebar(): void
  }
  slots: {
    entries(key: string): { children?: Record<string, unknown>; store?: { create?(): LayoutStore } }[]
  }
}

export function autoSidebar() { return preference('autoSidebar') !== 'off' }

// rc.4 publishes its shared root store through the registered layout slot.
// A different renderer or a factory returning a fresh store must fail closed.
function current(host: SidebarHost) {
  const roots = host.slots.entries('root')
  if (roots.length !== 1 || !roots[0].children?.sidebar || !host.slots.entries('sidebar').length) return
  const store = roots[0].store?.create?.()
  const state = store?.getSnapshot()
  if (!store || !state || state.panelInfo !== host.layout.panelInfo.getSnapshot()) return
  const info = state.layoutInfo
  if (!info || !Number.isFinite(info.sidebar) || info.sidebar < 0 || !Number.isFinite(info.viewportWidth) ||
    info.viewportWidth <= 0 || typeof info.narrowExpanded !== 'boolean') return
  const narrow = info.viewportWidth < 1024
  return { store, narrow, width: info.sidebar, expanded: narrow ? info.narrowExpanded : info.sidebar > 0 }
}

export function watchSidebar(host: SidebarHost, enabled = autoSidebar) {
  let inside = false, disposed = false
  let before: ReturnType<typeof current>
  function restore() {
    const saved = before
    before = undefined
    if (!saved) return
    const live = current(host)
    if (!live || live.store !== saved.store) return
    // Native resizing drops a narrow override. Do not open an overlay on a
    // newly narrowed window, but preserve a wide preference across a resize.
    if (live.narrow === saved.narrow && live.expanded !== saved.expanded) host.layout.toggleSidebar()
    if (!saved.narrow && saved.width > 0 && (live.narrow || !live.expanded)) {
      live.store.actions?.setSidebar?.(saved.width)
    }
  }
  function visit() {
    if (disposed) return
    const active = host.layout.panelInfo.getSnapshot().activePanelId === 'margin'
    if (active === inside) return
    inside = active
    try {
      if (!inside) return restore()
      if (!enabled()) return
      before = current(host)
      if (before?.expanded) host.layout.toggleSidebar()
    } catch { before = undefined } // unknown layout, leave it under native control
  }
  const stop = host.layout.panelInfo.subscribe(() => queueMicrotask(visit))
  visit()
  return () => {
    disposed = true
    stop()
    try { restore() } catch { /* layout is already being disposed */ }
  }
}
