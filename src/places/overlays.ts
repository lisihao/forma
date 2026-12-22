import { basis, plus, type Screen } from './camera'
import { type Item, people, kindNames } from './blueprint'
import { getItem } from './place'
import { readings, abilities } from './blueprint'
import { type Vessel } from './pottery'
import { type Stage, clamp } from './stage'
import { btn, el, pretty, sym } from './ui'
import type { Vec } from './solid'

type Grip = 'height' | 'base' | 'belly' | 'lip'
type Hook = {
  invoke: (id: string, label: string) => void
  select: (id: string) => void
  talk: (id: string) => void
  edit: (id: string, body: Vessel) => void
  preview: (id: string, body: Vessel, revision: number) => boolean
  finish: (id: string, body: Vessel, revision: number) => void
  cancel: () => void
}
const labels = { height: '高度', base: '底径', belly: '腹径', lip: '口径' }
export function placeAt(e: HTMLElement, p: Screen & { z: number }, dx = 0, dy = 0) {
  e.hidden = !(p.z > 0.01 && p.x >= 0.009 && p.y >= 0.004 && p.x <= 0.991 && p.y <= 0.996)
  if (e.hidden) return
  e.style.left = `calc(${p.x * 100}% + ${dx}px)`
  e.style.top = `calc(${p.y * 100}% + ${dy}px)`
}
type Marker = {
  id: string
  e: HTMLButtonElement
  kind: 'person' | 'object'
  main: boolean
  action?: HTMLButtonElement
}
export class Overlays {
  private layer: HTMLElement
  private stage: Stage
  private hooks: Hook
  private markers: Marker[] = []
  private grips = new Map<Grip, HTMLButtonElement>()
  private hover = ''
  private active = ''
  private all = false
  private line?: HTMLElement
  private key = ''
  private gesture?: {
    name: Grip
    id: number
    target: string
    revision: number
    view: Stage['view']
    start: Screen
    body: Vessel
    scale: number
    candidate?: Vessel
  }
  constructor(layer: HTMLElement, stage: Stage, hooks: Hook) {
    this.layer = layer
    this.stage = stage
    this.hooks = hooks
  }
  get dragging() {
    return !!this.gesture
  }
  cancel() {
    if (!this.gesture) return false
    this.gesture = undefined
    this.hooks.cancel()
    return true
  }
  showAll(enabled: boolean) {
    this.all = enabled
    this.update()
  }
  get showLabels() {
    return this.all
  }
  highlight(id: string) {
    if (this.hover === id) return
    this.hover = id
    this.update()
  }
  sync(active: string) {
    this.active = active
    const { stage } = this,
      w = stage.place.current,
      mode = stage.view.kind
    const k = JSON.stringify([
      mode,
      stage.holding?.id,
      w.items.map((i) => [i.id, i.name, i.kind, !!i.stored, !!i.loaned, i.metrics, i.actions]),
      people(w).map((r) => [r.id, r.name]),
    ])
    if (k !== this.key) {
      this.key = k
      this.cancel()
      this.layer.replaceChildren()
      this.grips.clear()
      this.line = undefined
      this.markers = []
      this.hover = ''
      if (mode === 'room' && !stage.holding) {
        for (const r of people(w)) {
          const b = btn(
            r.name,
            () => {
              if (this.displayedTarget(r.id)) this.hooks.talk(r.id)
            },
            'MessageCircle',
            'marker person',
          )
          b.dataset.person = r.id
          b.setAttribute('aria-label', '和' + r.name + '交谈')
          this.markers.push({ e: b, id: r.id, kind: 'person', main: true })
        }
        const visible = w.items.filter((i) => !i.stored && !i.loaned)
        const first = visible.find((i) => i.surface === 'bench')?.id
        for (const i of visible) {
          const b = btn(
            i.name,
            () => {
              if (this.displayedTarget(i.id)) this.hooks.select(i.id)
            },
            undefined,
            'marker object',
          )
          b.prepend(el('i', 'pearl'))
          b.append(sym('ArrowUpRight', 13))
          b.dataset.item = i.id
          b.setAttribute('aria-label', '选择' + i.name + '，' + kindNames[i.kind])
          let action: HTMLButtonElement | undefined
          if (i.actions?.length && i.metrics?.length) {
            const label = i.actions[0].label
            action = btn(
              label,
              () => {
                if (this.displayedTarget(i.id)) this.hooks.invoke(i.id, label)
              },
              undefined,
              'actionMarker',
              'direct',
            )
            action.dataset.owner = i.id
            this.layer.append(action)
          }
          this.markers.push({ e: b, id: i.id, kind: 'object', main: i.id === first, action })
        }
        this.layer.append(...this.markers.map((k) => k.e))
      } else if (mode === 'shape') {
        this.line = el('div', 'dimension')
        this.layer.append(this.line)
        for (const name of Object.keys(labels) as Grip[]) {
          const b = btn(labels[name], () => {}, undefined, 'grip ' + name)
          b.dataset.grip = name
          b.setAttribute('role', 'slider')
          b.setAttribute('aria-orientation', name === 'height' ? 'vertical' : 'horizontal')
          b.prepend(el('i', 'pearl'))
          this.layer.append(b)
          this.grips.set(name, b)
          b.addEventListener('pointerdown', (e) => this.begin(e, b, name))
          b.addEventListener('pointermove', (e) => this.move(e))
          b.addEventListener('pointerup', (e) => this.end(e))
          b.addEventListener('pointercancel', (e) => {
            if (this.gesture?.id === e.pointerId) this.cancel()
          })
          b.addEventListener('lostpointercapture', (e) => {
            if (this.gesture?.id === e.pointerId) this.cancel()
          })
          b.addEventListener('keydown', (e) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            e.stopPropagation()
            const i = this.subject()
            if (i?.vessel && this.displayedTarget(i.id))
              this.hooks.edit(
                i.id,
                resize(i.vessel, name, ['ArrowRight', 'ArrowUp'].includes(e.key) ? 0.001 : -0.001, 0),
              )
          })
        }
      }
    }
    for (const m of this.markers) {
      if (!m.action) continue
      const i = getItem(w, m.id),
        measure = readings(w, i)[0],
        a = abilities(w, i)[0]
      if (!measure || !a) continue
      const total = measure.goal === undefined ? '' : ' / ' + pretty(measure.goal)
      const value = pretty(measure.value) + total + ' ' + measure.unit
      const name = a.enabled ? a.label : measure.goal === measure.value ? '已完成' : '暂不可用'
      m.action.disabled = !a.enabled
      m.action.setAttribute('aria-label', i.name + ' · ' + name + ' · ' + value)
      m.action.replaceChildren(el('span', '', name), el('b', '', value))
      m.action.title = i.name + ' · ' + measure.label
    }
    this.update()
  }
  private displayedTarget(id: string) {
    const frame = this.stage.painter.projection
    return !!frame && this.stage.place.currentTarget(id, frame.worldRevision)
  }
  private subject() {
    const { view, place } = this.stage
    if (view.kind === 'shape') return place.current.items.find((item) => item.id === view.id)
  }
  private begin(e: PointerEvent, b: HTMLButtonElement, name: Grip) {
    const i = this.subject(),
      stage = this.stage
    if (!i?.vessel || this.gesture || !this.displayedTarget(i.id)) return
    e.preventDefault()
    b.focus({ preventScroll: true })
    b.setPointerCapture(e.pointerId)
    const p = stage.screen(stage.itemPose(i).at),
      f = stage.painter.latest ?? stage.eye
    const scale = (2 * p.z * basis(f).tan) / stage.canvas.clientHeight
    this.gesture = {
      name,
      id: e.pointerId,
      target: i.id,
      revision: stage.place.revision,
      view: stage.view,
      start: { x: e.clientX, y: e.clientY },
      body: { ...i.vessel },
      scale,
    }
  }
  private move(e: PointerEvent) {
    const g = this.gesture,
      i = this.subject()
    if (!g || e.pointerId !== g.id) return
    if (
      !i?.vessel ||
      i.id !== g.target ||
      this.stage.place.revision !== g.revision ||
      this.stage.view !== g.view ||
      !this.stage.place.currentTarget(g.target, g.revision)
    ) {
      this.cancel()
      return
    }
    const dx = (e.clientX - g.start.x) * g.scale,
      dy = (g.start.y - e.clientY) * g.scale
    const factor = e.shiftKey ? 0.25 : 1
    const v = resize(g.body, g.name, (g.name === 'height' ? dy : dx) * factor, dy * factor)
    g.candidate = this.hooks.preview(i.id, v, g.revision) ? v : undefined
  }
  private end(e: PointerEvent) {
    const g = this.gesture
    if (!g || g.id !== e.pointerId) return
    const valid =
      this.stage.place.revision === g.revision &&
      this.stage.view === g.view &&
      this.stage.place.currentTarget(g.target, g.revision)
    this.gesture = undefined
    if (valid && g.candidate && JSON.stringify(g.candidate) !== JSON.stringify(g.body))
      this.hooks.finish(g.target, g.candidate, g.revision)
    else this.hooks.cancel()
  }
  update() {
    const { stage } = this
    if (stage.view.kind === 'shape') {
      const i = this.subject()
      if (i?.vessel) this.contour(i, stage.previewBody(i.id) ?? i.vessel)
      return
    }
    const mobile = stage.canvas.clientWidth < 600
    const hiddenBottom = mobile ? 0.79 : 0.865
    for (const { id, e, kind, main, action } of this.markers) {
      if (action) action.hidden = true
      const point = stage.anchor(id)
      if (!point) {
        e.hidden = true
        continue
      }
      const p = stage.screen(point),
        selected = this.active === id,
        over = this.hover === id
      const label = kind === 'person' || over || selected || this.all || (main && !this.active)
      const center = stage.anchor(id, 'center')!
      const mid = stage.screen(center)
      if (
        mid.z <= 0.1 ||
        p.z <= 0 ||
        p.y > 0.96 ||
        p.x < 0.01 ||
        p.x > 0.99 ||
        mid.y < 0 ||
        mid.y > 1
      ) {
        e.hidden = true
        continue
      }
      // Skip through-wall markers. The centre of a hollow vessel can be air;
      // a nearer *different* object is the only reason to hide it.
      const hit = stage.painter.hit(mid)
      if (hit && hit.id !== id && hit.depth < mid.z - 0.18 && !selected) {
        e.hidden = true
        continue
      }
      if (!label && !this.all && kind === 'object' && mobile && this.active) {
        e.hidden = true
        continue
      }
      if (action && (!this.active || selected)) {
        const floor = stage.anchor(id, 'floor')!
        const point = stage.screen(floor)
        if (point.y > 0.1 && point.y < (mobile ? 0.66 : 0.76) && point.x > 0.1 && point.x < 0.9)
          placeAt(
            action,
            {
              ...point,
              x: clamp(
                point.x,
                Math.min(0.33, 96 / stage.canvas.clientWidth),
                1 - Math.min(0.33, 96 / stage.canvas.clientWidth),
              ),
            },
            0,
            18,
          )
      }
      const topLabel = label
      const y = clamp(topLabel ? p.y + 0.014 : p.y + (mid.y - p.y) * 0.58, 0.079, hiddenBottom)
      const limit = Math.min(0.22, Math.max(0.036, (label ? 64 : 15) / stage.canvas.clientWidth))
      e.classList.toggle('selected', selected)
      e.classList.toggle('hover', over)
      e.classList.toggle('compact', !label)
      placeAt(
        e,
        { x: clamp(topLabel ? p.x : mid.x, limit, 1 - limit), y, z: p.z },
        0,
        topLabel ? -2 : 12,
      )
    }
  }
  private contour(i: Item, v: Vessel) {
    const { stage } = this
    const base = stage.itemPose(i).at,
      camera = stage.painter.latest ?? stage.eye
    const right = basis(camera).right
    const point = (r: number, y: number) => {
      const [x, , z] = plus(camera.at, base, -1),
        d = Math.max(0.001, Math.hypot(x, z))
      const angle = Math.min(0.97, Math.abs(r) / d)
      const q: Vec = [base[0] + x * angle * angle, base[1] + y, base[2] + z * angle * angle]
      return stage.screen(plus(q, right, r * Math.sqrt(1 - angle * angle)))
    }
    const lip = point(v.lip, v.height - 0.001),
      body = point(v.belly, v.waistHeight * v.height),
      bottom = point(v.base, 0.002)
    const top = point(-v.lip, v.height),
      level = point(-v.belly, v.waistHeight * v.height),
      foot = point(-v.base, 0)
    const space = stage.canvas.clientWidth
    const x = clamp(Math.min(level.x, top.x, foot.x) - 0.046, Math.min(0.26, 74 / space), 0.46)
    const high = { ...top, x }
    if (this.line) {
      placeAt(this.line, high)
      this.line.style.height = Math.max(0, (foot.y - high.y) * 100) + '%'
    }
    for (const [name, b] of this.grips) {
      const p = { height: high, lip, belly: body, base: bottom }[name]
      const val = v[name] * (name === 'height' ? 1000 : 2000)
      b.querySelector('span')!.textContent = labels[name] + ' ' + pretty(val, 0) + ' mm'
      b.setAttribute('aria-valuenow', String(Math.round(val)))
      b.setAttribute('aria-valuetext', pretty(val, 0) + ' 毫米')
      b.setAttribute(
        'aria-valuemin',
        String(
          name === 'height'
            ? 70
            : name === 'belly'
              ? Math.ceil(Math.max(v.base, v.lip, 0.03) * 2000)
              : 26,
        ),
      )
      b.setAttribute(
        'aria-valuemax',
        String(name === 'height' ? 500 : name === 'belly' ? 360 : Math.floor(v.belly * 2000)),
      )
      placeAt(b, p)
      b.classList.toggle(
        'flip',
        (name === 'height' && x * space < 110) || (name !== 'height' && (1 - p.x) * space < 111),
      )
    }
  }
}
export function resize(v: Vessel, key: Grip, delta: number, lift: number): Vessel {
  const round = (x: number) => Math.round(x * 2000) / 2000
  const value = round(v[key] + delta)
  switch (key) {
    case 'height':
      return { ...v, height: clamp(value, 0.07, 0.5) }
    case 'belly':
      return {
        ...v,
        belly: clamp(value, Math.max(0.03, v.lip, v.base), 0.18),
        waistHeight: clamp(Math.round((v.waistHeight + lift / v.height) * 100) / 100, 0.2, 0.8),
      }
    default:
      return { ...v, [key]: clamp(value, 0.013, v.belly) }
  }
}
