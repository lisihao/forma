import { z } from 'zod'
import { readBounded, schema as forge } from '../../plugins/forge-sculta/artifact'
import { readEmbeddedModel } from '../composer/world-resources'
import { boxSize } from '../physics/schema'
import type { HabitatSpec } from '../composer/habitat'
import { hasLocalBackend } from '../site-url'
import { inspectGlb } from '../spatial/embedded-glb'
import { offlinePlayer, preloadSimreadyIndex, simreadyEntry } from './simready'

// Only this small, content-pinned receipt crosses the Workspace/World IR boundary.
// Binary data belongs to the disk cache, IndexedDB, or the portable resource table.
import { SIMREADY_WIDGET } from './uri'
export { SIMREADY_WIDGET }
export class MissingSimreadyModel extends Error {}
const maxBytes = 256 * 1024 * 1024
const digest = z.string().regex(/^[0-9a-f]{64}$/)
export const glbReceipt = z.strictObject({
  source: z.string().refine((uri) => !!simreadyEntry(uri), '未收录的 SimReady 资产'),
  sha256: digest,
  bytes: z.int().positive().max(maxBytes),
})
export const glbConfig = glbReceipt.extend({ position: forge.shape.position.unwrap() })
export type GlbReceipt = z.infer<typeof glbReceipt>
export type GlbConfig = z.infer<typeof glbConfig>
export type CachedGlb = { bytes: Uint8Array; sha256: string; size?: [number, number, number] }
export type ReadSimready = (slug: string) => Promise<CachedGlb | undefined>
export const modelKey = (pin: GlbReceipt) => pin.source + '#' + pin.sha256

export function simreadyResources(spec: Pick<HabitatSpec, 'widgets'>) {
  const pins = new Map<string, GlbReceipt>()
  for (const widget of spec.widgets ?? []) {
    if (widget.type !== SIMREADY_WIDGET) continue
    const { position: _position, ...pin } = glbConfig.parse(widget.config)
    const key = modelKey(pin)
    if (pins.has(key) && pins.get(key)!.bytes !== pin.bytes)
      throw Error('同一 SimReady 模型对应了不同的文件长度')
    pins.set(key, pin)
  }
  return pins
}

/** A successful dev read seeds the local library. Never put the GLB in localStorage. */
async function library(uri: string, value?: CachedGlb): Promise<CachedGlb | undefined> {
  if (typeof indexedDB === 'undefined') return
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('forma.simready.v1', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('glb')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  try {
    return await new Promise<CachedGlb | undefined>((resolve, reject) => {
      const tx = db.transaction('glb', value ? 'readwrite' : 'readonly')
      const store = tx.objectStore('glb')
      const request = value ? store.put({ ...value, source: uri }, uri) : store.get(uri)
      tx.oncomplete = () => {
        if (!value && request.result !== undefined && request.result?.source !== uri)
          return reject(Error('浏览器中的 SimReady 来源不匹配'))
        resolve(value ?? request.result)
      }
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function devModel(slug: string): Promise<CachedGlb | undefined> {
  if (
    offlinePlayer() ||
    !hasLocalBackend() ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  )
    return
  const response = await fetch('/api/simready/' + slug + '/model.glb', {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (response.status === 404) return
  if (!response.ok)
    throw Error('本机 SimReady 缓存校验失败，HTTP ' + response.status + '。请检查转换器和拉取回执。')
  const size = response.headers.get('X-Forma-Size')
  return {
    sha256: digest.parse(response.headers.get('X-Forma-SHA256')),
    size: size ? boxSize.parse(JSON.parse(size)) : undefined,
    bytes: await readBounded(response.body, maxBytes),
  }
}

export async function readSimreadyModel(uri: string, pin?: GlbReceipt, read?: ReadSimready) {
  await preloadSimreadyIndex()
  const entry = simreadyEntry(uri)
  if (!entry?.simready || (pin && pin.source !== uri)) throw Error('SimReady 未收录或来源不匹配 ' + uri)
  const slug = entry.simready.id.toLowerCase()
  const missing = '请在项目目录运行 node tools/habitat.mjs assets fetch ' + uri
  let file: CachedGlb | undefined
  let save = false
  // A shared file is self-contained even over HTTP. Never substitute another
  // model for a damaged or missing embedded copy.
  if (pin && typeof document !== 'undefined' && document.getElementById('forma-world-resources')) {
    file = { bytes: readEmbeddedModel(modelKey(pin), pin.bytes), sha256: pin.sha256 }
  } else if (read) {
    file = await read(slug)
  } else {
    try {
      file = await library(uri)
    } catch (error) {
      if (offlinePlayer()) throw error
      console.warn('浏览器资产库不可读，改用本机缓存', error)
    }
    if (!file || (pin && file.sha256 !== pin.sha256)) {
      file = await devModel(slug)
      save = !!file
    }
  }
  if (!file) throw new MissingSimreadyModel('未找到已转换的本机 GLB。' + missing)
  if (!(file.bytes instanceof Uint8Array) || file.bytes.length > maxBytes)
    throw Error('SimReady GLB 数据无效或过大')
  const bytes =
    file.bytes.buffer instanceof ArrayBuffer &&
    !file.bytes.byteOffset &&
    file.bytes.length === file.bytes.buffer.byteLength
      ? file.bytes.buffer
      : Uint8Array.from(file.bytes).buffer
  if (!globalThis.crypto?.subtle) throw Error('请在 localhost、HTTPS 或离线文件中核验 GLB')
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  if (sha256 !== file.sha256 || (pin && (pin.sha256 !== sha256 || pin.bytes !== bytes.byteLength)))
    throw Error('SimReady GLB 与校验回执不符。' + missing)
  const size = boxSize.optional().parse(file.size)
  const doc = inspectGlb(bytes, maxBytes, 1_000_000)
  if (
    !doc.meshes?.length ||
    !doc.meshes.every(
      (mesh: { primitives?: { attributes?: { POSITION?: number } }[] }) =>
        mesh.primitives?.length &&
        mesh.primitives.every(({ attributes }) => {
          const index = attributes?.POSITION
          return index !== undefined && Number.isInteger(index) && doc.accessors?.[index]?.count > 0
        }),
    ) ||
    doc.extensions?.KHR_lights_punctual
  )
    throw Error('SimReady 需要不含附加灯光的可见网格')
  if (save) {
    try {
      await library(uri, { bytes: new Uint8Array(bytes), sha256, size })
    } catch (error) {
      console.warn('浏览器未能保存副本，将继续使用本机缓存', error)
    }
  }
  return { bytes, size, receipt: { source: uri, sha256, bytes: bytes.byteLength } }
}
