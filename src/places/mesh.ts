import { resource } from '../spatial/assets'
import { readRig, type RigPose } from './rig'
import { group, solid, type Solid, type Pose } from './solid'
import type { Pic } from './render'

export type Body = 'potter' | 'reader'
export type Actor = Pose & {
  id: string
  vertices: Float32Array
  indices: Uint32Array
  tex: Pic
  arm?: Pic
  normal?: Pic
  metallic?: number
  roughness?: number
  tint?: [number, number, number]
  pitch?: number
  pivot?: number
  scale?: number
  ground?: number
  cast?: boolean
}
export type Model = { pose: (options?: RigPose) => Float32Array; indices: Uint32Array; tex: Pic }
export async function loadModel(body: Body, signal?: AbortSignal): Promise<Model> {
  if (body !== 'potter' && body !== 'reader') throw Error('没有这个人物模型')
  const r = await fetch(resource('/places/' + body + '.glb'), { signal })
  if (!r.ok) throw Error('无法读取人物模型 ' + body)
  const rig = readRig(await r.arrayBuffer())
  const image = await createImageBitmap(
    new Blob([rig.texture.slice().buffer], { type: 'image/jpeg' }),
    { resizeWidth: 2048, resizeQuality: 'high' },
  )
  try {
    signal?.throwIfAborted()
    const { width: w, height: h } = image
    if (!w || !h || w * h > 8388608) throw Error('人物纹理尺寸无效')
    const buffer = document.createElement('canvas')
    buffer.width = w
    buffer.height = h
    const ctx = buffer.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw Error('无法读取人物纹理')
    ctx.drawImage(image, 0, 0, w, h)
    const tex = { w, h, data: ctx.getImageData(0, 0, w, h).data }
    buffer.width = buffer.height = 1
    // A pose must not change under a queued render, even when two residents
    // share the same rig. Only animated joints need another snapshot.
    return { tex, indices: rig.indices, pose: (opt) => rig.pose(opt).slice() }
  } finally {
    image.close()
  }
}
export function shadowFor(pose: Pose): Solid[] {
  const body = [
    solid('oval', [0, 1.08, 0], [0.45, 0.77, 0.31], 0),
    solid('oval', [0, 1.56, 0], [0.2, 0.28, 0.2], 0),
  ]
  for (const d of [-1, 1]) {
    body.push(
      solid('capsule', [d * 0.11, 0.43, 0], [0.15, 0.85, 0.15], 0),
      solid('oval', [d * 0.11, 0.054, 0.04], [0.13, 0.105, 0.24], 0),
    )
  }
  return group(body, pose.at, pose.yaw).map((p) => ({ ...p, shadowOnly: true }))
}
type Api = {
  memory: WebAssembly.Memory
  reserve: (bytes: number) => number
  release: (ptr: number, bytes: number) => void
  places_damage: (cfg: number, delta: number, depth: number, spans: number) => number
  places_mesh: (
    out: number,
    cfg: number,
    vertices: number,
    count: number,
    indices: number,
    n: number,
    tex: number,
    tw: number,
    th: number,
    arm: number,
    normal: number,
    shadow: number,
    sky: number,
    sw: number,
    sh: number,
    factors: number,
  ) => number
  places_cast: (
    map: number,
    cfg: number,
    vertices: number,
    count: number,
    indices: number,
    n: number,
    factors: number,
  ) => number
  places_ground: (out: number, cfg: number, map: number) => number
  places_contact?: (
    map: number,
    cfg: number,
    vertices: number,
    count: number,
    indices: number,
    n: number,
    factors: number,
  ) => number
  places_contact_ground?: (out: number, cfg: number, map: number) => number
}
type Slot = { ptr: number; capacity: number; source?: ArrayBufferView }
type Frame = {
  names: string[]
  rgba: Uint8ClampedArray
  depth: Uint16Array
  owner: Uint16Array
  cam: Float32Array
  sky?: Pic
}
/** A compact second raster pass. Geometry, depth and owner IDs share the
 * analytic renderer's projection, so pass order never overrides a nearer hit. */
export class MeshComposer {
  private api: Api
  private slots = new Map<string, Slot>()
  private shadowKey?: unknown[]
  private contactKeys = new Map<number, unknown[]>()
  constructor(program: WebAssembly.Module) {
    this.api = new WebAssembly.Instance(program, {}).exports as unknown as Api
  }
  private allocate(key: string, bytes: number, source?: ArrayBufferView) {
    let s = this.slots.get(key)
    if (!s || s.capacity < bytes) {
      if (s) this.api.release(s.ptr, s.capacity)
      s = { ptr: this.api.reserve(bytes), capacity: bytes }
      this.slots.set(key, s)
    }
    if (source && s.source !== source) {
      new Uint8Array(this.api.memory.buffer, s.ptr, bytes).set(
        new Uint8Array(source.buffer, source.byteOffset, bytes),
      )
      s.source = source
    }
    return s.ptr
  }
  damage(cam: Float32Array, delta: Float32Array, depth: Uint16Array) {
    if (cam.length !== 14 || delta.length !== 44 || cam[0] * cam[1] !== depth.length) return
    const config = this.allocate('region-camera', 56, cam)
    const records = this.allocate('region-records', 176, delta)
    // Depth can be a pooled view. Always refresh it, independent of identity.
    const prior = this.allocate('region-depth', depth.byteLength)
    const spans = this.allocate('region-spans', 4 * cam[1])
    new Uint16Array(this.api.memory.buffer, prior, depth.length).set(depth)
    if (!this.api.places_damage(config, records, prior, spans)) return
    return new Uint16Array(this.api.memory.buffer, spans, cam[1] * 2).slice()
  }
  draw(f: Frame, actors: Actor[]) {
    if (!actors.length) return
    const enhanced = (a: Actor) =>
      a.arm !== undefined ||
      a.normal !== undefined ||
      a.metallic !== undefined ||
      a.roughness !== undefined ||
      a.tint !== undefined ||
      a.pitch !== undefined ||
      a.pivot !== undefined ||
      a.scale !== undefined ||
      a.ground !== undefined ||
      a.cast !== undefined
    if (actors.filter(enhanced).length > 12 || actors.filter((a) => !enhanced(a)).length > 3)
      throw Error('当前空间最多容纳十二个静态网格和三个人物')
    const validPic = (p: Pic) =>
      Number.isInteger(p.w) &&
      Number.isInteger(p.h) &&
      p.w > 0 &&
      p.h > 0 &&
      p.w <= 4096 &&
      p.h <= 4096 &&
      p.w * p.h <= 8388608 &&
      p.data.byteLength === p.w * p.h * 4
    if (
      f.cam.length !== 14 ||
      !f.cam.every(Number.isFinite) ||
      !Number.isInteger(f.cam[0]) ||
      !Number.isInteger(f.cam[1]) ||
      f.cam[0]! * f.cam[1]! !== f.depth.length ||
      f.depth.length !== f.owner.length ||
      f.rgba.length !== f.depth.length * 4 ||
      (f.sky && !validPic(f.sky))
    )
      throw Error('网格画面无效')
    for (const a of actors) {
      const factors = [
        a.metallic ?? 1,
        a.roughness ?? 1,
        ...(a.tint ?? [1, 1, 1]),
        a.pitch ?? 0,
        a.pivot ?? 0,
        a.ground ?? 0,
        a.scale ?? 1,
      ]
      if (
        !a.id ||
        !a.vertices.length ||
        a.vertices.length % 8 ||
        a.vertices.length > 8000000 ||
        !a.indices.length ||
        a.indices.length % 3 ||
        a.indices.length > 3000000 ||
        !a.at.every(Number.isFinite) ||
        !Number.isFinite(a.yaw) ||
        !factors.every(Number.isFinite) ||
        factors.slice(0, 5).some((v) => v < 0 || v > 1) ||
        factors[8]! < 0.0001 ||
        factors[8]! > 100 ||
        !validPic(a.tex) ||
        [a.arm, a.normal].some((p) => p && (!validPic(p) || p.w !== a.tex.w || p.h !== a.tex.h))
      )
        throw Error('网格或纹理无效')
    }
    const n = f.depth.length,
      memory = () => this.api.memory.buffer
    const out = this.allocate('out', 8 * n),
      cfg = this.allocate('cfg', 19 * 4)
    const factorPtr = this.allocate('factors', 9 * 4)
    const prepared = actors.map((a, index) => ({
      a,
      index,
      v: this.allocate('v' + index, a.vertices.byteLength, a.vertices),
      i: this.allocate('i' + index, a.indices.byteLength, a.indices),
      t: this.allocate('t' + index, a.tex.data.byteLength, a.tex.data),
      arm: a.arm ? this.allocate('arm' + index, a.arm.data.byteLength, a.arm.data) : 0,
      normal: a.normal ? this.allocate('normal' + index, a.normal.data.byteLength, a.normal.data) : 0,
    }))
    // Retain only allocations used by this frame, bounding memory across scene changes.
    for (const [key, slot] of this.slots) {
      const match = /^(v|i|t|arm|normal)(\d+)$/.exec(key)
      if (
        match &&
        (Number(match[2]) >= actors.length ||
          (match[1] === 'arm' && !actors[Number(match[2])]!.arm) ||
          (match[1] === 'normal' && !actors[Number(match[2])]!.normal))
      ) {
        this.api.release(slot.ptr, slot.capacity)
        this.slots.delete(key)
      }
    }
    const sky = f.sky ? this.allocate('sky', f.sky.data.byteLength, f.sky.data) : 0
    if (!f.sky && this.slots.has('sky')) {
      const slot = this.slots.get('sky')!
      this.api.release(slot.ptr, slot.capacity)
      this.slots.delete('sky')
    }
    new Uint8ClampedArray(memory(), out, 4 * n).set(f.rgba)
    new Uint16Array(memory(), out + 4 * n, n).set(f.depth)
    new Uint16Array(memory(), out + 6 * n, n).set(f.owner)
    const configure = (a: Actor) => {
      let id = f.names.indexOf(a.id)
      if (id <= 0) id = f.names.push(a.id) - 1
      const data = new Float32Array(memory(), cfg, 19)
      data.set(f.cam)
      data.set([...a.at, a.yaw, id], 14)
      new Float32Array(memory(), factorPtr, 9).set([
        a.metallic ?? 1,
        a.roughness ?? 1,
        ...(a.tint ?? [1, 1, 1]),
        a.pitch ?? 0,
        a.pivot ?? 0,
        a.ground ?? 0,
        a.scale ?? 1,
      ])
    }
    const casters = prepared.filter(({ a }) => a.cast === true)
    let shadow = 0
    if (casters.length) {
      shadow = this.allocate('shadow', 768 * 768 * 4)
      const key: unknown[] = [f.cam[10]]
      for (const { a } of casters)
        key.push(a.vertices, a.indices, ...a.at, a.yaw, a.pitch ?? 0, a.pivot ?? 0, a.scale ?? 1)
      if (
        !this.shadowKey ||
        key.length !== this.shadowKey.length ||
        key.some((v, i) => v !== this.shadowKey![i])
      ) {
        new Float32Array(memory(), shadow, 768 * 768).fill(-Infinity)
        for (const { a, v, i } of casters) {
          configure(a)
          if (
            !this.api.places_cast(shadow, cfg, v, a.vertices.length / 8, i, a.indices.length, factorPtr)
          ) {
            this.shadowKey = undefined
            throw Error('网格投影无效')
          }
        }
        this.shadowKey = key
      }
      new Float32Array(memory(), cfg, 19).set(f.cam)
      if (!this.api.places_ground(out, cfg, shadow)) throw Error('网格投影画面无效')
    } else {
      this.shadowKey = undefined
      const slot = this.slots.get('shadow')
      if (slot) {
        this.api.release(slot.ptr, slot.capacity)
        this.slots.delete('shadow')
      }
    }
    // New exports are optional while older installed/public WASM remains in use.
    if (this.api.places_contact && this.api.places_contact_ground) {
      for (const { a, v, i, index } of casters) {
        const ptr = this.allocate('contact' + index, (128 * 128 + 6) * 4)
        const key: unknown[] = [
          a.vertices,
          a.indices,
          ...a.at,
          a.yaw,
          a.pitch ?? 0,
          a.pivot ?? 0,
          a.scale ?? 1,
          a.ground ?? 0,
        ]
        const prior = this.contactKeys.get(index)
        if (!prior || key.length !== prior.length || key.some((value, j) => value !== prior[j])) {
          configure(a)
          if (
            !this.api.places_contact(ptr, cfg, v, a.vertices.length / 8, i, a.indices.length, factorPtr)
          ) {
            this.contactKeys.delete(index)
            throw Error('网格接触遮蔽无效')
          }
          this.contactKeys.set(index, key)
        }
        new Float32Array(memory(), cfg, 19).set(f.cam)
        if (!this.api.places_contact_ground(out, cfg, ptr)) throw Error('网格接触画面无效')
      }
    }
    const activeContacts = new Set(casters.map(({ index }) => index))
    for (const [index] of this.contactKeys)
      if (!activeContacts.has(index)) {
        const slot = this.slots.get('contact' + index)
        if (slot) {
          this.api.release(slot.ptr, slot.capacity)
          this.slots.delete('contact' + index)
        }
        this.contactKeys.delete(index)
      }
    for (const { a, v, i, t, arm, normal } of prepared) {
      configure(a)
      if (
        !this.api.places_mesh(
          out,
          cfg,
          v,
          a.vertices.length / 8,
          i,
          a.indices.length,
          t,
          a.tex.w,
          a.tex.h,
          arm,
          normal,
          shadow,
          sky,
          f.sky?.w ?? 0,
          f.sky?.h ?? 0,
          enhanced(a) ? factorPtr : 0,
        )
      )
        throw Error('网格或纹理无效')
    }
    f.rgba.set(new Uint8ClampedArray(memory(), out, 4 * n))
    f.depth.set(new Uint16Array(memory(), out + 4 * n, n))
    f.owner.set(new Uint16Array(memory(), out + 6 * n, n))
  }
}
