import { people, geometry, extent, proxyOf, type Item, type World } from './blueprint'
import {
  lookAt,
  lerpCamera,
  project,
  plus,
  basis,
  onPlane,
  type Eye,
  type Lens,
  type Screen,
} from './camera'
import { getItem, reshape, position, toLocal, surface, type Place, type PlaceCommand } from './place'
import { type Vec, group, solid, type Pose, type Solid, type Palette } from './solid'
import {
  Renderer,
  pixels,
  type Pic,
  type FrameInfo,
  type Shot,
  type RenderBackend,
  type RenderBackendFactory,
} from './render'
import { loadModel, shadowFor, type Body, type Model, type Actor } from './mesh'
import { openBook, cover } from './library'
import type { Vessel } from './pottery'
import { walk, walkable, pathTo, type XZ } from './navigation'

type View =
  | { kind: 'room' }
  | { kind: 'inspect' | 'shape'; id: string }
  | { kind: 'read'; id: string; page: number }
  | { kind: 'chat'; id: string }
export type StageView = View
type Carry = {
  id: string
  revision: number
  scene: string
  source: string
  yaw: number
  point: Screen
  on?: Item['surface']
  error?: string
  target?: Item
}
type Aim = { start: number; from: Eye; to: Eye; ms: number }
type Motion =
  | { kind: 'greet'; id: string; t: number }
  | { kind: 'walk'; id: string; route: XZ[]; step: number; returnYaw?: number }
type Geometry = { parts: Solid[]; prints: Record<string, Pic>; actors: Actor[] }
const empty = { kind: 'room' } as const
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const norm = (y: number) => Math.atan2(Math.sin(y), Math.cos(y))
export function home(place: Place, aspect: number) {
  const { at, look, fov } = place.room.home
  if (place.current.room)
    return lookAt(at, look, clamp(fov * Math.sqrt(1.15 / Math.min(1.15, aspect)), fov, 87))
  if (aspect < 0.82) return lookAt([0.19, 1.43, 2.12], [0.2, 1.08, -0.1], clamp(41 / aspect, 60, 78))
  return lookAt(at, look, clamp(61 / Math.max(1, aspect), fov, 58))
}
const keyOf = (w: World) =>
  JSON.stringify([w.title, w.sky, w.layout, w.seed, w.resident, w.style, w.guests, w.room])
export class Stage {
  readonly canvas: HTMLCanvasElement
  readonly painter: RenderBackend
  readonly place: Place
  private current: View = empty
  private viewRevision = 0
  private parts?: Geometry
  private residents = new Map<string, Actor>()
  private models = new Map<Body, Model>()
  private printCache = new Map<string, Pic>()
  private wood?: Pic
  private key = ''
  private artwork?: ReturnType<typeof openBook>
  private eyes?: Eye
  private ready = false
  private closed = false
  private raf = 0
  private prevTime = 0
  private aim?: Aim
  private route: XZ[] = []
  private input = new Set<string>()
  private motion?: Motion
  private resizing: ResizeObserver
  private retreat = false
  private drag?: Carry
  private shapeCandidate?: { id: string; world: World }
  private frameDone: (f: FrameInfo) => void
  private wake: () => void
  private shutdown = new AbortController()
  private canonical = true
  private orbitYaw = 0
  private orbitPitch = 0.14
  private factor = 1
  private orbitBase = 0.5
  private solo = false
  private debug = false
  private clock?: number
  private spin = 0
  private light = 1
  private singlePage = false
  private bookKey = ''
  private _frame?: FrameInfo
  eye: Eye
  constructor(
    canvas: HTMLCanvasElement,
    place: Place,
    onFrame: (f: FrameInfo) => void,
    onError: (message: string) => void,
    wake: () => void,
    backend: RenderBackendFactory = (canvas, frame, error) => new Renderer(canvas, frame, error),
  ) {
    this.canvas = canvas
    this.place = place
    this.frameDone = onFrame
    this.wake = wake
    this.eye = home(place, this.aspect)
    this.painter = backend(
      canvas,
      (f) => {
        this._frame = f
        this.frameDone(f)
      },
      onError,
    )
    this.resizing = new ResizeObserver(() => {
      if (!this.ready) return
      if (this.current.kind === 'room' && this.canonical) this.eye = home(place, this.aspect)
      if (this.current.kind === 'read' && this.singlePage !== this.aspect < 1.03) {
        const page =
          this.aspect < 1.03 ? this.current.page : this.current.page - (this.current.page % 2)
        this.enter({ ...this.current, page })
        this.wake()
        return
      }
      if (this.isIsolated) {
        this.fitOrbit()
        this.eye = this.objectCamera()
      }
      if (this.current.kind === 'chat') this.eye = this.chatCamera(this.current.id)
      this.aim = undefined
      this.draw(true)
    })
    this.resizing.observe(canvas)
    document.addEventListener('visibilitychange', this.onVisibility, { signal: this.shutdown.signal })
  }
  get view() {
    return this.current
  }
  get frame() {
    return this._frame
  }
  get plain() {
    return this.solo
  }
  get normalPass() {
    return this.debug
  }
  get aspect() {
    return Math.max(0.18, this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight))
  }
  get moving() {
    return !!(this.raf || this.aim || this.input.size || this.route.length || this.motion)
  }
  get idle() {
    return this.ready && !this.moving && this.painter.idle && this._frame?.phase === 'clear'
  }
  get holding() {
    return this.drag
  }
  get isIsolated() {
    return (
      this.current.kind === 'inspect' || this.current.kind === 'shape' || this.current.kind === 'read'
    )
  }
  get pageStep() {
    return this.singlePage ? 1 : 2
  }
  get totalPages() {
    return this.artwork?.pageCount ?? 0
  }
  get sceneKey() {
    return this.key
  }
  async start() {
    await Promise.all([
      this.painter.start(),
      this.prepare(this.place.current),
      pixels('/places/wood.jpg', 1280, this.shutdown.signal).then((pic) => {
        this.wood = pic
      }),
    ])
    if (!this.closed) this.sync(true)
  }
  async prepare(w: World, signal: AbortSignal = this.shutdown.signal) {
    const sky = w.sky
    const names = new Set(people(w).map((r) => r.style))
    const needs: Promise<void>[] = []
    if (!this.painter.skyReady(sky)) needs.push(this.prepareSky(sky, signal))
    for (const style of names) if (!this.models.has(style)) needs.push(this.prepareBody(style, signal))
    await Promise.all(needs)
    signal.throwIfAborted()
  }
  private async prepareBody(style: Body, signal: AbortSignal) {
    const model = await loadModel(style, signal)
    signal.throwIfAborted()
    if (!this.closed) this.models.set(style, model)
  }
  private async prepareSky(sky: Palette, signal: AbortSignal) {
    const pic = await pixels('/places/' + sky + '.jpg', 3072, signal)
    signal.throwIfAborted()
    if (!this.closed) this.painter.setSky(sky, pic)
  }
  canShow(w: World) {
    return this.painter.skyReady(w.sky) && people(w).every((p) => this.models.has(p.style))
  }
  previewBody(id: string) {
    return this.shapeCandidate?.id === id
      ? this.shapeCandidate.world.items.find((item) => item.id === id)?.vessel
      : undefined
  }
  previewShape(id: string, body: Vessel, revision: number) {
    if (
      this.closed ||
      this.place.revision !== revision ||
      this.current.kind !== 'shape' ||
      this.current.id !== id
    ) {
      this.clearShapePreview()
      return false
    }
    try {
      const item = getItem(this.place.current, id)
      const { world } = this.place.check([reshape(item, body)])
      this.shapeCandidate = { id, world }
      this.invalidate()
      this.draw(true)
      return true
    } catch (error) {
      this.clearShapePreview()
      throw error
    }
  }
  clearShapePreview() {
    if (!this.shapeCandidate) return
    this.shapeCandidate = undefined
    this.invalidate()
    this.draw(true)
  }
  /** Preserve the editor only when history changed this vessel and nothing else.
   * Object lineage is still rebased, so gestures captured before history expire. */
  continueShapeHistory(before: World) {
    const view = this.current
    if (view.kind !== 'shape') return false
    const after = this.place.snapshot()
    const prior = structuredClone(before)
    const oldItem = prior.items.find((i) => i.id === view.id)
    const newItem = after.items.find((i) => i.id === view.id)
    if (!oldItem?.vessel || !newItem?.vessel) return false
    if (JSON.stringify(oldItem.vessel) === JSON.stringify(newItem.vessel)) return false
    delete oldItem.vessel
    delete newItem.vessel
    if (JSON.stringify(prior) !== JSON.stringify(after)) return false
    this.viewRevision = this.place.revision
    return true
  }
  reconcile() {
    if (this.closed) return
    const w = this.place.current
    if (
      this.drag &&
      (!this.place.currentTarget(this.drag.id, this.drag.revision) ||
        this.drag.scene !== keyOf(w) ||
        this.drag.source !== this.sourcePose(this.drag.id))
    ) {
      this.drag = undefined
      this.invalidate()
    }
    if (this.current.kind !== 'room' && !this.place.currentTarget(this.current.id, this.viewRevision)) {
      if (this.key === keyOf(w)) this.leave()
      else {
        this.current = empty
        this.eyes = undefined
        this.solo = false
        this.artwork = undefined
      }
    }
  }
  private sourcePose(id: string) {
    const i = this.place.current.items.find((item) => item.id === id)
    return i
      ? JSON.stringify([i.surface, i.x, i.z, i.yaw, i.stored, i.loaned, proxyOf(this.place.current, i)])
      : ''
  }
  sync(reset = false, quick = false) {
    if (this.closed) return
    const w = this.place.current
    if (!this.canShow(w)) throw Error('请先载入场景所需的素材')
    if (reset || this.key !== keyOf(w)) {
      this.key = keyOf(w)
      this.painter.discard()
      this.stopMovement()
      this.motion = undefined
      this.drag = undefined
      this.current = empty
      this.eyes = undefined
      this.canonical = true
      this.solo = false
      this.eye = home(this.place, this.aspect)
      this.spin = 0
      this.residents.clear()
      for (const [n, r] of people(w).entries()) {
        const model = this.models.get(r.style)!
        const { at, yaw } = this.place.room.actorSpots[n]
        this.residents.set(r.id, {
          id: r.id,
          at: [...at],
          yaw: n === 0 && !w.room ? -0.28 : yaw,
          indices: model.indices,
          tex: model.tex,
          vertices: model.pose({ turn: n === 0 ? -0.08 : 0 }),
        })
      }
      this._frame = undefined
      this.printCache.clear()
      quick = true
    }
    if (this.current.kind !== 'room' && this.current.kind !== 'chat') {
      const id = this.current.id,
        i = w.items.find((i) => i.id === id)
      if (
        !i ||
        (this.current.kind === 'shape' && !i.vessel) ||
        (this.current.kind === 'read' && i.kind !== 'book')
      )
        this.leave()
    }
    this.ready = true
    this.invalidate()
    this.draw(quick)
    this.scheduleClock()
  }
  private invalidate() {
    this.parts = undefined
  }
  private book(i: Item) {
    const key = JSON.stringify([i.id, i.tone, i.name, i.author, i.seed])
    if (!this.printCache.has(key)) {
      if (this.printCache.size >= 20) this.printCache.delete(this.printCache.keys().next().value!)
      this.printCache.set(key, cover(i))
    }
    return this.printCache.get(key)!
  }
  itemPose(i: Item): Pose {
    if (this.isIsolated) return { at: [0, this.current.kind === 'read' ? 0.85 : 0.897, 0.112], yaw: 0 }
    return position(this.place.room, i)
  }
  get actorPoses() {
    return Array.from(this.residents.values()).map(({ id, at, yaw }) => ({ id, at, yaw }))
  }
  anchor(id: string, where: 'top' | 'center' | 'floor' = 'top'): Vec | undefined {
    const person = this.residents.get(id)
    if (person) return plus(person.at, [0, where === 'top' ? 1.78 : where === 'floor' ? 0.01 : 1.43, 0])
    const i = this.place.current.items.find((it) => it.id === id)
    if (!i) return
    const { at } = this.itemPose(i)
    const h = this.current.kind === 'read' ? 0.36 : extent(geometry(this.place.current, i)).height
    return plus(at, [0, where === 'top' ? h + 0.038 : where === 'floor' ? 0.001 : h * 0.55, 0])
  }
  screen(q: Vec) {
    const frame = this.painter.projection
    return project(frame?.eye ?? this.eye, q, frame?.aspect ?? this.aspect)
  }
  private assemble(): Geometry {
    const room = this.place.room,
      w = this.shapeCandidate?.world ?? this.place.current,
      view = this.current
    const prints: Record<string, Pic> = {}
    const isolated = this.isIsolated
    const parts: Solid[] =
      isolated && (this.solo || w.room)
        ? [solid('box', [0, 0.75, 0], [60, 0.2, 60], 0xe8e5da, 'plaster')]
        : [...room.parts]
    const actors: Actor[] = []
    if (!isolated) {
      for (const a of this.residents.values()) {
        actors.push(a)
        parts.push(...shadowFor(a))
      }
    } else if (view.kind !== 'read') {
      parts.push(
        solid('tube', [0, 0.86, 0.112], [0.433, 0.02, 0.433], 0x4c4235, 'wood', undefined, 0.004),
        solid('tube', [0, 0.882, 0.112], [0.47, 0.03, 0.47], 0x998165, 'wood', undefined, 0.004),
        solid('ring', [0, 0.878, 0.112], [0.471, 0.003, 0.471], 0xbf9359, 'brass'),
      )
    }
    for (const it of w.items) {
      if (isolated ? view.kind === 'room' || it.id !== view.id : it.stored || it.loaned) continue
      if (view.kind === 'read') {
        const bookKey = JSON.stringify([
          it.name,
          it.author,
          it.tone,
          it.pages,
          it.continuous,
          view.page,
          this.singlePage,
        ])
        if (!this.artwork || this.bookKey !== bookKey) {
          this.artwork = openBook(it, view.page, this.singlePage)
          this.bookKey = bookKey
        }
        Object.assign(prints, this.artwork.prints)
        parts.push(...group(this.artwork.parts, this.itemPose(it).at, 0, it.id))
        continue
      }
      if (it.kind === 'book') prints[it.id] = this.book(it)
      const now = new Date()
      const shape = geometry(
        w,
        it,
        it.kind === 'clock' ? now.getHours() * 60 + now.getMinutes() : undefined,
      )
      if (this.drag?.id === it.id) {
        const d = this.drag
        let { at, yaw } = d.target ? position(room, d.target) : this.heldPose(it)
        if (d.target) at = plus(at, [0, 0.015, 0])
        const hand = group(shape, at, yaw, it.id)
        if (d.error && d.target)
          for (const p of hand) {
            p.color = 0xb54430
            p.material = 'matte'
            p.print = undefined
          }
        parts.push(...hand)
      } else {
        const pose = this.itemPose(it)
        parts.push(...group(shape, pose.at, pose.yaw, it.id))
      }
    }
    return { parts, prints, actors }
  }
  private draw(quick: boolean) {
    if (!this.ready || this.closed) return
    const lens: Lens = {
      ...this.eye,
      sky: this.place.current.sky,
      spin: this.spin,
      debug: this.debug,
      studio: this.isIsolated && this.solo,
      exposure: this.light,
    }
    const scene = (this.parts ??= this.assemble())
    const shot: Shot = {
      ...scene,
      lens,
      worldRevision: this.place.revision,
      wood: this.wood,
      detail: this.isIsolated,
    }
    this.painter.show(shot, quick)
  }
  private scheduleClock() {
    clearTimeout(this.clock)
    if (
      this.closed ||
      document.hidden ||
      !this.place.current.items.some((i) => i.kind === 'clock' && !i.loaned && !i.stored)
    )
      return
    this.clock = window.setTimeout(
      () => {
        const v = this.view
        if (
          v.kind === 'room' ||
          v.kind === 'chat' ||
          getItem(this.place.current, v.id).kind === 'clock'
        ) {
          this.invalidate()
          this.draw(false)
        }
        this.scheduleClock()
      },
      60010 - (Date.now() % 60000),
    )
  }
  private onVisibility = () => {
    if (document.hidden) this.stopMovement()
    else if (this.ready) {
      this.invalidate()
      this.draw(false)
    }
    this.scheduleClock()
  }
  showNormals(enabled: boolean) {
    this.debug = enabled
    this.draw(false)
  }
  backdrop(on: boolean) {
    this.solo = on
    this.invalidate()
    this.draw(true)
  }
  rotateEnvironment(delta: number) {
    this.spin = (this.spin + delta) % 1
    this.draw(true)
  }
  exposure(factor: number) {
    this.light = clamp(factor, 0.55, 1.45)
    this.draw(true)
  }
  private frameObject() {
    const view = this.current
    if (view.kind === 'room' || view.kind === 'chat') throw Error('没有要细看的物件')
    const i = getItem(this.place.current, view.id)
    const { height, radius } =
      view.kind === 'read'
        ? { height: 0.36, radius: this.singlePage ? 0.14 : 0.285 }
        : extent(geometry(this.place.current, i))
    const center = plus(this.itemPose(i).at, [0, height * 0.49, 0])
    return { height, radius, center }
  }
  private fitOrbit() {
    const { height, radius } = this.frameObject()
    const tangent = Math.tan((17 * Math.PI) / 180)
    const read = this.current.kind === 'read',
      shape = this.current.kind === 'shape'
    const target = read
      ? Math.max(0.53, Math.min(0.825, 1 - 134 / this.canvas.clientHeight))
      : shape
        ? 0.59
        : 0.68
    const across = read ? (this.singlePage ? 0.94 : 0.84) : shape ? 0.55 : 0.72
    this.orbitBase = Math.max(
      height / (2 * tangent * target),
      radius / (tangent * across * this.aspect),
    )
    if (!read) this.orbitBase += radius * 0.51
  }
  private objectCamera() {
    const { center } = this.frameObject()
    const a = this.orbitYaw,
      b = this.orbitPitch
    const radius = this.orbitBase * this.factor
    const vertical = Math.sin(b) * radius,
      horizontal = Math.cos(b) * radius
    const at = plus(center, [Math.sin(a) * horizontal, vertical, Math.cos(a) * horizontal])
    const eye = lookAt(at, center, 34)
    // Leave space below the object for the contextual tools.
    eye.pitch -= this.current.kind === 'read' ? 0.006 : this.canvas.clientHeight < 540 ? 0.031 : 0.019
    return eye
  }
  private chatCamera(id: string) {
    const a = this.residents.get(id)!
    const yaw = a.yaw,
      dist = this.aspect < 0.85 ? 1.59 : 1.41
    const focus = plus(a.at, [0, this.aspect < 0.85 ? 1.35 : 1.31, 0])
    return lookAt(
      plus(a.at, [Math.sin(yaw) * dist, 1.57, Math.cos(yaw) * dist]),
      focus,
      this.aspect < 0.85 ? 48 : 40,
    )
  }
  enter(view: Exclude<View, { kind: 'room' }>) {
    if (this.current.kind === 'room') {
      this.eyes = this.eye
      this.retreat = this.canonical
    }
    this.stopMovement()
    this.drag = undefined
    this.current = view
    this.viewRevision = this.place.revision
    this.motion = undefined
    this.restoreActors()
    this.solo = this.solo || (view.kind !== 'chat' && !!this.place.current.room)
    this.factor = 1
    this.orbitYaw = 0
    this.orbitPitch = view.kind === 'read' ? 0 : view.kind === 'shape' ? 0.105 : 0.19
    if (view.kind === 'chat') {
      this.transition(this.chatCamera(view.id), 460)
      this.motion = { kind: 'greet', id: view.id, t: performance.now() + 220 }
      this.tick()
    } else {
      this.singlePage = this.aspect < 1.03
      this.fitOrbit()
      // The object changes location, so compose directly at its new pivot.
      this.painter.discard()
      this.eye = this.objectCamera()
    }
    this.invalidate()
    this.draw(true)
  }
  leave() {
    if (this.current.kind === 'room') {
      this.release()
      return
    }
    this.stopMovement()
    this.motion = undefined
    this.restoreActors()
    this.painter.discard()
    this.current = empty
    this.canonical = this.retreat
    this.eye = this.eyes ?? home(this.place, this.aspect)
    this.eyes = undefined
    this.solo = false
    this.drag = undefined
    this.artwork = undefined
    this.invalidate()
    this.draw(true)
  }
  goHome() {
    this.stopMovement()
    if (this.current.kind !== 'room') this.leave()
    this.canonical = true
    this.transition(home(this.place, this.aspect), 380)
  }
  center(id: string) {
    const at = this.anchor(id, 'center')
    if (!at) return
    this.canonical = false
    this.stopMovement()
    const e = lookAt(this.eye.at, at, clamp(this.eye.fov, 33, 65))
    this.transition(e, 340)
  }
  private transition(to: Eye, ms: number) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.eye = to
      this.draw(true)
      return
    }
    this.aim = { from: this.eye, to, start: performance.now(), ms }
    this.tick()
  }
  turn(dx: number, dy: number) {
    if (!Number.isFinite(dx + dy)) return
    this.aim = undefined
    this.canonical = false
    this.route = []
    if (this.isIsolated) {
      this.orbitYaw = norm(this.orbitYaw - dx * 4.1)
      this.orbitPitch = clamp(this.orbitPitch + dy * 2.6, -0.052, 1.47)
      this.eye = this.objectCamera()
    } else {
      this.eye = {
        ...this.eye,
        yaw: norm(this.eye.yaw - dx * 2.8),
        pitch: clamp(this.eye.pitch + dy * 1.94, -1.395, 1.395),
      }
    }
    if (this.drag) this.previewDrop(this.drag.point)
    else this.draw(true)
  }
  look(yaw: number, pitch: number) {
    if (this.current.kind !== 'room' || !Number.isFinite(yaw + pitch)) throw Error('视角参数无效')
    this.aim = undefined
    this.canonical = false
    this.route = []
    this.eye = { ...this.eye, yaw: norm(yaw), pitch: clamp(pitch, -1.395, 1.395) }
    if (this.drag) this.previewDrop(this.drag.point)
    else this.draw(true)
  }
  zoom(pixels: number) {
    if (!Number.isFinite(pixels)) return
    this.aim = undefined
    this.canonical = false
    const zoom = Math.exp(clamp(pixels, -540, 540) * 0.00134)
    if (this.isIsolated) {
      this.factor = clamp(this.factor * zoom, 0.48, 1.68)
      this.eye = this.objectCamera()
    } else this.eye = { ...this.eye, fov: clamp(this.eye.fov * zoom, 8, 100) }
    if (this.drag) this.previewDrop(this.drag.point)
    else this.draw(true)
  }
  private heldPose(i: Item): Pose {
    const d = this.drag!,
      { forward, up, right, tan } = basis(this.eye)
    const { height, radius } = extent(geometry(this.place.current, i))
    const distance = Math.max(0.47, height / (1.01 * tan), radius / (0.7 * tan * this.aspect))
    const at = plus(
      plus(plus(this.eye.at, forward, distance), up, -0.11 * distance * tan),
      right,
      0.1 * distance * tan * this.aspect,
    )
    at[1] -= height * 0.48
    return { at, yaw: d.yaw }
  }
  carry(id: string) {
    if (this.isIsolated || this.current.kind === 'chat') this.leave()
    const i = getItem(this.place.current, id)
    if (i.loaned || i.stored) throw Error('请先将物品放回桌面')
    this.drag = {
      id,
      revision: this.place.revision,
      scene: keyOf(this.place.current),
      source: this.sourcePose(id),
      yaw: i.yaw,
      point: { x: 0.5, y: 0.35 },
    }
    this.invalidate()
    this.draw(true)
  }
  release() {
    this.drag = undefined
    this.invalidate()
    this.draw(true)
  }
  rotateHeld(delta: number) {
    if (!this.drag) return
    this.drag.yaw = norm(this.drag.yaw + delta)
    this.previewDrop(this.drag.point)
  }
  previewDrop(p: Screen) {
    this.reconcile()
    const d = this.drag
    if (!d) return
    d.point = p
    d.on = undefined
    d.target = undefined
    d.error = undefined
    const w = this.place.current,
      room = this.place.room,
      frame = this.painter.projection
    if (!frame || !this.place.currentTarget(d.id, frame.worldRevision)) {
      d.error = '等待画面更新'
      return
    }
    const i = getItem(w, d.id)
    let nearest = Infinity
    for (const s of room.surfaces) {
      const q = onPlane(frame.eye, p, frame.aspect, s.at[1])
      if (!q) continue
      const where = toLocal(s, q)
      if (Math.abs(where.x) > s.w * 0.5 + 0.02 || Math.abs(where.z) > s.d * 0.5 + 0.02) continue
      const distance = Math.hypot(...plus(q, frame.eye.at, -1))
      if (distance >= nearest) continue
      nearest = distance
      const target = { ...i, ...where, surface: s.key as Item['surface'], yaw: d.yaw - s.yaw }
      d.target = target
      d.on = target.surface
      try {
        this.place.check([['put', target.id, target.surface, target.x, target.z, target.yaw]])
      } catch (error) {
        d.error = error instanceof Error ? error.message : '无法放置'
      }
    }
    this.invalidate()
    this.draw(true)
  }
  get dropHint() {
    const d = this.drag
    return d?.error ?? (d?.on ? '放在' + surface(this.place.room, d.on).label : '指向桌面或边柜')
  }
  dropCommand(): PlaceCommand {
    this.reconcile()
    if (this.drag) this.previewDrop(this.drag.point)
    const d = this.drag,
      i = d?.target
    if (!i || d?.error) throw Error(this.dropHint)
    return ['put', i.id, i.surface, i.x, i.z, i.yaw]
  }
  private map(skip?: string) {
    const room = this.place.room
    const actors = this.actorPoses
      .filter((a) => a.id !== skip)
      .map((a) => ({ x: a.at[0], z: a.at[2], w: 0.48, d: 0.36, yaw: a.yaw }))
    return { ...room, blocks: [...room.blocks, ...actors] }
  }
  walkTo(point: Vec) {
    if (this.current.kind !== 'room') return false
    const from = { x: this.eye.at[0], z: this.eye.at[2] }
    const route = pathTo(this.map(), from, { x: point[0], z: point[2] }, 0.2)
    if (!route.length) return false
    this.route = route
    this.aim = undefined
    this.canonical = false
    this.tick()
    return true
  }
  away(id: string) {
    const n = people(this.place.current).findIndex((p) => p.id === id),
      a = this.residents.get(id)
    if (!a || n < 0) return false
    const p = this.place.room.actorSpots[n]
    return Math.hypot(a.at[0] - p.at[0], a.at[2] - p.at[2]) > 0.04
  }
  sendBack(id: string) {
    const n = people(this.place.current).findIndex((p) => p.id === id),
      a = this.residents.get(id)
    if (!a || n < 0 || this.current.kind !== 'room') return false
    const p = this.place.room.actorSpots[n],
      from = { x: a.at[0], z: a.at[2] }
    const route = pathTo(this.map(id), from, { x: p.at[0], z: p.at[2] }, 0.215)
    if (!route.length) return false
    this.motion = {
      kind: 'walk',
      id,
      route,
      step: 0,
      returnYaw: !n && !this.place.current.room ? -0.28 : p.yaw,
    }
    this.tick()
    return true
  }
  call(id: string) {
    const a = this.residents.get(id)
    if (!a || this.current.kind !== 'room') return false
    const area = this.map(id),
      from = { x: a.at[0], z: a.at[2] }
    if (!walkable(area, from, 0.215)) return false
    const y = this.eye.yaw
    for (const angle of [0, 0.5, -0.5, 0.93, -0.93, 1.45, -1.45]) {
      const goal = {
        x: this.eye.at[0] + Math.sin(y + angle) * 1.32,
        z: this.eye.at[2] - Math.cos(y + angle) * 1.32,
      }
      if (!walkable(area, goal, 0.215)) continue
      const route = pathTo(area, from, goal, 0.215)
      if (!route.length) continue
      this.motion = { kind: 'walk', id, route, step: 0 }
      this.tick()
      return true
    }
    return false
  }
  wave(id: string) {
    this.motion = { kind: 'greet', id, t: performance.now() }
    this.tick()
  }
  private restoreActors() {
    for (const r of people(this.place.current)) {
      const a = this.residents.get(r.id)
      if (a) this.residents.set(r.id, { ...a, vertices: this.models.get(r.style)!.pose() })
    }
    this.invalidate()
  }
  private updatePerson(dt: number, now: number) {
    const m = this.motion
    if (!m) return
    const a = this.residents.get(m.id),
      r = people(this.place.current).find((r) => r.id === m.id)
    if (!a || !r) {
      this.motion = undefined
      return
    }
    const model = this.models.get(r.style)!
    if (m.kind === 'greet') {
      const u = clamp((now - m.t) / 1450, 0, 1),
        weight = Math.sin(Math.PI * u)
      this.residents.set(a.id, {
        ...a,
        vertices: model.pose({
          wave: weight,
          turn: weight * 0.13,
          talk: Math.abs(Math.sin(3 * Math.PI * u)),
        }),
      })
      if (u >= 1) this.motion = undefined
    } else {
      const from = { x: a.at[0], z: a.at[2] },
        step = advance(from, m.route, dt * 1.1)
      const look = m.route.length
        ? Math.atan2(step.x - from.x, step.z - from.z)
        : (m.returnYaw ?? Math.atan2(this.eye.at[0] - step.x, this.eye.at[2] - step.z))
      m.step += dt * 5.2
      this.residents.set(a.id, {
        ...a,
        at: [step.x, 0, step.z],
        yaw: look,
        vertices: model.pose(m.route.length ? { step: m.step } : {}),
      })
      if (!this.aim && !this.input.size && !this.route.length) {
        const target = lookAt(this.eye.at, [step.x, 1.32, step.z], this.eye.fov)
        this.eye = lerpCamera(this.eye, target, Math.min(1, dt * 7))
        this.canonical = false
      }
      if (!m.route.length) {
        this.motion = undefined
        this.wake()
      }
    }
    this.invalidate()
  }
  drive(k: string, pressed: boolean) {
    if (!pressed) {
      this.input.delete(k)
      return
    }
    if (this.current.kind !== 'room') return
    this.route = []
    this.aim = undefined
    this.canonical = false
    this.input.add(k)
    this.tick()
  }
  stopMovement() {
    this.input.clear()
    this.route = []
    this.aim = undefined
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.prevTime = 0
    if (this.motion) {
      this.motion = undefined
      this.restoreActors()
    }
  }
  private tick() {
    if (this.closed || this.raf || document.hidden) return
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0
      const dt = this.prevTime ? clamp((now - this.prevTime) / 1000, 0.001, 0.06) : 0.016
      this.prevTime = now
      if (this.aim) {
        const a = this.aim,
          t = clamp((now - a.start) / a.ms, 0, 1)
        this.eye = lerpCamera(a.from, a.to, t * t * (3 - 2 * t))
        if (t >= 1) this.aim = undefined
      }
      this.updatePerson(dt, now)
      if (this.current.kind === 'room' && (this.input.size || this.route.length)) {
        const has = (k: string) => Number(this.input.has(k))
        const yaw = norm(this.eye.yaw + (has('ArrowRight') - has('ArrowLeft')) * dt * 1.49)
        const across = has('KeyD') - has('KeyA'),
          ahead = has('KeyW') + has('ArrowUp') - has('KeyS') - has('ArrowDown')
        const f =
          ((this.input.has('ShiftLeft') ? 2.9 : 1.46) * dt) / Math.max(1, Math.hypot(across, ahead))
        const from = { x: this.eye.at[0], z: this.eye.at[2] }
        const step = this.route.length
          ? advance(from, this.route, dt * 1.72)
          : walk(
              this.map(),
              from,
              {
                x: f * (Math.sin(yaw) * ahead + Math.cos(yaw) * across),
                z: f * (Math.sin(yaw) * across - Math.cos(yaw) * ahead),
              },
              0.2,
            )
        this.eye = { ...this.eye, at: [step.x, this.eye.at[1], step.z], yaw }
      }
      if (this.drag) this.previewDrop(this.drag.point)
      else this.draw(true)
      if (this.moving) this.tick()
      else this.prevTime = 0
    })
  }
  destroy() {
    clearTimeout(this.clock)
    this.closed = true
    this.shutdown.abort()
    this.resizing.disconnect()
    this.stopMovement()
    this.painter.stop()
    this.residents.clear()
    this.models.clear()
    this.printCache.clear()
  }
}
function advance(from: XZ, route: XZ[], distance: number): XZ {
  let p = from
  while (route.length) {
    const goal = route[0],
      x = goal.x - p.x,
      z = goal.z - p.z,
      len = Math.hypot(x, z)
    if (len > distance) return { x: p.x + (x * distance) / len, z: p.z + (z * distance) / len }
    distance -= len
    p = goal
    route.shift()
  }
  return p
}
