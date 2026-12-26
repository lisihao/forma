import {
  Renderer,
  type FrameInfo,
  type RenderBackend,
  type RenderBackendFactory,
  type Quality,
} from '../places/render'
import { solid, type Solid, type Vec } from '../places/solid'
import {
  lookAt,
  onPlane,
  project,
  unproject,
  basis,
  plus,
  type Screen,
  type Lens,
} from '../places/camera'
import { position, surface, toLocal, type Place, type PlaceCommand } from '../places/place'
import { onDisplay, type World, type Item } from '../places/blueprint'
import type { Actor } from '../places/mesh'
import { rulesOf, zoneAt } from '../capabilities/zones'
import { AssetStore } from '../catalogue/assets'
import { boardY, boardZ, deck, returnToStand, spot } from '../catalogue/world'

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export type Hover = { id: string; yaw: number; pitch: number; zoom: number }
export type Drag = {
  id: string
  source: number
  point: Screen
  zone?: string
  pending?: PlaceCommand
  error?: string
}
export type View = { kind: 'table' } | { kind: 'inspect'; item: Hover } | { kind: 'drag'; drag: Drag }

function trays(w: World) {
  const set: Solid[] = []
  const q = rulesOf(w)
  for (const [index, zone] of q.zones.entries()) {
    const [x, z, a, b] = zone.rect
    const box = (
      u: number,
      v: number,
      y: number,
      sx: number,
      sy: number,
      sz: number,
      color: number,
      material: Solid['material'],
      r = 0.002,
    ) => {
      const p = solid(
        'box',
        [x + u, boardY + y, boardZ + z + v],
        [sx, sy, sz],
        color,
        material,
        undefined,
        r,
      )
      p.owner = 'region-' + zone.key
      set.push(p)
    }
    // Inlaid work surface and a lifted double lip, all geometry at the support plane.
    box(0, 0, 0.0004, a, 0.001, b, index ? 0x5d382a : 0x2a5046, 'leather', 0.0004)
    for (const dir of [-1, 1]) {
      box(dir * (a / 2 - 0.005), 0, 0.0075, 0.012, 0.021, b + 0.005, 0x855b40, 'wood')
      box(dir * (a / 2 - 0.005), 0, 0.018, 0.008, 0.002, b + 0.005, 0xc4a26d, 'brass', 0.0008)
      box(0, dir * (b / 2 - 0.004), 0.0075, a - 0.006, 0.021, 0.011, 0x8d6046, 'wood')
      box(0, dir * (b / 2 - 0.004), 0.018, a - 0.01, 0.002, 0.009, 0xb99560, 'brass', 0.0008)
      box(0, dir * (b / 2 - 0.021), 0.0016, a - 0.046, 0.001, 0.0012, 0xbe9a68, 'brass', 0.0004)
      box(dir * (a / 2 - 0.023), 0, 0.0016, 0.0012, 0.001, b - 0.042, 0xbe9a68, 'brass', 0.0004)
    }
  }
  // Apron and inset rail on the visitor-facing edge.
  set.push(
    solid('box', [0, boardY - 0.427, 0.46], [2.72, 0.75, 0.074], 0x66442e, 'wood', undefined, 0.005),
  )
  set.push(
    solid('box', [0, boardY - 0.068, 0.498], [2.71, 0.006, 0.005], 0xba8a53, 'brass', undefined, 0.001),
  )
  for (const side of [-1, 1]) {
    set.push(
      solid(
        'box',
        [side * 0.535, boardY - 0.232, 0.501],
        [1.038, 0.276, 0.018],
        0x694532,
        'wood',
        undefined,
        0.004,
      ),
    )
    set.push(
      solid(
        'box',
        [side * 0.535, boardY - 0.232, 0.515],
        [0.084, 0.02, 0.017],
        0x987249,
        'brass',
        undefined,
        0.006,
      ),
    )
  }
  return set
}
export type Prepared = Awaited<ReturnType<AssetStore['prepare']>>
export class TableScene {
  readonly painter: RenderBackend
  readonly place: Place
  readonly canvas: HTMLCanvasElement
  private cache = new AssetStore()
  private parts: Solid[] = []
  private zoom = 1
  private yaw = 0
  private pitch = 0
  private bright = 1
  private ro: ResizeObserver
  private closed = false
  private last?: FrameInfo
  private viewState: View = { kind: 'table' }
  private textureSpin = 0
  private tweens = 0
  private lift = 0
  private update: (frame: FrameInfo) => void
  constructor(
    canvas: HTMLCanvasElement,
    place: Place,
    onFrame: (f: FrameInfo) => void,
    onError: (s: string) => void,
    factory: RenderBackendFactory = (...args) => new Renderer(...args),
  ) {
    this.place = place
    this.canvas = canvas
    this.update = onFrame
    this.painter = factory(
      canvas,
      (f) => {
        this.last = f
        this.update(f)
      },
      onError,
    )
    this.ro = new ResizeObserver(() => {
      if (this.parts.length) this.draw(false)
    })
    this.ro.observe(canvas)
  }
  get revision() {
    return this.place.revision
  }
  get frame() {
    return this.last
  }
  get view() {
    return this.viewState
  }
  get idle() {
    return this.painter.idle && !this.tweens
  }
  get aspect() {
    return this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1)
  }
  prepare(w: World, signal?: AbortSignal) {
    return this.cache.prepare(w, signal)
  }
  async start(signal?: AbortSignal) {
    // Boot the lightweight WASM worker pool before queuing 20+ large scene assets
    // so remote CDN/proxy connection pools never starve the worker startup timeout.
    await this.painter.start()
    signal?.throwIfAborted()
    if (this.closed) return
    const set = await this.prepare(this.place.current, signal)
    signal?.throwIfAborted()
    if (this.closed) return
    this.activate(set)
  }
  activate(set: Prepared) {
    if (this.closed) return
    this.cache.activate(set)
    this.painter.setSky(set.setting, set.sky)
    this.textureSpin = { coast: 0, grove: 0, dusk: -0.02 }[set.setting]
    this.painter.discard()
    this.zoom = 1
    this.yaw = 0
    this.pitch = 0
    this.sync()
  }
  sync() {
    this.cancelTween()
    this.viewState = { kind: 'table' }
    this.parts = [...this.place.room.parts, ...trays(this.place.current)]
    this.draw(false)
  }
  lens(): Lens {
    const world = this.place.current,
      a = this.aspect
    const home = this.place.room.home
    const base = lookAt(home.at, home.look, home.fov)
    const dist = Math.max(1.0, Math.hypot(home.at[0] - home.look[0], home.at[2] - home.look[2]))
    const extent = clamp(1.68 / a, 1, 1.965)
    const fov = clamp(
      (2 * Math.atan((Math.tan((base.fov * Math.PI) / 360) * extent) / this.zoom) * 180) / Math.PI,
      10,
      84,
    )
    const portrait = clamp((1.05 - a) * 2, 0, 1)
    const angle = this.yaw
    const distance = dist * (1 + 0.535 * portrait)
    const tilt = clamp(-base.pitch + this.pitch + 0.18 * portrait, 0.08, 1.19)
    const target: Vec = [
      0,
      home.look[1] + ((world.room?.stations.length ?? 0) > 2 ? 0.085 : 0) + 0.016 * portrait,
      home.look[2] + 0.02 * portrait,
    ]
    const at: Vec = [
      Math.sin(angle) * distance,
      target[1] + distance * Math.tan(tilt),
      target[2] + Math.cos(angle) * distance,
    ]
    return { ...lookAt(at, target, fov), sky: world.sky, spin: this.textureSpin, exposure: this.bright }
  }
  private actor(i: Item, eye: Lens): Actor {
    const asset = this.cache.active.models.get(i.look!.assetKey)
    if (!asset) throw Error('当前物件资源未就绪 ' + i.name)
    const { at, yaw } = position(this.place.room, i)
    const basic: Actor = { ...asset, id: i.id, at, yaw, ground: at[1], cast: true }
    const v = this.viewState
    if (v.kind === 'inspect' && v.item.id === i.id) {
      const { zoom, yaw, pitch } = v.item
      const half = i.proxy!.height / 2
      const desired = Math.max((2 * i.proxy!.radius) / Math.min(1, this.aspect), 2 * half)
      const center: Screen = { x: 0.5, y: this.aspect < 0.92 ? 0.395 : 0.439 }
      const dist = clamp(
        desired / (2 * basis(eye).tan * 0.63 * zoom),
        Math.max(half, i.proxy!.radius) + 0.07,
        1.04,
      )
      const target = unproject(eye, center, this.aspect, dist)
      target[1] -= half
      const pos = plus(at, plus(target, at, -1), this.lift)
      pos[1] += Math.sin(this.lift * Math.PI) * 0.089
      return {
        ...basic,
        cast: false,
        at: pos,
        yaw: basic.yaw * (1 - this.lift) + yaw * this.lift,
        pitch: pitch * this.lift,
        ground: -2,
      }
    }
    if (v.kind === 'drag' && v.drag.id === i.id) {
      const pr = this.painter.projection
      const pos = onPlane(pr?.eye ?? eye, v.drag.point, pr?.aspect ?? this.aspect, boardY)
      if (pos) {
        const landing = v.drag.pending
        const dest =
          landing?.[0] === 'put' && !v.drag.error
            ? position(this.place.room, {
                surface: landing[2],
                x: landing[3],
                z: landing[4],
                yaw: landing[5],
              }).at
            : pos
        const q: Vec = [clamp(dest[0], -1.14, 1.14), dest[1] + 0.039, clamp(dest[2], -0.55, 0.66)]
        return { ...basic, at: q, cast: true, ground: boardY }
      }
    }
    return basic
  }
  draw(quick = true) {
    if (this.closed || !this.parts.length) return
    const lens = this.lens(),
      w = this.place.current
    const actors = w.items.filter(onDisplay).map((i) => this.actor(i, lens))
    this.painter.show(
      {
        worldRevision: this.revision,
        lens,
        parts: this.parts,
        actors,
        wood: this.cache.active.wood,
        detail: this.viewState.kind === 'inspect',
      },
      quick,
    )
  }
  hit(p: Screen) {
    const h = this.painter.hit(p)
    if (!h || !this.place.currentTarget(h.id, h.worldRevision)) return
    return h.id
  }
  screen(at: Vec) {
    const p = this.painter.projection
    if (!p) return
    const q = project(p.eye, at, p.aspect)
    if (q.z < 0.01) return
    return q
  }
  center(id: string, top = 0.5) {
    const i = this.place.current.items.find((i) => i.id === id)
    if (!i) return
    const pos = position(this.place.room, i)
    pos.at[1] += i.proxy!.height * top
    return this.screen(pos.at)
  }
  point(p: Screen) {
    const frame = this.painter.projection
    if (!frame || Math.abs(this.aspect / frame.aspect - 1) > 0.025) return
    const position = onPlane(frame.eye, p, frame.aspect, boardY)
    if (!position) return
    const xy = toLocal(surface(this.place.room, deck), position)
    const zone = zoneAt(rulesOf(this.place.current), deck, xy.x, xy.z)
    return { ...xy, zone: zone?.key }
  }
  preview(id: string, p: Screen, source: number): Drag {
    const w = this.place.current
    const item = w.items.find((i) => i.id === id)
    const target = this.point(p)
    const candidate: Drag = { source, id, point: p, zone: target?.zone }
    if (!item || !this.place.currentTarget(id, source) || !target)
      return { ...candidate, error: '陈列已变化，请重新拾取' }
    try {
      if (target.zone) candidate.pending = spot(w, item, target.zone, target)
      else if (target.z < -0.175) candidate.pending = returnToStand(item)
      else return { ...candidate, error: '移到任一托盘，或送回陈列台' }
      this.place.check([candidate.pending])
    } catch (e) {
      candidate.error = e instanceof Error ? e.message : '这里放不下'
    }
    return candidate
  }
  drag(id: string, p: Screen, source: number) {
    const drag = this.preview(id, p, source)
    this.viewState = { kind: 'drag', drag }
    this.draw()
    return drag
  }
  orbit(dx: number, dy: number) {
    if (this.viewState.kind === 'inspect') {
      const item = this.viewState.item
      item.yaw += dx * 0.0105
      item.pitch = clamp(item.pitch + dy * 0.01, -Math.PI, Math.PI)
    } else {
      this.yaw = clamp(this.yaw - dx * 0.0045, -1.23, 1.23)
      this.pitch = clamp(this.pitch + dy * 0.003, -0.147, 0.68)
    }
    this.draw()
  }
  magnify(delta: number) {
    const factor = Math.exp(-delta * 0.00126)
    if (this.viewState.kind === 'inspect')
      this.viewState.item.zoom = clamp(this.viewState.item.zoom * factor, 0.67, 2.6)
    else this.zoom = clamp(this.zoom * factor, 0.74, 2.95)
    this.draw()
  }
  private cancelTween() {
    if (this.tweens) cancelAnimationFrame(this.tweens)
    this.tweens = 0
  }
  inspect(i: Item) {
    this.cancelTween()
    this.viewState = { kind: 'inspect', item: { id: i.id, yaw: i.yaw + this.yaw, pitch: 0, zoom: 1 } }
    this.lift = 0
    const start = performance.now(),
      duration = matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 342
    const step = () => {
      const t = duration ? clamp((performance.now() - start) / duration, 0, 1) : 1
      this.lift = 1 - (1 - t) ** 3
      this.tweens = t < 1 ? requestAnimationFrame(step) : 0
      this.draw(t < 1)
    }
    step()
  }
  leave() {
    this.cancelTween()
    this.viewState = { kind: 'table' }
    this.draw(false)
  }
  above() {
    this.pitch = 0.677
    this.yaw = 0
    this.zoom = this.aspect < 0.7 ? 1.78 : 1.32
    this.leave()
  }
  reset() {
    this.yaw = 0
    this.pitch = 0
    this.zoom = 1
    this.leave()
  }
  look(yaw: number, pitch: number) {
    if (!Number.isFinite(yaw + pitch)) throw Error('视角参数无效')
    this.yaw = clamp(yaw, -1.23, 1.23)
    this.pitch = clamp(-pitch - 0.218, -0.147, 0.68)
    this.draw()
  }
  quality(level: Quality) {
    this.painter.setQuality(level)
  }
  close() {
    this.closed = true
    this.cancelTween()
    this.ro.disconnect()
    this.painter.stop()
  }
}
