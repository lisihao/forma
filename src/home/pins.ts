import { project, type Camera, type Point3, type XY } from '../spatial/interior'
import { worldPiece } from '../spatial/soft-parts'
import { partLabel } from '../spatial/upholstery'
import { $, btn, hide, label as set, paintIcon, pressed, svg } from './ui'
import { type UI, clamp, cm } from './context'
import { label, priceOf } from './selection'
import { placeAnnotation, type Box2 } from '../spatial/annotation'

function place(node: HTMLElement, x: number, y: number) {
  node.style.left = Math.round(x) + 'px'
  node.style.top = Math.round(y) + 'px'
}
const show = (id: string, on: boolean) => hide(id, !on)
function dimensions() {
  const w = $('stage').clientWidth,
    h = $('stage').clientHeight
  return { w, h, small: w < 730 }
}
export function guidePins(ui: UI) {
  const s = ui.stage,
    guide = s.person,
    cam = s.frame?.camera
  const { w, h, small } = dimensions()
  const enabled = ui.visible && !!guide && !!cam && (ui.mode === 'room' || ui.mode === 'face')
  const phase = s.motion?.phase
  const display = enabled && ui.mode === 'room'
  const node = $('guidePin')
  node.hidden = !display
  if (!enabled) return
  const head = project(cam!, guide!.eyes)
  const chest = project(cam!, guide!.pick)
  const talk = $('dialogue')
  if (display) {
    const moving = phase !== 'standing' && phase !== 'seated'
    const action = phase === 'seated' ? '起身' : moving ? '停下' : '试坐'
    if (btn('sit').textContent !== action)
      paintIcon(
        btn('sit'),
        moving ? 'CircleStop' : phase === 'seated' ? 'Footprints' : 'Armchair',
        action,
      )
    const free = w - head.x * w
    const shift = small ? 24 : 71
    const ideal =
      free > node.offsetWidth + shift + 12 ? head.x * w + shift : head.x * w - node.offsetWidth - shift
    let x = clamp(ideal, 10, w - node.offsetWidth - 10)
    let y = clamp(
      (chest.y * 0.75 + head.y * 0.25) * h - node.offsetHeight / 2,
      small ? 66 : 78,
      h - 116,
    )
    const above = small && head.y * h > 141
    node.classList.toggle('above', above)
    if (above) {
      x = clamp(head.x * w - node.offsetWidth / 2, 10, w - node.offsetWidth - 10)
      y = Math.max(66, head.y * h - node.offsetHeight - 31)
      node.style.setProperty('--leader', clamp(head.x * w - x, 14, node.offsetWidth - 14) + 'px')
    }
    place(node, x, y)
    if (head.x < -0.015 || head.x > 1.015 || head.y < -0.08 || head.y > 0.86) node.hidden = true
  }
  if (!talk.hidden) {
    const x =
      ui.mode === 'face' && !small
        ? head.x * w + 150
        : head.x * w < 0.6
          ? head.x * w + 97
          : head.x * w - talk.offsetWidth - 96
    const y = small
      ? h - talk.offsetHeight - 121
      : ui.mode === 'face'
        ? h * 0.34
        : Math.min(h * 0.51, Math.max(126, head.y * h + 135))
    place(talk, clamp(x, 12, w - talk.offsetWidth - 12), clamp(y, 66, h - talk.offsetHeight - 84))
  }
}
export function priceTag(ui: UI) {
  const focus = ui.view.focus
  if (!focus) return
  const entry = ui.choice(focus.item.key).item
  set('name', label(entry))
  set('price', priceOf(entry))
  const inCart = ui.session.world.state.basket.some((b) => b.id === focus.id)
  const buy = btn('buy')
  buy.disabled = focus.item.priceFen === undefined
  buy.title = inCart ? '从购物篮移除' : buy.disabled ? '请先核实币种和价格' : '加入购物篮'
  buy.setAttribute('aria-label', buy.title)
  pressed(buy, inCart)
  paintIcon(buy, inCart ? 'Check' : 'ShoppingBag')
}
export function pins(ui: UI, c: Camera) {
  const { w, h, small } = dimensions()
  const f = ui.view.focus,
    regular = ui.mode === 'room' || ui.mode === 'plan'
  const open = regular && !!f
  const screen = (p: Point3) => {
    const q = project(c, p)
    return { x: q.x * w, y: q.y * h }
  }
  const lines = $<HTMLElement>('lines')
  lines.replaceChildren()
  lines.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  const lead = (a: XY, b: XY) => {
    const d = 'M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y
    lines.append(
      svg('path', { d, fill: 'none', stroke: 'rgba(44,31,16,.42)', 'stroke-width': 3 }),
      svg('path', { d, fill: 'none', stroke: 'white', 'stroke-width': 1.5 }),
      svg('circle', {
        cx: a.x,
        cy: a.y,
        r: 4.5,
        fill: 'white',
        stroke: '#312b2360',
        'stroke-width': 1.5,
      }),
    )
  }
  const tag = $('tag'),
    part = $('part')
  const picked = ui.part
  tag.hidden = !open || !!picked
  part.hidden = !open || !picked
  if (f && open) {
    const a = f.actor,
      model = a.model
    if (picked) {
      const p = model.pieces[picked.index]
      if (p && picked.id === f.id) {
        const at = screen(worldPiece(p, a.pose))
        set('part', partLabel(ui.session.world.kernel.model(f.item.key), picked.index) + ' · 放置')
        const x = clamp(at.x - part.offsetWidth / 2, 12, w - part.offsetWidth - 12)
        const y = clamp(at.y - 93, 70, h - 137)
        place(part, x, y)
        lead(at, { x: x + part.offsetWidth / 2, y: y + part.offsetHeight })
      } else part.hidden = true
    } else {
      const seat = model.pieces.filter((p) => p.role === 'back' || p.role === 'seat')
      const reference = seat.find((p) => p.role === 'back' && p.x < -0.09) ?? seat[0] ?? model.pieces[0]
      const point = worldPiece(reference, a.pose)
      const at = screen({ ...point, y: Math.min(model.height, point.y + 0.11) })
      if (at.x < 0 || at.x > w || at.y < 0 || at.y > h) tag.hidden = true
      else {
        const direction = at.x < w * 0.57 ? -1 : 1
        const left =
          direction === -1 ? at.x - tag.offsetWidth - (small ? 26 : 68) : at.x + (small ? 20 : 60)
        const x = clamp(left, 12, w - tag.offsetWidth - 12)
        const y = clamp(
          at.y - tag.offsetHeight - (small ? 37 : 64),
          small ? 68 : 85,
          h - tag.offsetHeight - 104,
        )
        place(tag, x, y)
        lead(at, { x: clamp(at.x, x + 18, x + tag.offsetWidth - 18), y: y + tag.offsetHeight - 1 })
      }
    }
  }
  const status = $('status')
  show('status', regular && !!ui.view.rows.length)
  if (regular) {
    const room = ui.view.room
    const route = room.route
    if (route.length) {
      const start = route[0],
        end = route.at(-1)!
      const p = screen({ x: 0.75 * start.x + 0.25 * end.x, y: 0.005, z: 0.75 * start.z + 0.25 * end.z })
      const issue = ui.view.rows.find((e) => e.blocked || e.overlap || e.loose || !e.inside)
      const msg = ui.view.clear
        ? '通道 ' + cm(room.clearance) + ' cm'
        : issue?.blocked
          ? '挡住通道'
          : issue?.overlap
            ? '占地相交'
            : issue?.loose
              ? '散垫冲突'
              : '超出房间'
      if (status.textContent !== msg) paintIcon(status, ui.view.clear ? 'Check' : 'TriangleAlert', msg)
      status.classList.toggle('warn', !ui.view.clear)
      place(
        status,
        clamp(p.x - status.offsetWidth / 2, 10, w - status.offsetWidth - 12),
        clamp(p.y - 24, small ? 116 : 92, h - (small ? 158 : 126)),
      )
    } else status.hidden = true
  }
  guidePins(ui)
  const root = $('tools')
  if (!root.childElementCount) return
  root.classList.remove('compact')
  const frame = $('stage').getBoundingClientRect()
  const taken: Box2[] = []
  for (const id of [
    'views',
    'history',
    'tag',
    'guidePin',
    'part',
    'status',
    'dialogue',
    'zoom',
    'quick',
  ]) {
    const box = $(id).getBoundingClientRect()
    if (box.width && box.height)
      taken.push({ x: box.x - frame.x, y: box.y - frame.y, w: box.width, h: box.height })
  }
  if (ui.visible && ui.stage.person && ui.mode === 'room') {
    const eyes = screen(ui.stage.person.eyes)
    taken.push({
      x: eyes.x - (small ? 23 : 53),
      y: eyes.y - (small ? 21 : 52),
      w: small ? 46 : 106,
      h: small ? 57 : 144,
    })
  }
  const bounds = { x: 12, y: small ? 64 : 18, w: w - 24, h: Math.max(0, h - (small ? 154 : 101)) }
  for (const card of document.querySelectorAll<HTMLElement>('.pinBoard')) {
    const r = ui.view.room,
      subject = ui.view.rows.find((t) => t.id === card.dataset.subject) ?? f
    const anchor = card.dataset.anchor
    const p =
      anchor === 'object' && subject
        ? screen({ ...subject.actor.pose, y: subject.actor.model.height + 0.22 })
        : anchor === 'floor'
          ? screen({ x: r.w * 0.48, y: 0, z: r.d * 0.2 })
          : screen({ x: r.w * 0.41, y: 1.63, z: r.d })
    const slot = placeAnnotation(
      bounds,
      {
        x: p.x - card.offsetWidth / 2,
        y: p.y - card.offsetHeight / 2,
        w: card.offsetWidth,
        h: card.offsetHeight,
      },
      taken,
    )
    if (!slot) {
      root.classList.add('compact')
      break
    }
    place(card, slot.x, slot.y)
    taken.push(slot)
  }
}
