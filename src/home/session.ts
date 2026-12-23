import { z } from 'zod'
import { createSpace, type Workspace, type Fit } from '../spatial/workspace'
import { calibrate, pixelsOf } from '../spatial/interior'
import type { Acquisition } from '../spatial/furniture-source'
import { fetchAsset } from '../spatial/stage'
import { choices, samples, type Choice, type Entry } from './selection'
import { preferred, shopping, sunroom, type Home } from './sunroom'

const url = z
  .string()
  .max(4096)
  .refine((value) => {
    try {
      const u = new URL(value)
      return u.protocol === 'https:' && !u.username && !u.password
    } catch {
      return false
    }
  })
const size = z.number().positive().max(50)
const text = z.string().max(2048).optional()
const entry = z.object({
  id: z.string().min(1).max(4096),
  name: z.string().min(1).max(500),
  href: url,
  description: z.string().max(3000),
  price: z.number().nonnegative().max(1e9).optional(),
  currency: text,
  width: size.optional(),
  depth: size.optional(),
  height: size.optional(),
  color: text,
  material: text,
  seats: z.number().min(0).max(50).optional(),
  sku: text,
  cn: text,
  oldPrice: z.number().optional(),
  promo: text,
  evidence: text,
  observedAt: text,
  sha256: text,
  manual: z.boolean().optional(),
  cornerSides: z.object({ leftWidth: size, rightWidth: size }).optional(),
  measurements: z.record(z.string(), z.number()).optional(),
})
const sourceSchema = z.object({
  entries: z.array(entry).min(1).max(1500),
  kind: z.enum(['snapshot', 'url', 'html']),
  name: z.string().max(200),
  title: text,
  href: url.optional(),
  date: text,
  total: z.number().int().nonnegative().optional(),
  stats: z
    .object({
      pages: z.number().int().nonnegative(),
      bytes: z.number().int().nonnegative(),
      parseMs: z.number().nonnegative(),
      requests: z.number().int().nonnegative(),
      elapsedMs: z.number().nonnegative(),
    })
    .optional(),
  failed: z.number().int().nonnegative().optional(),
  skipped: z.number().int().nonnegative().optional(),
})
export type Source = z.infer<typeof sourceSchema>
export const snapshot = (): Source => ({
  kind: 'snapshot',
  name: '宜家中国',
  entries: samples().map((c) => c.item),
  date: '2026-12-22',
  total: 10,
})
export function webpage(
  data: {
    title: string
    items: Entry[]
    url: string
    total?: number
    stats: Acquisition
    failed: number
    skipped: number
  },
  live: boolean,
): Source {
  return sourceSchema.parse({
    kind: live ? 'url' : 'html',
    entries: data.items,
    name: new URL(data.url).hostname.replace(/^www\./, ''),
    title: data.title,
    href: data.url,
    date: new Date().toISOString(),
    total: data.total,
    stats: data.stats,
    failed: data.failed,
    skipped: data.skipped,
  })
}
export type RoomSession = {
  home: Home
  source: Source
  choices: Choice[]
  world: Workspace
  options: Fit[]
  pixels: ImageData
  blob?: Blob
}
export function arrange(s: Pick<RoomSession, 'world' | 'choices' | 'home'>) {
  const map = new Map(s.choices.map((choice) => [choice.item.id, choice]))
  return s.world.options((key) => preferred(s.home, map.get(key)!))
}
export function prepare(
  home: Home,
  source: Source,
  pixels: ImageData,
  blob?: Blob,
  save?: unknown,
  budgetFen = 2000000,
): RoomSession {
  if (
    !home ||
    typeof home.label !== 'string' ||
    home.label.length > 80 ||
    !['left', 'right'].includes(home.light) ||
    !home.lens ||
    !home.room ||
    typeof home.photo !== 'string' ||
    (blob ? home.photo === 'sunroom-v1' : home.photo !== 'sunroom-v1')
  )
    throw Error('未知的房间或照片来源')
  calibrate(home.room, home.lens)
  const list = source.kind === 'snapshot' ? samples() : choices(sourceSchema.parse(source).entries)
  const world = createSpace(shopping(home, list, budgetFen), save)
  const options = arrange({ home, world, choices: list })
  const first =
    options.find((o) => o.status === 'ready') ?? options.find((o) => o.status === 'unpriced')
  if (!save && first) world.apply({ op: 'trial', key: first.key, pose: first.spot })
  return { home, source, choices: list, world, options, pixels, blob }
}

export async function samplePhoto() {
  return pixelsOf(await (await fetchAsset('/home/sunroom.png')).blob())
}
const cacheKey = 'forma-home/v1'
type Record1 = { v: 1; home: Home; source: Source; save: unknown; budgetFen: number; blob?: Blob }
function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('forma-home-1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('sessions')
    req.onsuccess = () => resolve(req.result)
    req.onblocked = () => reject(Error('请关闭另一页后重新打开本地存档'))
    req.onerror = () => reject(req.error)
  })
}
async function access(mode: 'load' | 'save' | 'clear', data?: Record1) {
  const conn = await db()
  try {
    return await new Promise<Record1 | undefined>((resolve, reject) => {
      const tx = conn.transaction('sessions', mode === 'load' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('sessions')
      const read = mode === 'load' ? store.get(cacheKey) : undefined
      if (mode === 'save') store.put(data, cacheKey)
      if (mode === 'clear') store.delete(cacheKey)
      tx.oncomplete = () => resolve(read?.result as Record1 | undefined)
      tx.onabort = () => reject(tx.error ?? Error('本地存档未写入'))
    })
  } finally {
    conn.close()
  }
}
/** One serial writer prevents an earlier photo decode or transaction from
 * replacing a newer workspace. User-selected photos stay in this browser. */
export class LocalSessions {
  private tail = Promise.resolve()
  private token = 0
  status = '未写入'
  async load() {
    const s = await access('load')
    if (!s) return
    if (s.v !== 1) throw Error('不支持此版本的本机存档')
    const source = s.source?.kind === 'snapshot' ? snapshot() : sourceSchema.parse(s.source)
    const photo = s.blob
    if (photo && !(photo instanceof Blob)) throw Error('本机照片记录格式不正确')
    const pixels = photo ? await pixelsOf(photo) : await samplePhoto()
    if (photo && (await photoId(photo)) !== s.home.photo) throw Error('照片与标定不匹配')
    const session = prepare(s.home, source, pixels, photo, s.save, s.budgetFen)
    this.status = '已从本机恢复'
    return session
  }
  async save(state: RoomSession) {
    const token = ++this.token
    const data: Record1 = {
      v: 1,
      home: state.home,
      source: state.source,
      save: state.world.save(),
      budgetFen: state.world.definition.budgetFen,
      blob: state.blob,
    }
    this.status = '正在写入'
    this.tail = this.tail
      .catch(() => {})
      .then(async () => {
        if (token !== this.token) return
        try {
          await access('save', data)
          if (token === this.token) this.status = '已保存在此浏览器'
        } catch (e) {
          this.status = '无法保存'
          throw e
        }
      })
    return this.tail
  }
  async clear() {
    this.token++
    await this.tail.catch(() => {})
    await access('clear')
    this.status = '已移除本机存档'
  }
}
export async function photoId(photo: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await photo.arrayBuffer())
  return 'local-' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}
export const initial = async () => prepare(sunroom, snapshot(), await samplePhoto())
