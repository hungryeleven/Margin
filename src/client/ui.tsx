import * as React from 'react'
import { useEffect, useRef } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import type { Kind, ReadingFile } from '../core/model.ts'
import { labels } from '../core/model.ts'
import { preference } from './session.ts'

export interface Preferences {
  theme: 'paper' | 'night' | 'system'
  font: 'serif' | 'sans' | 'georgia'
  size: number
  leading: number
  width: number
  numbers: boolean
}
export const defaults: Preferences = { theme: 'paper', font: 'serif', size: 20, leading: 1.82, width: 680, numbers: true }
export function loadPreferences(): Preferences {
  try {
    const p = JSON.parse(preference('type') ?? '{}')
    if (p.size >= 16 && p.size <= 30 && p.leading >= 1.4 && p.leading <= 2.3 && p.width >= 500 &&
      p.width <= 860 && ['paper', 'night', 'system'].includes(p.theme) && ['serif', 'sans', 'georgia'].includes(p.font)) return p
  } catch { /* reset invalid local preferences */ }
  return defaults
}
export function IconButton({ label, icon: Icon, active, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string; icon?: LucideIcon; active?: boolean
}) {
  return <button type="button" aria-label={label} title={label} {...props}
    className={'icon' + (active ? ' active' : '') + (props.className ? ' ' + props.className : '')}>
    {Icon && <Icon size={18} aria-hidden="true" />}{children}
  </button>
}
export function Dot({ kind }: { kind: Kind }) { return <i className={'dot ' + kind} aria-hidden="true"/> }
export function Tag({ kind }: { kind: Kind }) {
  return <span className="tag"><Dot kind={kind}/>{labels[kind]}</span>
}
export function Dialog({ title, close, children, size = 'regular' }: {
  title: string; close(): void; children: React.ReactNode; size?: 'regular' | 'wide' | 'small'
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className={'window ' + size} aria-label={title}
    onCancel={e => { e.preventDefault(); close() }}
    onMouseDown={e => {
      if (e.target !== ref.current) return
      const r = ref.current!.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
    }}>
    <header className="modal-title"><h2>{title}</h2><IconButton label="关闭" icon={X} onClick={close}/></header>
    {children}
  </dialog>
}
export function elapsed(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .slice(seconds >= 3600 ? 0 : 1).map(n => String(n).padStart(2, '0')).join(':')
}
/** Local wall-clock text for a stored instant, independent of the UI locale. */
export function localStamp(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function download(doc: ReadingFile) {
  downloadJSON(doc.article.title.slice(0, 90) + '.margin.json', JSON.stringify(doc))
}
export function downloadJSON(name: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
export function Brand({ size = 28 }: {size?: number}) {
  return <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <path d="M3 5.5c4.2 0 8 .9 11.2 3.7V27C11 24.6 7 23.5 3 23.5zM29 5.5c-4.2 0-8 .9-11.2 3.7V27c3.2-2.4 7.2-3.5 11.2-3.5z" fill="currentColor"/>
    <path d="M21 4.9 25.5 3v12.1L23.3 14 21 16.7z" fill="var(--clay, #c1683b)" />
  </svg>
}

export function useOutside(ref: React.RefObject<HTMLElement | null>, dismiss: () => void) {
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !ref.current?.parentElement?.contains(event.target)) dismiss()
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') dismiss() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [dismiss, ref])
}
