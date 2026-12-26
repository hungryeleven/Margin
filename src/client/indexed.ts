import { validateRecord, type Storage, type Stored } from '../core/library.ts'

/** One transaction per commit. No awaits between the IDB read and conditional write. */
export class BrowserStore implements Storage {
  private db?: Promise<IDBDatabase>
  private open() {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('margin-reader', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('articles')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(Error('浏览器无法打开本地书库。请允许此文件存储数据。'))
    })
    return this.db
  }
  async ids() {
    const db = await this.open()
    return new Promise<string[]>((resolve, reject) => {
      const req = db.transaction('articles').objectStore('articles').getAllKeys()
      req.onsuccess = () => resolve(req.result.map(String))
      req.onerror = () => reject(req.error)
    })
  }
  private async access(id: string, change?: (old: Stored | null) => Stored) {
    const db = await this.open()
    return new Promise<Stored | null>((resolve, reject) => {
      const tx = db.transaction('articles', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('articles')
      const req = store.get(id)
      let result: Stored | null = null
      req.onsuccess = () => {
        try {
          if (req.result !== undefined) result = validateRecord(id, req.result)
          if (change) {
            result = validateRecord(id, change(result))
            // Do not bump the database version. Keep the first legacy snapshot
            // in the same transaction so quota failure leaves the old book intact.
            if (req.result && req.result.file.version < 3) {
              result.previousFile = JSON.stringify(req.result.file)
            } else if (req.result?.file.version === 3) {
              result.previousV3 = JSON.stringify(req.result.file)
            }
            store.put(result, id)
          }
        } catch (error) { tx.abort(); reject(error) }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error || Error('本地保存中断。'))
    })
  }
  async read(id: string) {
    const record = await this.access(id)
    return record ? { record } : null
  }
  async previous(id: string) {
    const db = await this.open()
    const raw = await new Promise<Stored | undefined>((ok, fail) => {
      const req = db.transaction('articles').objectStore('articles').get(id)
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
    if (!raw) return
    const record = validateRecord(id, raw)
    const snapshot = record.previousV3 ?? record.previousFile
    return raw.file.version < 4 ? raw.file : snapshot && JSON.parse(snapshot)
  }
  async transaction(id: string, change: (old: Stored | null) => Stored) {
    return (await this.access(id, change))!
  }
}
