import { MeshComposer, type Actor } from './mesh'
import { resource, scripts } from '../spatial/assets'
import { config, type Lens, type Screen, unproject } from './camera'
import type { Solid, Material, Shape, Palette } from './solid'
import type { Work, Result } from './tile-worker'

export type Quality = 'eco' | 'balanced' | 'fine'
export const levels = {
  eco: { motion: 129600, detail: 129600, still: 892000, rate: 24, gain: 1, workers: 4 },
  balanced: { motion: 212000, detail: 338000, still: 1780000, rate: 45, gain: 1.23, workers: 7 },
  fine: { motion: 318000, detail: 540000, still: 3540000, rate: 60, gain: 1.72, workers: 7 },
} as const
export const materials: Material[] = [
  'matte',
  'wood',
  'stone',
  'paper',
  'cloth',
  'brass',
  'glaze',
  'clay',
  'leaves',
  'skin',
  'hair',
  'light',
  'leather',
  'ink',
  'floor',
  'plaster',
  'steel',
  'woven',
]
export const shapes: Shape[] = ['box', 'oval', 'tube', 'capsule', 'ring', 'vessel']
export type Pic = { w: number; h: number; data: Uint8ClampedArray }
export type Shot = {
  lens: Lens
  worldRevision?: number
  parts: Solid[]
  prints?: Record<string, Pic>
  actors?: Actor[]
  wood?: Pic
  /** Allocate spare motion pixels to a close-up with no skinned mesh pass. */
  detail?: boolean
}
export type FrameInfo = {
  w: number
  h: number
  ms: number
  workers: number
  phase: 'motion' | 'clear'
  tests: number
  solids: number
  triangles: number
  meshMs: number
  reused: number
  rid: number
  quality: Quality
  revision: number
  worldRevision: number
}
export type Projection = { eye: Lens; aspect: number; worldRevision: number; frameId: number }
export type RenderHit = Projection & { id: string; depth: number; point: [number, number, number] }
export interface RenderBackend {
  readonly latest: Lens | undefined
  readonly projection: Projection | undefined
  readonly idle: boolean
  readonly mode: Quality
  start(): Promise<void>
  stop(): void
  discard(): void
  setQuality(quality: Quality): void
  setSky(sky: Palette, pic: Pic): void
  skyReady(sky: Palette): boolean
  show(shot: Shot, motion?: boolean): void
  hit(p: Screen): RenderHit | undefined
}
export type RenderBackendFactory = (
  canvas: HTMLCanvasElement,
  frame: (f: FrameInfo) => void,
  error: (s: string) => void,
) => RenderBackend
type Pass = {
  id: number
  next: number
  band: number
  left: number
  start: number
  w: number
  h: number
  tests: number
  quick: boolean
  revision: number
  workers: number
  shot: Shot
  stream: Float32Array
  sky?: Pic
  spans?: Uint16Array
  reused: number
  cam: Float32Array
  rgba: Uint8ClampedArray<ArrayBuffer>
  depth: Uint16Array
  owner: Uint16Array
  names: string[]
  epoch: number
  quality: Quality
}
type Lane = {
  worker: Worker
  busy: boolean
  id: number
  scene?: Solid[]
  sky?: Pic
  wood?: Pic
  prints?: Record<string, Pic>
}
const empty: Record<string, Pic> = {}
export function pack(parts: readonly Solid[], prints: Record<string, Pic> = empty) {
  if (!Array.isArray(parts) || parts.length > 1536) throw Error('每个空间至多容纳 1536 个几何部件')
  const owners = new Map<string, number>(),
    names = ['']
  const textures = Object.keys(prints)
  if (textures.length > 127) throw Error('最多支持 127 张本地贴图')
  const stream = new Float32Array(22 * parts.length)
  for (const [i, p] of parts.entries()) {
    let owner = 0
    if (p.owner) {
      if (!owners.has(p.owner)) {
        owners.set(p.owner, names.length)
        names.push(p.owner)
      }
      owner = owners.get(p.owner)!
    }
    const row = [
      shapes.indexOf(p.shape),
      ...p.at,
      ...p.size,
      ...(p.rot ?? [0, 0, 0]),
      p.color,
      materials.indexOf(p.material),
      owner,
      p.round ?? 0,
      p.detail ?? 0,
      p.print ? textures.indexOf(p.print) + 1 : 0,
      p.shadowOnly ? 2 : p.noShadow ? 1 : 0,
      ...(p.profile ?? [0, 0, 0, 0, 0]),
    ]
    if (
      row.length !== 22 ||
      !row.every(Number.isFinite) ||
      row[0] < 0 ||
      row[11] < 0 ||
      p.size.some((n: number) => n <= 0) ||
      !Number.isInteger(p.color) ||
      p.color < 0 ||
      p.color > 0xffffff ||
      (p.print && !row[15]) ||
      (p.shape === 'vessel' && !p.profile)
    )
      throw Error('无效的几何或材质，第 ' + (i + 1) + ' 个部件')
    stream.set(row, 22 * i)
  }
  return { stream, names }
}
const sharedCache = new WeakMap<Uint8ClampedArray, Uint8ClampedArray>()
function sharePixels(data: Uint8ClampedArray) {
  if (
    !globalThis.crossOriginIsolated ||
    typeof SharedArrayBuffer === 'undefined' ||
    data.buffer instanceof SharedArrayBuffer
  )
    return data
  const prev = sharedCache.get(data)
  if (prev) return prev
  const bytes = new Uint8ClampedArray(new SharedArrayBuffer(data.byteLength))
  bytes.set(data)
  sharedCache.set(data, bytes)
  return bytes
}
export async function pixels(path: string, maxSide: number, signal?: AbortSignal): Promise<Pic> {
  const response = await fetch(resource(path), { signal })
  if (!response.ok) throw Error('环境纹理未找到 ' + path)
  const blob = await response.blob()
  const bitmap = await createImageBitmap(blob, { resizeWidth: maxSide, resizeQuality: 'high' })
  try {
    signal?.throwIfAborted()
    const { width: w, height: h } = bitmap
    if (w * h > 8388608 || h > 4096 || w > 4096 || !w || !h) throw Error('环境纹理尺寸超出范围')
    const buffer = document.createElement('canvas')
    buffer.width = w
    buffer.height = h
    const ctx = buffer.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw Error('无法读取环境纹理')
    ctx.drawImage(bitmap, 0, 0, w, h)
    const data = sharePixels(ctx.getImageData(0, 0, w, h).data)
    buffer.width = buffer.height = 1
    return { w, h, data }
  } finally {
    bitmap.close()
  }
}
function loadWorker() {
  return scripts?.places
    ? new Worker(scripts.places)
    : new Worker(new URL('./tile-worker.ts', import.meta.url), { type: 'module' })
}
function post(w: Worker, m: Work) {
  if (m.type === 'texture') m = { ...m, data: sharePixels(m.data) }
  w.postMessage(m)
}
const dimension = (v: number) => Math.max(2, Math.min(4096, Math.round(v)))
export class Renderer implements RenderBackend {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private lanes: Lane[] = []
  private composer?: MeshComposer
  private shot?: Shot
  private lightKey?: string
  private active?: Pass
  private displayed?: Pass
  private revision = 0
  private rid = 0
  private timer?: number
  private dirty = false
  private quickUntil = 0
  private lastStart = 0
  private epoch = 0
  private stopped = false
  private budget = levels.balanced.motion as number
  private quality: Quality = 'balanced'
  private onFrame: (f: FrameInfo) => void
  private onError: (m: string) => void
  private panos = new Map<Palette, Pic>()
  private packed?: ReturnType<typeof pack>
  private scene?: Solid[]
  private spare?: ArrayBuffer
  private recycle(f?: Pass) {
    if (f && (!this.spare || f.rgba.buffer.byteLength > this.spare.byteLength))
      this.spare = f.rgba.buffer
  }
  private buffer(n: number) {
    const bytes = n * 8
    const memory = this.spare && this.spare.byteLength >= bytes ? this.spare : new ArrayBuffer(bytes)
    this.spare = undefined
    return {
      rgba: new Uint8ClampedArray(memory, 0, n * 4),
      depth: new Uint16Array(memory, n * 4, n),
      owner: new Uint16Array(memory, n * 6, n),
    }
  }
  private printMap?: Record<string, Pic>
  private observer: ResizeObserver
  private visibility = () => {
    if (document.hidden) {
      this.cancel()
      return
    }
    if (this.shot) this.request(false)
  }
  get latest() {
    return this.displayed?.shot.lens
  }
  get projection(): Projection | undefined {
    const f = this.displayed
    return (
      f && {
        eye: f.shot.lens,
        aspect: f.w / f.h,
        worldRevision: f.shot.worldRevision ?? 0,
        frameId: f.id,
      }
    )
  }
  get idle() {
    return !this.active && !this.dirty && this.timer === undefined
  }
  get mode() {
    return this.quality
  }
  constructor(canvas: HTMLCanvasElement, frame: (f: FrameInfo) => void, error: (s: string) => void) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw Error('请用支持 Canvas 2D 的浏览器打开')
    this.ctx = ctx
    this.onFrame = frame
    this.onError = error
    this.observer = new ResizeObserver(() => {
      if (this.shot) this.request(true)
    })
    this.observer.observe(canvas)
    document.addEventListener('visibilitychange', this.visibility)
  }
  async start() {
    try {
      const r = await fetch(resource('/forma.wasm'))
      if (!r.ok) throw Error('未找到 CPU 渲染器')
      const wasmBytes = await r.arrayBuffer()
      const program = await WebAssembly.compile(wasmBytes)
      if (this.stopped) return
      this.composer = new MeshComposer(program)
      const max = Math.min(7, Math.max(1, (navigator.hardwareConcurrency || 5) - 1))
      const bootLane = () =>
        new Promise<void>((resolve, reject) => {
          const worker = loadWorker(),
            lane: Lane = { worker, busy: false, id: 0 }
          this.lanes.push(lane)
          const timer = window.setTimeout(() => reject(Error('本机工作线程启动超时')), 12000)
          worker.onerror = (e) => {
            clearTimeout(timer)
            this.fail(e.message || '渲染线程无法启动')
            reject(Error(e.message))
          }
          worker.onmessageerror = () => {
            clearTimeout(timer)
            this.fail('渲染线程消息解析失败')
            reject(Error('渲染线程消息解析失败'))
          }
          worker.onmessage = ({ data }: MessageEvent<Result>) => {
            if (data.type === 'ready') {
              clearTimeout(timer)
              resolve()
            }
            if (data.type === 'error') {
              clearTimeout(timer)
              reject(Error(data.message))
              this.fail(data.message)
            }
            if (data.type === 'stripe') this.got(lane, data)
          }
          try {
            post(worker, { type: 'init', module: program })
          } catch {
            post(worker, { type: 'init', bytes: new Uint8Array(wasmBytes) })
          }
        })
      // Warm one worker first so the browser caches the worker script before fanning out
      // remaining lanes (avoids 7-way concurrent fetch starvation over HTTPS/proxy tunnels).
      await bootLane()
      if (this.stopped) return
      if (max > 1) await Promise.all(Array.from({ length: max - 1 }, bootLane))
    } catch (e) {
      this.stop()
      throw e
    }
  }
  private fail(s: string) {
    if (!this.stopped) {
      this.stop()
      this.onError(s)
    }
  }
  discard() {
    this.cancel()
    this.displayed = undefined
    this.shot = undefined
  }
  setQuality(quality: Quality) {
    if (!Object.hasOwn(levels, quality)) throw Error('未知的画质档位')
    this.quality = quality
    this.budget = this.shot?.detail ? levels[quality].detail : levels[quality].motion
    if (this.shot) this.request(false)
  }
  setSky(sky: Palette, pic: Pic) {
    if (this.panos.size >= 3 && !this.panos.has(sky)) this.panos.delete(this.panos.keys().next().value!)
    this.panos.set(sky, pic)
  }
  skyReady(sky: Palette) {
    return this.panos.has(sky)
  }
  show(shot: Shot, motion = false) {
    if (this.stopped) return
    if (shot.lens.lights && shot.actors?.length) throw Error('自定义灯光暂不支持角色网格')
    const lightKey = JSON.stringify(shot.lens.lights ?? null)
    if (this.lightKey !== lightKey) {
      this.epoch++
      this.lightKey = lightKey
    }
    if (this.shot?.lens.sky !== shot.lens.sky || !!this.shot?.lens.studio !== !!shot.lens.studio) {
      this.epoch++
    }
    if (!!shot.detail !== !!this.shot?.detail) {
      const q = levels[this.quality]
      this.budget = shot.detail ? q.detail : q.motion
    }
    this.shot = shot
    this.request(motion)
  }
  private cancel() {
    this.epoch++
    this.recycle(this.active)
    this.active = undefined
    this.dirty = false
    clearTimeout(this.timer)
    this.timer = undefined
  }
  private request(motion: boolean) {
    this.revision++
    this.dirty = true
    if (motion) {
      this.quickUntil = performance.now() + 156
      if (this.active && !this.active.quick) {
        this.recycle(this.active)
        this.active = undefined
      }
    } else this.quickUntil = 0
    this.canvas.setAttribute('aria-busy', 'true')
    this.schedule()
  }
  private schedule() {
    if (
      this.stopped ||
      document.hidden ||
      !this.shot ||
      !this.dirty ||
      this.active ||
      this.lanes.some((l) => l.busy) ||
      !this.lanes.length
    )
      return
    clearTimeout(this.timer)
    this.timer = undefined
    const now = performance.now(),
      quick = now < this.quickUntil
    const q = levels[this.quality]
    const delay = quick ? Math.max(0, 1000 / q.rate - (now - this.lastStart)) : 0
    if (delay > 1) {
      this.timer = window.setTimeout(() => {
        this.timer = undefined
        this.schedule()
      }, delay)
      return
    }
    const shot = this.shot,
      rect = this.canvas.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    const scale = Math.min(
      quick ? 1 : q.gain * Math.min(1.4, devicePixelRatio || 1),
      Math.sqrt((quick ? this.budget : q.still) / (rect.width * rect.height)),
    )
    const w = dimension(rect.width * scale),
      h = dimension(rect.height * scale)
    const workers = Math.min(q.workers, this.lanes.length)
    try {
      const prints = shot.prints ?? empty
      if (!this.packed || this.scene !== shot.parts || this.printMap !== prints) {
        this.packed = pack(shot.parts, prints)
        this.scene = shot.parts
        this.printMap = prints
      }
      const f: Pass = {
        id: ++this.rid,
        w,
        h,
        shot,
        stream: this.packed.stream,
        sky: this.panos.get(shot.lens.sky),
        reused: 0,
        cam: config(
          shot.lens,
          w,
          h,
          quick,
          shot.actors?.some((a) => a.cast === true),
        ),
        workers,
        revision: this.revision,
        quick,
        band: Math.max(5, Math.ceil(h / (workers * 4))),
        left: h,
        next: 0,
        start: now,
        tests: 0,
        ...this.buffer(w * h),
        names: this.packed.names.slice(),
        epoch: this.epoch,
        quality: this.quality,
      }
      this.reuse(f)
      this.dirty = false
      this.active = f
      this.lastStart = now
      const sky = this.panos.get(shot.lens.sky)
      for (let i = 0; i < workers; i++) {
        const lane = this.lanes[i]
        if (sky && lane.sky !== sky) {
          post(lane.worker, { type: 'texture', id: 0, ...sky })
          lane.sky = sky
        }
        if (shot.wood && lane.wood !== shot.wood) {
          post(lane.worker, { type: 'texture', id: 128, ...shot.wood })
          lane.wood = shot.wood
        }
        const changedPrints = lane.prints !== prints
        if (changedPrints) {
          const keep = Object.keys(prints).length
          if (keep < Object.keys(lane.prints ?? empty).length) post(lane.worker, { type: 'trim', keep })
          for (const [k, texture] of Object.values(prints).entries())
            if (texture !== Object.values(lane.prints ?? empty)[k])
              post(lane.worker, { type: 'texture', id: k + 1, ...texture })
          lane.prints = prints
        }
        if (lane.scene !== shot.parts || changedPrints || lane.id === 0) {
          post(lane.worker, { type: 'scene', data: this.packed.stream })
          lane.scene = shot.parts
        }
        this.dispatch(lane, f)
      }
    } catch (e) {
      this.fail(e instanceof Error ? e.message : '绘制失败')
    }
  }
  private reuse(f: Pass) {
    const prior = this.displayed
    if (
      !!f.shot.lens.lights ||
      !!prior?.shot.lens.lights ||
      !prior?.quick ||
      !f.quick ||
      !prior.shot.detail ||
      !f.shot.detail ||
      !this.composer ||
      prior.epoch !== f.epoch ||
      prior.stream.length !== f.stream.length ||
      prior.shot.actors?.length ||
      f.shot.actors?.length ||
      f.shot.wood !== prior.shot.wood ||
      prior.sky !== f.sky ||
      Object.keys(prior.shot.prints ?? empty).length ||
      Object.keys(f.shot.prints ?? empty).length ||
      prior.names.length !== f.names.length ||
      !prior.names.every((key, k) => key === f.names[k]) ||
      prior.cam.length !== f.cam.length ||
      !prior.cam.every((n, i) => n === f.cam[i])
    )
      return
    let dirty = -1
    for (let j = 0; j < f.stream.length; j++)
      if (prior.stream[j] !== f.stream[j]) {
        const start = j - (j % 22)
        if ((dirty !== -1 && dirty !== start) || f.stream[start] !== 5 || prior.stream[start] !== 5)
          return
        dirty = start
      }
    if (dirty === -1) return
    const delta = new Float32Array(44)
    delta.set(prior.stream.subarray(dirty, dirty + 22))
    delta.set(f.stream.subarray(dirty, dirty + 22), 22)
    const spans = this.composer.damage(f.cam, delta, prior.depth)
    if (!spans) return
    let count = 0
    for (let k = 0; k < spans.length; k += 2) count += spans[k + 1] - spans[k]
    if (count > f.w * f.h * 0.77) return
    f.reused = f.w * f.h - count
    f.spans = spans
    f.rgba.set(prior.rgba)
    f.depth.set(prior.depth)
    f.owner.set(prior.owner)
  }
  private dispatch(l: Lane, f: Pass) {
    if (f.next >= f.h) return
    const from = f.next,
      to = Math.min(f.h, from + f.band)
    f.next = to
    l.busy = true
    post(l.worker, {
      type: 'draw',
      id: f.id,
      config: l.id === f.id ? undefined : f.cam,
      spans: l.id === f.id ? undefined : f.spans,
      w: f.w,
      from,
      to,
    })
    l.id = f.id
  }
  private got(lane: Lane, m: Extract<Result, { type: 'stripe' }>) {
    lane.busy = false
    const f = this.active
    if (!f || f.id !== m.id) {
      this.schedule()
      return
    }
    const offset = m.from * f.w,
      n = (m.to - m.from) * f.w
    if (n <= 0 || m.from < 0 || m.to > f.h || m.data.byteLength !== n * 8) {
      this.fail('渲染分块长度异常')
      return
    }
    if (!f.spans) {
      f.rgba.set(new Uint8ClampedArray(m.data, 0, n * 4), offset * 4)
      f.depth.set(new Uint16Array(m.data, n * 4, n), offset)
      f.owner.set(new Uint16Array(m.data, n * 6, n), offset)
    } else
      for (let y = m.from; y < m.to; y++) {
        const lo = f.spans[2 * y],
          hi = f.spans[2 * y + 1],
          width = hi - lo
        if (width <= 0) continue
        const source = (y - m.from) * f.w + lo,
          to = y * f.w + lo
        f.rgba.set(new Uint8ClampedArray(m.data, source * 4, width * 4), to * 4)
        f.depth.set(new Uint16Array(m.data, n * 4 + source * 2, width), to)
        f.owner.set(new Uint16Array(m.data, n * 6 + source * 2, width), to)
      }
    f.tests += m.tests
    f.left -= m.to - m.from
    if (f.left) {
      this.dispatch(lane, f)
      return
    }
    this.active = undefined
    if (f.epoch !== this.epoch) {
      this.recycle(f)
      this.schedule()
      return
    }
    const actors = f.shot.actors ?? [],
      meshAt = performance.now()
    try {
      this.composer?.draw(f, actors)
    } catch (e) {
      this.fail(e instanceof Error ? e.message : '网格绘制失败')
      return
    }
    const meshMs = performance.now() - meshAt
    if (this.canvas.width !== f.w || this.canvas.height !== f.h) {
      this.canvas.width = f.w
      this.canvas.height = f.h
    }
    this.ctx.putImageData(new ImageData(f.rgba, f.w, f.h), 0, 0)
    this.recycle(this.displayed)
    this.displayed = f
    const ms = performance.now() - f.start
    this.onFrame({
      w: f.w,
      h: f.h,
      phase: f.quick ? 'motion' : 'clear',
      workers: f.workers,
      tests: f.tests,
      solids: f.shot.parts.length,
      triangles: actors.reduce((n, a) => n + a.indices.length / 3, 0),
      meshMs,
      reused: f.reused,
      ms,
      rid: f.id,
      revision: f.revision,
      worldRevision: f.shot.worldRevision ?? 0,
      quality: f.quality,
    })
    if (f.quick) {
      const q = levels[f.quality]
      const target = f.shot.detail ? q.detail : q.motion
      const ratio = 1000 / (levels[f.quality].rate * Math.max(1, ms))
      this.budget = Math.min(
        target,
        Math.max(target * 0.49, this.budget * Math.max(0.86, Math.min(1.09, ratio))),
      )
      if (!this.dirty) {
        this.timer = window.setTimeout(
          () => {
            this.timer = undefined
            this.dirty = true
            this.schedule()
          },
          Math.max(0, this.quickUntil - performance.now() + 2),
        )
        return
      }
    } else if (!this.dirty) this.canvas.setAttribute('aria-busy', 'false')
    this.schedule()
  }
  hit(p: Screen) {
    const f = this.displayed
    if (!f || p.x < 0 || p.x >= 1 || p.y < 0 || p.y >= 1) return
    const i = Math.floor(f.h * p.y) * f.w + Math.floor(f.w * p.x)
    const depth = f.depth[i] / 1000
    if (!depth) return
    return {
      id: f.names[f.owner[i]] || '',
      depth,
      point: unproject(f.shot.lens, p, f.w / f.h, depth),
      eye: f.shot.lens,
      aspect: f.w / f.h,
      worldRevision: f.shot.worldRevision ?? 0,
      frameId: f.id,
    }
  }
  stop() {
    this.stopped = true
    this.cancel()
    this.observer.disconnect()
    document.removeEventListener('visibilitychange', this.visibility)
    for (const { worker } of this.lanes) worker.terminate()
    this.lanes = []
    this.displayed = undefined
    this.panos.clear()
    this.spare = undefined
    this.shot = undefined
    this.composer = undefined
    this.scene = undefined
    this.printMap = undefined
  }
}
