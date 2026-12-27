import { Library } from '../core/library.ts'
import type { ReaderPort } from '../core/port.ts'
import { BrowserStore } from './indexed.ts'

export interface Connection {
  rpc: {
    call(channel: string, method: string, payload: unknown, signal: AbortSignal): Promise<
      { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }
    >
  }
}

/** `define` is supplied by the standalone page from its embedded list; the shelf itself never needs one. */
export function localPort(define?: ReaderPort['define']): ReaderPort {
  const port: ReaderPort = new Library(new BrowserStore())
  if (define) port.define = define
  return port
}

export function dshPort(connection: Connection): ReaderPort {
  async function rpc<T>(name: string, payload: object): Promise<T> {
    const response = await connection.rpc.call('/margin', name, payload, AbortSignal.timeout(30_000))
    if (!response.ok) {
      if (response.error.code === 'margin/failed') throw Error(response.error.message)
      throw Error('与 DSH 的连接中断，请稍后重试。')
    }
    return response.value as T
  }
  return {
    list: () => rpc('list', {}),
    open: id => rpc('open', { id }),
    previous: id => rpc('previous', { id }),
    organize: (id, revision, source) => rpc('organize', { id, revision, source }),
    create: (file, archived) => rpc('create', { file, archived }),
    save: (id, revision, data) => rpc('save', { id, revision, data }),
    archive: (id, revision, archived, link) => rpc('archive', { id, revision, archived, link }),
    syncArchive: (id, revision) => rpc('syncArchive', { id, revision }),
    ask: request => rpc('ask', request),
    startAuto: (id, revision, rounds) => rpc('startAuto', { id, revision, rounds }),
    stopAuto: (id, token) => rpc('stopAuto', { id, token }),
    state: (id, feedbackVersion) => rpc('state', { id, feedbackVersion }),
    cancel: id => rpc('cancel', { id }),
    unlink: (id, revision) => rpc('unlink', { id, revision }),
    define: words => rpc('define', { words }),
  }
}
