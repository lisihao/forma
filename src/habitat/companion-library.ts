import type { ActorSource } from './splat-package'
import type { CompanionInfo, CompanionRecord, CompanionStore } from './companion-store'

type Storage = Pick<CompanionStore, 'load' | 'save' | 'read' | 'select' | 'remove' | 'update'>

const errorText = (cause: unknown) =>
  cause instanceof Error && cause.name === 'QuotaExceededError'
    ? '浏览器存储空间不足'
    : cause instanceof Error && cause.name === 'SecurityError'
      ? '浏览器禁止访问本地存储'
      : cause instanceof Error
        ? cause.message
        : '本机存储不可用'

/** Chromium can share an origin across file: documents. A replacement at the
 * same path can carry different assets even when its world JSON is identical.
 * Include the original asset before restoring any private browser selection. */
export async function libraryDatabase(
  portable?: string,
  original?: ActorSource,
  path = globalThis.location?.pathname,
) {
  if (portable === undefined) return 'forma-companions-v1'
  if (!globalThis.crypto?.subtle || !path) throw Error('当前文件环境无法隔离伴侣库')
  const hash = async (input: BufferSource) => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
    return Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('')
  }
  // Avoid another model-sized buffer on top of the decoder's working set.
  const file = original && !original.remote && original.file
  const parts: string[] = []
  if (file) {
    const chunk = 4 * 1024 * 1024
    for (let at = 0; at < file.size; at += chunk)
      parts.push(await hash(await file.slice(at, at + chunk).arrayBuffer()))
  }
  const data = JSON.stringify([
    path,
    portable,
    original?.id,
    original?.remote,
    original?.splat?.rig,
    parts,
  ])
  return 'forma-companions-v1-' + (await hash(new TextEncoder().encode(data)))
}

function uniqueKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return (
    Date.now().toString(36) + '-' + Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
  )
}

/** Only a failed/pending write holds an extra file. Remote models never enter
 * this queue. Selection and deletion use the same writer as the initial save. */
export class CompanionLibrary {
  readonly items = new Map<string, CompanionInfo>()
  private readonly keys = new WeakMap<ActorSource, string>()
  private readonly temporary = new Map<string, CompanionRecord>()
  private store?: Storage
  private tail = Promise.resolve()
  private pending = 0
  selected?: string
  warning = ''
  changed = () => {}

  get state() {
    return this.pending ? 'saving' : !this.store || this.temporary.size ? 'memory' : 'ready'
  }

  async open(connect: () => Promise<Storage>) {
    try {
      const store = await connect()
      const snapshot = await store.load()
      this.store = store
      this.selected = snapshot.selected
      for (const item of snapshot.items) this.items.set(item.key, item)
    } catch (error) {
      this.warning = errorText(error) + '。新导入的伴侣仅本次会话可用。'
    }
  }

  private write(task: (store: Storage) => Promise<void>) {
    const store = this.store
    if (!store) return Promise.resolve()
    this.pending++
    this.changed()
    const work = this.tail
      .then(() => task(store))
      .then(() => {
        if (!this.temporary.size) this.warning = ''
      })
      .finally(() => {
        this.pending--
        this.changed()
      })
    this.tail = work.catch((error) => {
      this.warning = errorText(error) + '。未保存的更改仅本次会话有效。'
      this.changed()
    })
    return work
  }

  key(source?: ActorSource) {
    return source && this.keys.get(source)
  }

  get(source?: ActorSource) {
    const key = this.key(source)
    return key ? this.items.get(key) : undefined
  }

  bind(source: ActorSource, key: string) {
    if (!this.items.has(key)) throw Error('伴侣条目已删除。')
    this.keys.set(source, key)
  }

  async read(key: string) {
    await this.tail
    if (!this.items.has(key)) throw Error('伴侣条目已删除。')
    const record = this.temporary.get(key) ?? (await this.store?.read(key))
    if (!record || record.info.key !== key) throw Error('未找到已保存的伴侣，请重新导入。')
    return record
  }

  // This runs after validation and the caller's cancellation/revision check.
  // A fresh import gets a new key even if another file has the same name.
  add(source: ActorSource, grip?: boolean) {
    const { id, file, remote, splat } = source
    if (!file || (id !== 'splat-gnm' && id !== 'vrm')) return
    const previous =
      remote &&
      [...this.items.values()].find(
        (item) => item.remote?.url === remote.url && item.remote.rigUrl === remote.rigUrl,
      )
    const key = previous?.key ?? uniqueKey()
    const format = source.private
      ? 'rigged-glb'
      : (file.name.split('.').at(-1)!.toLowerCase() as CompanionInfo['format'])
    const info: CompanionInfo = {
      key,
      actor: id,
      name: file.name,
      format,
      bytes: file.size,
      points: splat?.count,
      grip:
        grip ??
        (format === 'glb' || format === 'rigged-glb' || (splat && !splat.rig) ? false : undefined),
      pedestal: previous?.pedestal,
      ...(remote ? { remote: { url: remote.url, rigUrl: remote.rigUrl } } : {}),
    }
    const record: CompanionRecord = remote ? { info } : { info, file, rig: splat?.rig }
    this.items.set(key, info)
    this.keys.set(source, key)
    this.selected = key
    this.temporary.set(key, record)
    void this.write(async (store) => {
      await store.save(record)
      if (this.temporary.get(key) === record) this.temporary.delete(key)
    })
    this.changed()
  }

  select(source?: ActorSource) {
    const key = this.get(source)?.key
    if (key === this.selected) return
    this.selected = key
    void this.write(async (store) => {
      // A failed file write cannot leave a pointer to a non-existent record.
      await store.select(key && this.temporary.has(key) ? undefined : key)
    })
    this.changed()
  }

  update(source: ActorSource | undefined, patch: Pick<CompanionInfo, 'grip' | 'pedestal'>) {
    const info = this.get(source)
    if (
      !info ||
      ((patch.grip === undefined || info.grip === patch.grip) &&
        (patch.pedestal === undefined || info.pedestal === patch.pedestal))
    )
      return
    Object.assign(info, patch)
    void this.write(async (store) => {
      if (!this.temporary.has(info.key)) await store.update(info.key, patch)
    })
    this.changed()
  }

  async remove(key: string) {
    if (!this.items.has(key)) return
    // Do not claim deletion of a durable entry until its transaction commits.
    await this.write((store) => store.remove(key))
    this.temporary.delete(key)
    if (this.store && !this.temporary.size) this.warning = ''
    this.items.delete(key)
    if (this.selected === key) this.selected = undefined
    this.changed()
  }
}
