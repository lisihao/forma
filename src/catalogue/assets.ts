import { pixels, type Pic } from '../places/render'
import { resource } from '../spatial/assets'
import { isAsset, sizes, type AssetKey } from './objects'
import scans from './scans.json'
import type { Actor } from '../places/mesh'
import type { World } from '../places/blueprint'
import type { Palette, Vec } from '../places/solid'

export type Asset = Pick<
  Actor,
  'vertices' | 'indices' | 'tex' | 'arm' | 'normal' | 'metallic' | 'roughness' | 'tint' | 'pivot'
>
export function decodeMesh(id: AssetKey, buffer: ArrayBuffer) {
  const meta = scans[id]
  if (buffer.byteLength !== 16 + meta.vertices * 32 + meta.triangles * 12)
    throw Error('网格长度异常 ' + id)
  const header = new DataView(buffer)
  if (
    header.getUint32(0) !== 0x464d5331 ||
    header.getUint32(4, true) !== meta.vertices ||
    header.getUint32(8, true) !== meta.triangles * 3 ||
    header.getUint32(12, true) !== 0
  )
    throw Error('不支持的网格 ' + id)
  const vertices = new Float32Array(buffer, 16, 8 * meta.vertices)
  const indices = new Uint32Array(buffer, 16 + 32 * meta.vertices)
  const { height, radius } = sizes[id],
    scale = height / meta.size[1]
  if (indices.some((n) => n >= meta.vertices)) throw Error('网格索引越界')
  for (let i = 0; i < vertices.length; i += 8) {
    for (let j = 0; j < 8; j++)
      if (!Number.isFinite(vertices[i + j]) || Math.abs(vertices[i + j]) > 100) throw Error('无效顶点')
    vertices[i] *= scale
    vertices[i + 1] *= scale
    vertices[i + 2] *= scale
    if (
      vertices[i + 1] < -1e-5 ||
      vertices[i + 1] > height + 1e-5 ||
      Math.hypot(vertices[i], vertices[i + 2]) > radius + 1e-5
    )
      throw Error('外观超出已登记的占地或高度')
  }
  return { vertices, indices }
}
async function loadAsset(id: AssetKey, signal?: AbortSignal): Promise<Asset> {
  if (!isAsset(id)) throw Error('资源没有登记')
  const root = '/objects/' + id
  const [mesh, tex, arm, normal] = await Promise.all([
    fetch(resource(root + '.mesh'), { signal }).then(async (r) => {
      if (!r.ok) throw Error('三维物件无法读取 ' + id)
      return decodeMesh(id, await r.arrayBuffer())
    }),
    pixels(root + '.jpg', 1024, signal),
    pixels(root + '-arm.jpg', 1024, signal),
    pixels(root + '-normal.jpg', 1024, signal),
  ])
  const m = scans[id]
  // glTF reserves R for occlusion only if an occlusion map is bound.
  if (!m.occlusion) for (let i = 0; i < arm.data.length; i += 4) arm.data[i] = 255
  return {
    ...mesh,
    tex,
    arm,
    normal,
    metallic: m.metallicFactor,
    roughness: m.roughnessFactor,
    tint: m.baseColorFactor.slice(0, 3).map((n) => Math.sqrt(n)) as Vec,
    pivot: sizes[id].height / 2,
  }
}
export type SetAssets = { models: ReadonlyMap<string, Asset>; sky: Pic; wood: Pic }
const locations: Record<Palette, string> = { coast: 'coast', grove: 'studio', dusk: 'sunset' }
/** No mutation until prepare has completed. Aborted candidates never replace a visible frame. */
export class AssetStore {
  private cached = new Map<string, Asset>()
  private skies = new Map<Palette, Pic>()
  private wood?: Pic
  private current?: SetAssets
  get active() {
    if (!this.current) throw Error('素材还在准备中')
    return this.current
  }
  async prepare(w: World, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const ids = new Set(w.items.map((i) => i.look?.assetKey).filter((x): x is string => !!x))
    if (ids.size > 8) throw Error('展台最多同时展示八件藏品')
    const next = new Map<string, Asset>()
    const [sky, wood] = await Promise.all([
      this.skies.get(w.sky) ?? pixels('/places/' + locations[w.sky] + '.jpg', 2560, signal),
      this.wood ?? pixels('/places/wood.jpg', 1536, signal),
      Promise.all(
        [...ids].map(async (id) => {
          if (!isAsset(id)) throw Error('未登记的藏品')
          const asset = this.cached.get(id) ?? (await loadAsset(id, signal))
          next.set(id, asset)
        }),
      ),
    ])
    signal?.throwIfAborted()
    return { sky, wood, models: next, setting: w.sky }
  }
  activate(set: SetAssets & { setting: Palette }) {
    this.current = set
    this.wood = set.wood
    this.skies.set(set.setting, set.sky)
    for (const [key, asset] of set.models) {
      this.cached.delete(key)
      this.cached.set(key, asset)
    }
    while (this.cached.size > 8) this.cached.delete(this.cached.keys().next().value!)
  }
}
