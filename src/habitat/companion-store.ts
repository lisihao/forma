import { remoteFile } from './remote-assets'
import type { RemoteReference } from './remote-companion'

export type CompanionInfo = {
  key: string
  actor: 'splat-gnm' | 'vrm'
  name: string
  format: 'spz' | 'vrm' | 'glb' | 'rigged-glb' | 'ply' | 'splat' | 'sog' | 'rad'
  bytes: number
  points?: number
  grip?: boolean
  pedestal?: boolean
  remote?: RemoteReference
}
export type CompanionRecord = { info: CompanionInfo; file?: Blob; rig?: unknown }
export type CompanionSnapshot = { items: CompanionInfo[]; selected?: string }

const formats = new Set(['spz', 'vrm', 'glb', 'rigged-glb', 'ply', 'splat', 'sog', 'rad'])
const id = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/.test(value)
const validName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f]/.test(value)

/** Check each persisted value as untrusted input and discard undeclared fields. */
function cleanInfo(input: CompanionInfo): CompanionInfo {
  if (!input || typeof input !== 'object' || !id(input.key) || !validName(input.name))
    throw Error('伴侣条目的名称或标识无效。')
  if (!formats.has(input.format) || !['splat-gnm', 'vrm'].includes(input.actor))
    throw Error('伴侣条目的格式无效。')
  if (
    (input.actor === 'vrm') !==
      (input.format === 'vrm' || input.format === 'glb' || input.format === 'rigged-glb') ||
    !Number.isSafeInteger(input.bytes) ||
    input.bytes < 0 ||
    (input.format !== 'vrm' && input.bytes > 128_000_000) ||
    (input.points !== undefined &&
      (!Number.isSafeInteger(input.points) || input.points < 1 || input.points > 1_000_000)) ||
    (input.grip !== undefined && typeof input.grip !== 'boolean') ||
    (input.pedestal !== undefined && typeof input.pedestal !== 'boolean')
  )
    throw Error('伴侣条目的元数据无效。')
  let remote: RemoteReference | undefined
  if (input.remote !== undefined) {
    if (!input.remote || typeof input.remote !== 'object' || typeof input.remote.url !== 'string')
      throw Error('伴侣远程引用无效。')
    const model = remoteFile(input.remote.url)
    if (model.kind !== input.format) throw Error('伴侣格式与远程引用不一致。')
    let rigUrl: string | undefined
    if (input.remote.rigUrl !== undefined) {
      if (typeof input.remote.rigUrl !== 'string' || input.format !== 'spz')
        throw Error('远程骨骼引用无效。')
      const rig = remoteFile(input.remote.rigUrl)
      if (rig.kind !== 'rig') throw Error('远程骨骼引用无效。')
      rigUrl = rig.url
    }
    remote = { url: model.url, ...(rigUrl ? { rigUrl } : {}) }
  } else if (
    (input.format !== 'spz' &&
      input.format !== 'vrm' &&
      !(input.format === 'rigged-glb' && /\.glb$/i.test(input.name))) ||
    !input.bytes
  )
    throw Error('本地伴侣需要有效的 SPZ、VRM 或私有绑骨 GLB。')
  return {
    key: input.key,
    actor: input.actor,
    name: input.name,
    format: input.format,
    bytes: input.bytes,
    ...(input.points !== undefined ? { points: input.points } : {}),
    ...(input.grip !== undefined ? { grip: input.grip } : {}),
    ...(input.pedestal !== undefined ? { pedestal: input.pedestal } : {}),
    ...(remote ? { remote } : {}),
  }
}

type Body = { file: Blob; rig?: unknown }
type Stores = { info: IDBObjectStore; body: IDBObjectStore; settings: IDBObjectStore }

/** Independent connections are closed at transaction completion. This avoids
 * blocking upgrades in another tab and keeps binary data out of list reads. */
export class CompanionStore {
  private readonly name: string
  private readonly factory: IDBFactory | null | undefined
  constructor(name = 'forma-companions-v1', factory?: IDBFactory | null) {
    this.name = name
    this.factory = factory
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      let factory: IDBFactory | null | undefined
      try {
        factory = this.factory === undefined ? globalThis.indexedDB : this.factory
        if (!factory) throw Error('此浏览器无法使用 IndexedDB。')
        const request = factory.open(this.name, 1)
        let finished = false
        const timer = setTimeout(() => fail(Error('打开伴侣库超时。')), 8000)
        const fail = (error: unknown) => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          reject(error)
        }
        request.onupgradeneeded = () => {
          if (finished) return request.transaction?.abort()
          const db = request.result
          db.createObjectStore('info', { keyPath: 'key' })
          db.createObjectStore('body')
          db.createObjectStore('settings')
        }
        request.onblocked = () => fail(Error('伴侣库被另一页面阻塞，请关闭旧页面后重试。'))
        request.onerror = () => fail(request.error ?? Error('无法打开伴侣库。'))
        request.onsuccess = () => {
          const db = request.result
          if (finished) return db.close()
          finished = true
          clearTimeout(timer)
          db.onversionchange = () => db.close()
          resolve(db)
        }
      } catch (error) {
        reject(error)
      }
    })
  }

  private async transact<T>(
    mode: IDBTransactionMode,
    execute: (stores: Stores, done: (result: T) => void, fail: (error: unknown) => void) => void,
  ): Promise<T> {
    const db = await this.open()
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(['info', 'body', 'settings'], mode)
        const stores = {
          info: tx.objectStore('info'),
          body: tx.objectStore('body'),
          settings: tx.objectStore('settings'),
        }
        let value: T
        let failure: unknown
        const fail = (error: unknown) => {
          failure = error
          try {
            tx.abort()
          } catch {
            reject(error)
          }
        }
        tx.oncomplete = () => resolve(value)
        tx.onabort = () => reject(failure ?? tx.error ?? Error('伴侣库事务已中止。'))
        tx.onerror = () => {
          // onabort carries the transaction's original error.
        }
        try {
          execute(stores, (result) => (value = result), fail)
        } catch (error) {
          fail(error)
        }
      })
    } finally {
      db.close()
    }
  }

  async load(): Promise<CompanionSnapshot> {
    return this.transact('readonly', ({ info, settings }, done, fail) => {
      const list = info.getAll()
      const selection = settings.get('selected')
      selection.onsuccess = () => {
        try {
          const items = (list.result as CompanionInfo[]).map(cleanInfo)
          const selected = selection.result
          if (selected !== undefined && (!id(selected) || !items.some((item) => item.key === selected)))
            throw Error('伴侣库中的选择无效。')
          done({ items, ...(selected ? { selected } : {}) })
        } catch (error) {
          fail(error)
        }
      }
    })
  }

  async read(key: string): Promise<CompanionRecord | undefined> {
    if (!id(key)) throw Error('伴侣标识无效。')
    return this.transact('readonly', ({ info, body }, done, fail) => {
      const saved = info.get(key)
      const contents = body.get(key)
      contents.onsuccess = () => {
        try {
          if (saved.result === undefined) return done(undefined)
          const item = cleanInfo(saved.result as CompanionInfo)
          if (item.remote) return done({ info: item })
          const value = contents.result as Body | undefined
          if (!value || !(value.file instanceof Blob) || value.file.size !== item.bytes)
            throw Error('本地伴侣文件缺失或大小不符。')
          done({ info: item, file: value.file, ...(value.rig !== undefined ? { rig: value.rig } : {}) })
        } catch (error) {
          fail(error)
        }
      }
    })
  }

  async save(entry: CompanionRecord): Promise<void> {
    const info = cleanInfo(entry?.info)
    if (!info.remote && (!(entry.file instanceof Blob) || entry.file.size !== info.bytes))
      throw Error('本地伴侣文件缺失或大小不符。')
    await this.transact<void>('readwrite', ({ info: list, body, settings }) => {
      list.put(info)
      if (info.remote) body.delete(info.key)
      else
        body.put({ file: entry.file, ...(entry.rig !== undefined ? { rig: entry.rig } : {}) }, info.key)
      settings.put(info.key, 'selected')
    })
  }

  async select(key?: string): Promise<void> {
    if (key !== undefined && !id(key)) throw Error('伴侣标识无效。')
    await this.transact<void>('readwrite', ({ info, settings }, _done, fail) => {
      if (key === undefined) return void settings.delete('selected')
      const candidate = info.getKey(key)
      candidate.onsuccess = () => {
        if (candidate.result === undefined) return fail(Error('伴侣条目不存在。'))
        settings.put(key, 'selected')
      }
    })
  }

  async remove(key: string): Promise<void> {
    if (!id(key)) throw Error('伴侣标识无效。')
    await this.transact<void>('readwrite', ({ info, body, settings }) => {
      info.delete(key)
      body.delete(key)
      const selected = settings.get('selected')
      selected.onsuccess = () => {
        if (selected.result === key) settings.delete('selected')
      }
    })
  }

  async update(key: string, patch: { grip?: boolean; pedestal?: boolean }): Promise<void> {
    if (!id(key)) throw Error('伴侣标识无效。')
    if (
      !patch ||
      (patch.grip !== undefined && typeof patch.grip !== 'boolean') ||
      (patch.pedestal !== undefined && typeof patch.pedestal !== 'boolean')
    )
      throw Error('伴侣更新内容无效。')
    await this.transact<void>('readwrite', ({ info }, _done, fail) => {
      const saved = info.get(key)
      saved.onsuccess = () => {
        try {
          if (saved.result === undefined) throw Error('伴侣条目不存在。')
          const old = cleanInfo(saved.result as CompanionInfo)
          info.put(
            cleanInfo({
              ...old,
              ...(patch.grip !== undefined ? { grip: patch.grip } : {}),
              ...(patch.pedestal !== undefined ? { pedestal: patch.pedestal } : {}),
            }),
          )
        } catch (error) {
          fail(error)
        }
      }
    })
  }
}
