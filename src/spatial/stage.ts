import { createCpuInterior } from './interior-cpu'
import { createGpuInterior } from './interior-gpu'
import type { InteriorFrame, InteriorRenderer } from './interior-backend'
import { project, pixelsOf, type FrameSpec, type Point3, type Camera, type XY } from './interior'
import { resource } from './assets'
import { GnmActor, type BodyContact } from './gnm'
import {
  GuideMotion,
  type Affect,
  type MotionFrame,
  type GuideAction,
  type GuideDestination,
} from './motion'
import { createPortraitGpu } from './portrait-gpu'
import { createPortraitCpu } from './portrait-cpu'
import type { PortraitRenderer, RoomDepth } from './portrait-types'
import type { Point } from './floor'
import { meshDepth } from './occlusion'

type Figure = {
  actor: GnmActor
  renderer: PortraitRenderer
  body: HTMLCanvasElement
  motion?: GuideMotion
}
type Seen = {
  issued: number
  spec: FrameSpec
  layoutRevision: number
  visible: boolean
  frame: InteriorFrame
  depth?: RoomDepth
}
export type StageOptions = {
  backend?: 'cpu' | 'gpu' | 'auto'
  guide?: { geometry: string; texture: string | string[]; home: Point }
  onRoom?: (frame: InteriorFrame) => void
  onGuide?: (frame: MotionFrame, body: BodyContact) => void
  error?: (message: string) => void
}
export async function fetchAsset(url: string) {
  const response = await fetch(resource(url))
  if (!response.ok) throw Error('无法载入资源 · ' + url + ' · ' + response.status)
  return response
}
const overlay = (host: HTMLElement, name: string) => {
  const c = document.createElement('canvas')
  c.className = name
  Object.assign(c.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  })
  host.append(c)
  return c
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** A reusable calibrated stage. Only a published frame may answer a pick;
 * revision numbers used by a planner remain separate from camera frames. */
export class SpatialStage {
  private host: HTMLElement
  private options: StageOptions
  private interior!: InteriorRenderer
  private floor!: HTMLCanvasElement
  private shadows: HTMLCanvasElement
  private figure?: Figure
  private latest?: Seen
  private counter = 0
  private pending?: Omit<Seen, 'frame'>
  private inFlight?: Omit<Seen, 'frame'>
  private raf = 0
  private active = true
  private current?: MotionFrame
  private contact?: BodyContact
  private epoch = 0
  private lastBody = 0
  private generated = 0
  private paint = 0
  private elapsed = 0
  private errorText = ''
  private photo?: ImageData
  private failedGpu = false
  private startTime = performance.now()
  constructor(host: HTMLElement, options: StageOptions = {}) {
    this.host = host
    this.options = options
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
    this.shadows = overlay(host, 'spatial-shadow')
  }
  private time() {
    return (performance.now() - this.startTime) / 1000
  }
  private surface() {
    this.floor?.remove()
    this.floor = overlay(this.host, 'spatial-interior')
    this.host.insertBefore(this.floor, this.shadows)
    return this.floor
  }
  private fail = (error: string) => {
    if (!this.active) return
    this.errorText = error
    if (this.interior?.kind === 'gpu' && !this.failedGpu) {
      this.failedGpu = true
      this.interior.stop()
      this.interior = createCpuInterior(this.surface(), this.receive, this.fail)
      const request = this.pending ?? this.inFlight ?? this.latest
      this.inFlight = undefined
      this.pending = undefined
      void this.interior
        .start()
        .then(() => {
          if (!this.active) return
          if (this.photo) this.interior.setPhoto(this.photo)
          if (request && !this.pending && !this.inFlight)
            this.show(request.spec, request.layoutRevision, false, request.visible)
        })
        .catch((e) => this.options.error?.(message(e)))
      return
    }
    this.options.error?.(error)
  }
  async start(photo: ImageData) {
    const selected = this.options.backend
    if (selected !== 'cpu')
      try {
        this.interior = createGpuInterior(this.surface(), this.receive, this.fail)
        await this.interior.start()
      } catch (e) {
        this.failedGpu = true
        this.errorText = message(e)
        this.interior?.stop()
      }
    if (selected === 'cpu' || this.failedGpu) {
      this.interior = createCpuInterior(this.surface(), this.receive, this.fail)
      await this.interior.start()
    }
    this.setPhoto(photo)
    document.addEventListener('visibilitychange', this.visibility)
  }
  async loadGuide() {
    const g = this.options.guide
    if (!g || this.figure) return
    const epoch = ++this.epoch
    const textures = Array.isArray(g.texture) ? g.texture : [g.texture]
    if (!textures.length || textures.length > 4) throw Error('人物材质数量超出范围')
    const [geometry, images] = await Promise.all([
      fetchAsset(g.geometry).then((r) => r.arrayBuffer()),
      Promise.all(
        textures.map((path) =>
          fetchAsset(path)
            .then((r) => r.blob())
            .then(pixelsOf),
        ),
      ),
    ])
    if (!this.active || epoch !== this.epoch) return
    const actor = new GnmActor(geometry)
    const w = images.reduce((sum, img) => sum + img.width, 0),
      h = Math.max(...images.map((img) => img.height))
    if (w * h > 3500000 || w > 4096 || actor.info.texture?.[0] !== w || actor.info.texture[1] !== h)
      throw Error('人物材质与资产声明不符')
    const texture = new ImageData(w, h)
    let x = 0
    for (const img of images) {
      for (let y = 0; y < img.height; y++)
        texture.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), (y * w + x) * 4)
      x += img.width
    }
    let body = overlay(this.host, 'spatial-person'),
      renderer: PortraitRenderer
    if (this.interior.kind === 'gpu')
      try {
        renderer = createPortraitGpu(body, actor.mesh, texture)
      } catch (e) {
        this.errorText = message(e)
        body.remove()
        body = overlay(this.host, 'spatial-person')
        renderer = createPortraitCpu(body, actor.mesh, texture)
      }
    else renderer = createPortraitCpu(body, actor.mesh, texture)
    this.figure = { actor, body, renderer }
    this.sync()
  }
  setPhoto(photo: ImageData) {
    this.photo = photo
    this.interior.setPhoto(photo)
  }
  get frame() {
    return this.latest?.frame
  }
  get idle() {
    return this.interior.idle && !this.raf && !this.pending && !this.inFlight
  }
  get motion() {
    return this.current
  }
  get person() {
    return this.contact
  }
  get assets() {
    return this.figure?.actor.info
  }
  get stats() {
    return {
      backend: this.interior?.kind,
      figure: this.figure?.renderer.kind,
      frames: this.generated,
      figureFrames: this.paint,
      figureMs: this.elapsed,
      latestMs: this.frame?.ms,
      reason: this.errorText,
    }
  }
  get canvas() {
    return this.floor
  }
  show(spec: FrameSpec, layoutRevision: number, motion = false, guide = true) {
    if (!this.active) throw Error('舞台已关闭')
    const request = {
      spec: structuredClone(spec),
      layoutRevision,
      issued: ++this.counter,
      visible: guide && spec.orbit.mode === 'room',
    }
    if (motion && this.inFlight) {
      this.pending = request
      return request.issued
    }
    this.pending = undefined
    this.inFlight = request
    this.interior.show(request.spec, request.issued, motion)
    return request.issued
  }
  private receive = (f: InteriorFrame) => {
    if (!this.active) return
    const request =
      this.inFlight?.issued === f.revision
        ? this.inFlight
        : this.latest?.issued === f.revision
          ? this.latest
          : undefined
    if (!request) return
    this.latest = { ...request, frame: f, depth: undefined }
    if (this.inFlight === request) this.inFlight = undefined
    this.generated++
    this.sync()
    this.options.onRoom?.(f)
    if (this.pending && !this.inFlight) {
      this.inFlight = this.pending
      this.pending = undefined
      this.interior.show(this.inFlight.spec, this.inFlight.issued, true)
    }
  }
  hit(p: XY) {
    if (this.latest?.issued !== this.counter) return
    const answer = this.interior.hit(p)
    if (answer && answer.revision === this.latest.issued && answer.frameId === this.latest.frame.id)
      return answer
  }
  hitsGuide(p: XY) {
    const figure = this.figure
    if (!figure || !this.latest?.visible || p.x < 0 || p.x >= 1 || p.y < 0 || p.y >= 1) return false
    const c = figure.body,
      x = Math.floor(p.x * c.width),
      y = Math.floor(p.y * c.height)
    if (figure.renderer.kind === 'cpu')
      return (c.getContext('2d')?.getImageData(x, y, 1, 1).data[3] ?? 0) > 65
    const pixel = new Uint8Array(4)
    const gl = c.getContext('webgl2')
    if (!gl) return false
    gl.readPixels(x, c.height - y - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return pixel[3] > 65
  }
  occlusion(p: XY) {
    const frame = this.latest,
      person = this.figure,
      d = frame?.depth
    if (
      !frame ||
      !person ||
      !d ||
      !frame.visible ||
      ![p.x, p.y].every((n) => Number.isFinite(n) && n >= 0 && n < 1)
    )
      return
    const x = Math.floor(p.x * person.body.width),
      y = Math.floor(p.y * person.body.height)
    const center = { x: (x + 0.5) / person.body.width, y: (y + 0.5) / person.body.height }
    return {
      frameId: frame.frame.id,
      visible: this.hitsGuide(center),
      body: meshDepth(person.actor.mesh, frame.frame.camera, center),
      room: d.depth[Math.floor(center.y * d.height) * d.width + Math.floor(center.x * d.width)],
    }
  }
  go(destination: GuideDestination, frameId: number) {
    if (!this.figure?.motion || !this.latest?.visible) throw Error('请先在实景里显示导购')
    if (this.latest.issued !== this.counter || frameId !== this.latest.frame.id)
      throw Error('画面已变化，请重新选择落点')
    this.figure.motion.go(destination, this.time())
    this.draw()
  }
  act(action: GuideAction, owner: number) {
    if (!this.figure?.motion || !this.latest?.visible) throw Error('请先在实景里显示导购')
    if (this.latest.issued !== this.counter) throw Error('画面正在更新，请稍后再试')
    this.figure.motion.act(action, owner, this.time())
    this.draw()
  }
  speak(affect: Affect, seconds?: number) {
    if (!this.figure?.motion || !this.latest?.visible) throw Error('导购正在准备')
    this.figure.motion.speak(affect, this.time(), seconds)
    this.draw()
  }
  attend(at: Point3) {
    if (this.latest?.visible && this.figure?.motion) {
      this.figure.motion.attend(at, this.time())
      this.draw()
    }
  }
  syllable(word: string) {
    this.figure?.motion?.syllable(word, this.time())
  }
  hush() {
    this.figure?.motion?.hush(this.time())
  }
  private visibility = () => {
    if (!document.hidden) this.draw()
  }
  private clear() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.figure?.renderer.clear()
    this.shadows.getContext('2d')?.clearRect(0, 0, this.shadows.width, this.shadows.height)
    this.contact = undefined
    this.current = undefined
  }
  private sync() {
    const room = this.latest,
      figure = this.figure
    if (!room || !figure || !room.visible) {
      this.clear()
      return
    }
    const { spec, frame, layoutRevision } = room
    const scene = {
      room: spec.room,
      actors: spec.actors,
      eye: spec.framing?.orbitDistance ? spec.source : frame.camera,
      revision: layoutRevision,
    }
    try {
      if (!figure.motion) figure.motion = new GuideMotion(scene, this.options.guide!.home, this.time())
      else figure.motion.update(scene, this.time())
      room.depth = this.interior.readDepth()
      this.draw()
    } catch (e) {
      this.clear()
      figure.motion = undefined
      this.options.error?.(message(e))
    }
  }
  private draw = () => {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    const figure = this.figure,
      view = this.latest
    if (!this.active || !figure?.motion || !view?.visible || document.hidden) return
    const now = performance.now(),
      tick = this.time()
    const sample = figure.motion.frame(tick, view.spec.attentive)
    const cpu = figure.renderer.kind === 'cpu'
    const c = figure.body,
      width = this.floor.clientWidth,
      height = this.floor.clientHeight
    if (!width || !height) return
    const scale = Math.min(
      cpu ? 1 : Math.max(1.5, devicePixelRatio),
      Math.sqrt((cpu ? 1260000 : 3200000) / (width * height)),
    )
    const w = Math.round(width * scale),
      h = Math.round(height * scale)
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
      this.shadows.width = w
      this.shadows.height = h
    }
    try {
      const body = figure.actor.pose(sample.pose)
      this.cast(view.frame.camera, sample, body)
      figure.renderer.draw(view.frame.camera, view.depth, {
        center: body.hips,
        right: !!view.spec.rightLight,
        detail:
          (sample.phase === 'standing' || sample.phase === 'seated') &&
          Math.hypot(
            view.frame.camera.x - body.head.x,
            view.frame.camera.y - body.head.y,
            view.frame.camera.z - body.head.z,
          ) < 2.5,
      })
      this.paint++
      this.elapsed += performance.now() - now
      this.current = sample
      this.contact = body
      this.lastBody = now
      this.options.onGuide?.(sample, body)
    } catch (e) {
      this.clear()
      this.options.error?.(message(e))
      return
    }
    if (sample.live && this.active) {
      const pulse = (at: number) => {
        if (at - this.lastBody < (cpu ? 32 : 21)) {
          this.raf = requestAnimationFrame(pulse)
          return
        }
        this.draw()
      }
      this.raf = requestAnimationFrame(pulse)
    }
  }
  private cast(c: Camera, s: MotionFrame, b: BodyContact) {
    const ctx = this.shadows.getContext('2d')
    if (!ctx) return
    const w = this.shadows.width,
      h = this.shadows.height
    ctx.clearRect(0, 0, w, h)
    const ellipse = (p: Point3, rx: number, rz: number, yaw: number, strength: number) => {
      const a = project(c, p),
        b = project(c, { x: p.x + Math.cos(yaw) * rx, y: p.y, z: p.z + Math.sin(yaw) * rx })
      const d = project(c, { x: p.x - Math.sin(yaw) * rz, y: p.y, z: p.z + Math.cos(yaw) * rz })
      // A contact on the floor behind a sofa must not stain its front panel.
      const z = this.latest?.depth
      if (z && a.x >= 0 && a.x < 1 && a.y >= 0 && a.y < 1) {
        const surface = z.depth[Math.floor(a.y * z.height) * z.width + Math.floor(a.x * z.width)]
        const forward = (p.z - c.z) * Math.cos(c.yaw ?? 0) - (p.x - c.x) * Math.sin(c.yaw ?? 0)
        if (
          surface > 0 &&
          surface + 0.045 < forward * Math.cos(c.tilt) - (p.y - c.y) * Math.sin(c.tilt)
        )
          return
      }
      ctx.save()
      ctx.transform(
        (b.x - a.x) * w,
        (b.y - a.y) * h,
        (d.x - a.x) * w,
        (d.y - a.y) * h,
        a.x * w,
        a.y * h,
      )
      const shade = ctx.createRadialGradient(0, 0, 0.025, 0, 0, 1)
      shade.addColorStop(0, 'rgba(34,18,12,' + strength + ')')
      shade.addColorStop(0.4, 'rgba(34,18,12,' + strength * 0.66 + ')')
      shade.addColorStop(1, 'rgba(34,18,12,0)')
      ctx.fillStyle = shade
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    const o = s.pose.origin,
      yaw = s.pose.yaw
    ellipse({ x: o.x + 0.16, z: o.z + 0.04, y: 0 }, 0.62, 0.32, 0.16, 0.29 * (1 - s.pose.sit))
    for (const [i, p] of b.ankles.entries()) {
      const sole = { x: p.x + 0.067 * Math.sin(yaw), z: p.z - 0.067 * Math.cos(yaw), y: 0 }
      ellipse(sole, 0.123, 0.23, yaw, 0.56 * Math.max(0.25, 1 - 10 * b.footMin[i]))
    }
    if (s.target && s.pose.sit > 0.7)
      ellipse(s.target.surface, 0.38, 0.29, s.target.yaw, 0.48 * s.pose.sit)
  }
  stop() {
    this.active = false
    this.epoch++
    document.removeEventListener('visibilitychange', this.visibility)
    this.clear()
    this.figure?.renderer.stop()
    this.interior?.stop()
    this.figure?.body.remove()
    this.shadows.remove()
    this.floor?.remove()
  }
}
