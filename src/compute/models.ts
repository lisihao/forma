import { z } from 'zod'
import { readEmbeddedModel } from '../composer/world-resources'
import type { HabitatSpec } from '../composer/habitat'
import { inspectGlb } from '../spatial/embedded-glb'
import { glbConfig, modelKey, type GlbReceipt } from '../assets-hub/simready-glb'
import { digest, maxGlbBytes } from './contract'

export const GPU_WIDGET = 'compute-glb'
export const prefix = 'asset://local/gpu-'
export const computeGlb = glbConfig
  .extend({
    source: z.string().regex(/^asset:\/\/local\/gpu-[a-f0-9]{64}@1$/),
    bytes: z.int().positive().max(maxGlbBytes),
    sha256: digest,
  })
  .refine((p) => p.source === prefix + p.sha256 + '@1', '资产版本与校验码不匹配')
export function modelPins(spec: Pick<HabitatSpec, 'widgets'>, pins: Map<string, GlbReceipt>) {
  for (const item of spec.widgets ?? []) {
    if (item.type !== GPU_WIDGET) continue
    const { position: _, ...pin } = computeGlb.parse(item.config)
    pins.set(modelKey(pin), pin)
  }
  return pins
}
export async function validateModel(bytes: Uint8Array, pin: GlbReceipt) {
  const buffer = new Uint8Array(bytes).buffer
  if (buffer.byteLength !== pin.bytes || pin.bytes > maxGlbBytes) throw Error('模型大小不一致。')
  const hash = await crypto.subtle.digest('SHA-256', buffer)
  if (Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('') !== pin.sha256)
    throw Error('模型校验失败。')
  const doc = inspectGlb(buffer, maxGlbBytes)
  if (doc.animations?.length || doc.skins?.length || !doc.meshes?.length)
    throw Error('这里仅接受静态三维物件。')
  return buffer
}
async function cache(key: string, bytes?: ArrayBuffer) {
  return new Promise<ArrayBuffer>((accept, reject) => {
    const open = indexedDB.open('forma-compute-models', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('glb')
    open.onerror = () => reject(Error('无法访问本机模型库。'))
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction('glb', bytes ? 'readwrite' : 'readonly')
      const store = tx.objectStore('glb')
      const req = bytes ? store.put(bytes, key) : store.get(key)
      tx.oncomplete = () => {
        db.close()
        const data = bytes ?? req.result
        if (data instanceof ArrayBuffer) accept(data)
        else reject(Error('本机没有此版本的模型。'))
      }
      tx.onabort = () => {
        db.close()
        reject(Error('本机模型库不可写。'))
      }
    }
  })
}
export async function readModel(pin: GlbReceipt) {
  const key = modelKey(pin)
  const bytes =
    typeof document !== 'undefined' && document.getElementById('portable')
      ? readEmbeddedModel(key, pin.bytes)
      : new Uint8Array(await cache(key))
  return { bytes: await validateModel(bytes, pin) }
}
export async function storeModel(data: ArrayBuffer, pin: GlbReceipt) {
  await cache(modelKey(pin), data)
}
