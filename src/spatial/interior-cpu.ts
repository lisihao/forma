import { resource, scripts } from './assets'
import { frame, type Camera, type FrameSpec, type XY } from './interior'
import type { InteriorFactory, InteriorFrame, InteriorHit, InteriorRenderer } from './interior-backend'

type Lane = { worker: Worker; busy: boolean }
type Work = {
  id: number
  revision: number
  generation: number
  camera: Camera
  motion: boolean
  started: number
  width: number
  height: number
  config: number[]
  owners: number[]
  pieces: number[]
  pixels: Uint32Array
  depths: Uint32Array
  parts: Uint8Array
  row: number
  left: number
  chunk: number
}
type Tile = {
  type: 'tile'
  id: number
  from: number
  to: number
  pixels: Uint32Array
  depths: Uint32Array
  parts: Uint8Array
}
type Snapshot = {
  info: InteriorFrame
  owner: Uint8Array
  depths: Uint32Array
  parts: Uint8Array
  owners: number[]
  pieces: number[]
}

class CpuInterior implements InteriorRenderer {
  readonly kind = 'cpu' as const
  private ctx: CanvasRenderingContext2D
  private lanes: Lane[] = []
  private observer?: ResizeObserver
  private startPromise?: Promise<void>
  private stopped = false
  private ready = false
  private initializers = new Set<(error: Error) => void>()
  private photo?: ImageData
  private request?: { spec: FrameSpec; revision: number; motion: boolean }
  private generation = 0
  private sequence = 0
  private work?: Work
  private snapshot?: Snapshot
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  private canvas: HTMLCanvasElement
  private done: (f: InteriorFrame) => void
  private fail: (message: string) => void
  constructor(
    canvas: HTMLCanvasElement,
    done: (f: InteriorFrame) => void,
    fail: (message: string) => void,
  ) {
    this.canvas = canvas
    this.done = done
    this.fail = fail
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('此浏览器不支持 2D 画布')
    this.ctx = ctx
  }
  get latest() {
    const info = this.snapshot?.info
    return info && { ...info, camera: { ...info.camera } }
  }
  get idle() {
    return !this.work && !this.lanes.some((l) => l.busy) && !this.dirty && !this.timer
  }
  start(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error('渲染器已停止'))
    return (this.startPromise ??= this.load())
  }
  private async load() {
    try {
      const response = await fetch(resource('/forma.wasm'))
      if (!response.ok) throw new Error('没有找到 CPU 渲染模块')
      const wasmBytes = await response.arrayBuffer()
      const module = await WebAssembly.compile(wasmBytes)
      if (this.stopped) throw new Error('渲染器已停止')
      const count = Math.max(1, Math.min(7, (navigator.hardwareConcurrency || 5) - 1))
      const bootLane = () =>
        new Promise<void>((resolve, reject) => {
          const worker = scripts?.interior
            ? new Worker(scripts.interior)
            : new Worker(new URL('./interior-worker.ts', import.meta.url), { type: 'module' })
          const lane = { worker, busy: false }
          this.lanes.push(lane)
          let initialized = false
          this.initializers.add(reject)
          worker.onerror = (e) => {
            const message = e.message || '无法启动渲染线程'
            if (!initialized) reject(new Error(message))
            this.fatal(message)
          }
          worker.onmessageerror = () => {
            const message = '渲染线程消息解析失败'
            if (!initialized) reject(new Error(message))
            this.fatal(message)
          }
          worker.onmessage = ({ data }: MessageEvent<{ type: string; message?: string }>) => {
            if (data.type === 'ready') {
              initialized = true
              this.initializers.delete(reject)
              resolve()
              return
            }
            if (data.type === 'error') {
              const message = data.message || '渲染线程停止'
              if (!initialized) reject(new Error(message))
              this.fatal(message)
              return
            }
            if (data.type === 'tile') this.receive(lane, data as unknown as Tile)
          }
          try {
            worker.postMessage({ type: 'init', module })
          } catch {
            worker.postMessage({ type: 'init', bytes: new Uint8Array(wasmBytes) })
          }
        })
      await bootLane()
      if (this.stopped) throw new Error('渲染器已停止')
      if (count > 1) await Promise.all(Array.from({ length: count - 1 }, bootLane))
      if (this.stopped) throw new Error('渲染器已停止')
      this.ready = true
      if (this.photo) this.sendPhoto(this.photo)
      this.observer = new ResizeObserver(() => this.invalidate())
      this.observer.observe(this.canvas)
      document.addEventListener('visibilitychange', this.visibility)
      this.schedule()
    } catch (e) {
      this.stop()
      throw e
    }
  }
  private visibility = () => {
    if (!document.hidden) this.invalidate()
  }
  private fatal(message: string) {
    if (!this.stopped) {
      this.stop()
      this.fail(message)
    }
  }
  private invalidate() {
    if (!this.request || this.stopped) return
    this.generation++
    this.dirty = true
    this.work = undefined
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.schedule()
  }
  private sendPhoto(photo: ImageData) {
    for (const { worker } of this.lanes)
      worker.postMessage({
        type: 'photo',
        width: photo.width,
        height: photo.height,
        pixels: photo.data,
      })
  }
  setPhoto(photo: ImageData) {
    if (this.stopped) return
    if (
      photo.width < 2 ||
      photo.height < 2 ||
      photo.width > 3072 ||
      photo.height > 3072 ||
      photo.width * photo.height > 3500000 ||
      photo.data.length !== photo.width * photo.height * 4
    )
      throw new Error('无效的照片尺寸')
    this.photo = new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height)
    if (this.ready) this.sendPhoto(this.photo)
    this.invalidate()
  }
  show(spec: FrameSpec, revision: number, motion = false) {
    if (this.stopped) return
    if (!Number.isSafeInteger(revision)) throw new Error('无效的帧版本')
    this.request = { spec: structuredClone(spec), revision, motion }
    this.invalidate()
  }
  private schedule() {
    if (
      this.stopped ||
      !this.ready ||
      !this.photo ||
      !this.request ||
      !this.dirty ||
      this.work ||
      this.lanes.some((l) => l.busy) ||
      document.hidden
    )
      return
    const cw = this.canvas.clientWidth,
      ch = this.canvas.clientHeight
    if (cw <= 0 || ch <= 0) return
    try {
      const { spec, revision, motion } = this.request
      const budget = motion ? 220000 : 1700000
      const ratio = Math.min(
        motion ? 1 : Math.max(1, devicePixelRatio),
        Math.sqrt(budget / (cw * ch)),
        4096 / Math.max(cw, ch),
      )
      const width = Math.max(2, Math.round(cw * ratio)),
        height = Math.max(2, Math.round(ch * ratio))
      const { camera, view } = frame(spec, width / height)
      const config = [
        width,
        height,
        -2, // Original image lens follows all part records and route points.
        ...view.pose,
        view.style,
        Number(view.cut),
        Number(motion),
        view.exposure,
        view.light,
        ...view.assembly,
        spec.source.yaw ?? 0,
        spec.source.aspect,
      ]
      const owners: number[] = [],
        pieces: number[] = []
      for (const actor of spec.actors)
        actor.model.pieces.forEach((_, i) => {
          owners.push(actor.owner)
          pieces.push(i)
        })
      const work: Work = {
        id: ++this.sequence,
        revision,
        generation: this.generation,
        camera,
        motion,
        started: performance.now(),
        width,
        height,
        config,
        owners,
        pieces,
        pixels: new Uint32Array(width * height),
        depths: new Uint32Array(width * height),
        parts: new Uint8Array(width * height),
        row: 0,
        left: height,
        chunk: Math.max(1, Math.ceil(height / (this.lanes.length * (motion ? 4 : 15)))),
      }
      this.work = work
      this.dirty = false
      for (const lane of this.lanes) this.dispatch(lane, work)
    } catch (e) {
      this.fatal(e instanceof Error ? e.message : String(e))
    }
  }
  private dispatch(lane: Lane, work: Work) {
    if (work.row >= work.height) return
    const from = work.row,
      to = Math.min(work.height, from + work.chunk)
    work.row = to
    lane.busy = true
    lane.worker.postMessage({ type: 'tile', id: work.id, config: work.config, from, to })
  }
  private receive(lane: Lane, tile: Tile) {
    lane.busy = false
    const w = this.work
    if (!w || w.id !== tile.id || w.generation !== this.generation) {
      this.schedule()
      return
    }
    w.pixels.set(tile.pixels, tile.from * w.width)
    w.depths.set(tile.depths, tile.from * w.width)
    w.parts.set(tile.parts, tile.from * w.width)
    w.left -= tile.to - tile.from
    if (w.left) {
      this.dispatch(lane, w)
      return
    }
    this.work = undefined
    try {
      const owner = new Uint8Array(w.pixels.length)
      for (let i = 0; i < owner.length; i++) {
        owner[i] = w.pixels[i] >>> 24
        w.pixels[i] |= 0xff000000
      }
      if (this.canvas.width !== w.width) this.canvas.width = w.width
      if (this.canvas.height !== w.height) this.canvas.height = w.height
      this.ctx.putImageData(
        new ImageData(new Uint8ClampedArray(w.pixels.buffer as ArrayBuffer), w.width, w.height),
        0,
        0,
      )
      const info: InteriorFrame = {
        id: w.id,
        revision: w.revision,
        camera: w.camera,
        width: w.width,
        height: w.height,
        ms: performance.now() - w.started,
        motion: w.motion,
        workers: this.lanes.length,
        parts: w.pieces.length,
      }
      this.snapshot = {
        info,
        owner,
        depths: w.depths,
        parts: w.parts,
        owners: w.owners,
        pieces: w.pieces,
      }
      this.done({ ...info, camera: { ...info.camera } })
      if (!this.stopped && w.motion && this.request && this.generation === w.generation) {
        this.timer = setTimeout(() => {
          this.timer = undefined
          if (this.request) this.request.motion = false
          this.invalidate()
        }, 145)
      } else this.schedule()
    } catch (e) {
      this.fatal(e instanceof Error ? e.message : String(e))
    }
  }
  hit(p: XY): InteriorHit | undefined {
    const s = this.snapshot
    if (
      !s ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      p.x < 0 ||
      p.y < 0 ||
      p.x >= 1 ||
      p.y >= 1
    )
      return
    const i = Math.floor(p.y * s.info.height) * s.info.width + Math.floor(p.x * s.info.width)
    const index = s.parts[i] - 1,
      owner = s.owner[i]
    if (index < 0 || !owner || s.owners[index] !== owner) return
    return {
      frameId: s.info.id,
      revision: s.info.revision,
      owner,
      piece: s.pieces[index],
      depth: s.depths[i] / 1000,
    }
  }
  readDepth() {
    const s = this.snapshot
    if (!s) return
    return {
      width: s.info.width,
      height: s.info.height,
      depth: Float32Array.from(s.depths, (n) => n / 1000),
    }
  }
  stop() {
    if (this.stopped) return
    for (const reject of this.initializers) reject(new Error('渲染器已停止'))
    this.initializers.clear()
    this.stopped = true
    this.ready = false
    this.work = undefined
    this.dirty = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.observer?.disconnect()
    document.removeEventListener('visibilitychange', this.visibility)
    for (const lane of this.lanes) lane.worker.terminate()
    this.lanes = []
  }
}
export const createCpuInterior: InteriorFactory = (canvas, done, fail) =>
  new CpuInterior(canvas, done, fail)
