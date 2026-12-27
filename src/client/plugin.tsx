import * as React from 'react'
import { setOfflineProvider } from '../core/dictionary.ts'
import { App } from './App.tsx'
import { dshPort, type Connection } from './port.ts'
import { Brand } from './ui.tsx'
import { watchSidebar, type SidebarHost } from './sidebar.ts'

type Client = SidebarHost & {
  effect(setup: () => (() => void), label: string): void
  connection: Connection
  slots: {
    inject(name: string, apply: () => unknown): void
    register(info: object, component: React.ComponentType<{ size?: number }>): unknown
  }
}
export const inject = ['slots', 'connection', 'layout']
export function apply(ctx: Client) {
  const port = dshPort(ctx.connection)
  // The host owns the full list; the client only forwards exact headwords.
  setOfflineProvider(port.define?.bind(port))
  ctx.effect(() => watchSidebar(ctx), 'Margin: sidebar during a reading visit')
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'margin', order: 8, label: () => 'Margin',
  }, ({ size }) => <Brand size={size ?? 18}/>))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'margin' }, () => <App port={port}/>))
}
