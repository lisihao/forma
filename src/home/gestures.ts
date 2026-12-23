import type { Workspace } from '../spatial/workspace'
import { onPlane, project, type Orbit, type Camera, type XY } from '../spatial/interior'
import { movable } from '../spatial/layout'
import type { Review } from '../spatial/space-contract'
import { worldPiece } from '../spatial/soft-parts'
import { clamp, type UI } from './context'
import { $, notice, panel, safely } from './ui'

type Base = {
  pointer: number
  start: XY
  last: XY
  origin: Orbit
  camera: Camera
  world: Workspace
  revision: number
}
type Pick = { id: string; index: number; canLift: boolean }
type Gesture =
  | (Base & { kind: 'press'; pick?: Pick; shift: boolean; guide: boolean; timer: number })
  | (Base & { kind: 'navigate'; pan: boolean })
  | (Base & { kind: 'direct'; frameId: number })
  | (Base & { kind: 'place'; id: string; part?: number; review?: Review; bad?: string })
  | { kind: 'pinch'; distance: number; zoom: number }
  | { kind: 'idle' }
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)
type PointEvent = { clientX: number; clientY: number }
export function gestures(
  ui: UI,
  draw: (motion?: boolean) => void,
  talk: () => void,
  quiet: () => void,
) {
  const view = $('viewport')
  const marker = $('guideTarget')
  let gesture: Gesture = { kind: 'idle' }
  const pointers = new Map<number, XY>()
  let timer = 0
  const stopMove = () => {
    if (gesture.kind === 'press') window.clearTimeout(gesture.timer)
    gesture = { kind: 'idle' }
    view.classList.remove('drag')
    marker.hidden = true
  }
  const point = (e: PointEvent) => {
    const r = view.getBoundingClientRect()
    return { x: (e.clientX - r.x) / r.width, y: (e.clientY - r.y) / r.height }
  }
  const span = () => {
    const p = [...pointers.values()]
    return Math.hypot((p[0].x - p[1].x) * view.clientWidth, (p[0].y - p[1].y) * view.clientHeight)
  }
  const defer = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => draw(false), 122)
  }
  function cancel() {
    if (gesture.kind === 'place') ui.preview()
    if (gesture.kind === 'navigate') ui.orbit = gesture.origin
    stopMove()
    pointers.clear()
    draw(false)
  }
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || panel.open) return
    const camera = ui.stage.frame?.camera
    if (!camera) return
    e.preventDefault()
    const p = point(e)
    pointers.set(e.pointerId, p)
    view.setPointerCapture(e.pointerId)
    if (pointers.size === 2) {
      if (gesture.kind === 'place') ui.preview()
      stopMove()
      gesture = { kind: 'pinch', distance: Math.max(1, span()), zoom: ui.orbit.zoom }
      return
    }
    if (pointers.size > 2 || gesture.kind !== 'idle') return
    const world = ui.session.world
    const guide = ui.stage.hitsGuide(p)
    const hit = guide ? undefined : ui.stage.hit(p)
    const focus = ui.view.rows.find((r) => r.actor.owner === hit?.owner)
    const pick =
      hit && focus
        ? { id: focus.id, index: hit.piece, canLift: movable(focus.actor.model.pieces[hit.piece]) }
        : undefined
    const g: Extract<Gesture, { kind: 'press' }> = {
      kind: 'press',
      pick,
      pointer: e.pointerId,
      start: p,
      last: p,
      shift: e.shiftKey,
      camera,
      origin: { ...ui.orbit },
      guide,
      world,
      revision: world.revision,
      timer: 0,
    }
    gesture = g
    if (pick?.canLift && !ui.part && ui.mode !== 'inspect' && ui.mode !== 'face') {
      g.timer = window.setTimeout(() => {
        if (gesture !== g || ui.session.world !== world || world.revision !== g.revision) return
        safely(() => {
          ui.take(pick.id, pick.index)
          gesture = { ...g, kind: 'place', id: pick.id, part: pick.index, revision: world.revision }
          view.classList.add('drag')
        })
      }, 360)
    }
  }
  const move = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return
    const p = point(e)
    pointers.set(e.pointerId, p)
    if (gesture.kind === 'pinch') {
      if (pointers.size >= 2) {
        ui.orbit.zoom = clamp((gesture.zoom * span()) / gesture.distance, 0.72, 7)
        draw(true)
      }
      return
    }
    if (gesture.kind === 'idle' || gesture.pointer !== e.pointerId) return
    if (gesture.world !== ui.session.world || gesture.revision !== gesture.world.revision) {
      cancel()
      return
    }
    const g = gesture
    const dx = p.x - g.start.x,
      dy = p.y - g.start.y
    if (g.kind === 'press') {
      if (Math.hypot(dx * view.clientWidth, dy * view.clientHeight) < 5) return
      window.clearTimeout(g.timer)
      view.classList.add('drag')
      const held = ui.part
      if (g.guide && !g.shift && ui.mode === 'room' && !held && ui.stage.frame) {
        gesture = { ...g, kind: 'direct', frameId: ui.stage.frame.id }
      } else if (
        (g.pick || held) &&
        !g.shift &&
        ui.mode !== 'inspect' &&
        ui.mode !== 'face' &&
        !g.guide
      ) {
        const id = held?.id ?? g.pick!.id
        gesture = { ...g, kind: 'place', id, part: held?.index }
      } else gesture = { ...g, kind: 'navigate', pan: g.shift || ui.mode === 'plan' }
    }
    gesture.last = p
    if (gesture.kind === 'direct') {
      marker.hidden = p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1
      marker.textContent = ui.stage.hit(p) ? '松开试坐' : '松开走到这里'
      marker.style.left = 100 * p.x + '%'
      marker.style.top = 100 * p.y + '%'
      return
    }
    if (gesture.kind === 'navigate') {
      const o = g.origin
      if (gesture.pan) {
        ui.orbit.panX = clamp(o.panX + dx, -2, 2)
        ui.orbit.panY = clamp(o.panY + dy, -2, 2)
      } else if (ui.mode === 'inspect') {
        ui.orbit.angle = o.angle + dx * 5.6
        ui.orbit.pitch = clamp(o.pitch + dy * 2, -0.22, 1.44)
      } else {
        ui.orbit.slide = clamp(o.slide - dx * 2.65, -0.74, 0.74)
        ui.orbit.panY = clamp(o.panY + dy * 0.45, -0.52, 0.52)
      }
      draw(true)
      return
    }
    if (gesture.kind !== 'place') return
    const active = gesture
    const world = g.world,
      row = world.project().rows.find((r) => r.id === active.id)
    if (!row) return
    const pose = row.object.pose
    try {
      let review: Review
      if (active.part !== undefined) {
        const piece = worldPiece(row.actor.model.pieces[active.part], pose)
        const start = project(g.camera, piece)
        const at = onPlane(g.camera, { x: start.x + dx, y: start.y + dy }, piece.y)
        const dest = clampGround(at, ui)
        review = world.preview({
          op: 'drop',
          id: row.id,
          index: active.part,
          ...dest,
          yaw: piece.yaw,
          flat: 'auto',
        })
      } else {
        const start = project(g.camera, { ...pose, y: 0 })
        const dest = clampGround(onPlane(g.camera, { x: start.x + dx, y: start.y + dy }), ui)
        review = world.preview({ op: 'move', id: row.id, pose: { ...dest, yaw: pose.yaw } })
      }
      active.bad = undefined
      active.review = review
      ui.preview(review)
    } catch (e) {
      active.bad = e instanceof Error ? e.message : String(e)
      active.review = undefined
    }
  }
  const up = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return
    pointers.delete(e.pointerId)
    const g = gesture
    if (g.kind === 'idle') return
    if (g.kind === 'pinch') {
      stopMove()
      draw(false)
      return
    }
    if (g.pointer !== e.pointerId) return
    stopMove()
    if (g.world !== ui.session.world || g.revision !== g.world.revision) {
      ui.preview()
      return
    }
    if (g.kind === 'place') {
      if (g.bad) {
        ui.preview()
        notice(g.bad, true)
        return
      }
      if (g.review) {
        ui.part = undefined
        ui.commit(g.review)
      } else ui.preview()
      return
    }
    if (g.kind === 'navigate') {
      draw(false)
      return
    }
    if (g.kind === 'direct') {
      const p = point(e)
      if (ui.mode !== 'room' || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return
      const hit = ui.stage.hit(p)
      const target = hit
        ? { kind: 'seat' as const, owner: hit.owner }
        : { kind: 'floor' as const, at: onPlane(g.camera, p) }
      ui.stage.go(target, g.frameId)
      quiet()
      return
    }
    if (g.guide) {
      talk()
      return
    }
    if (ui.part && ui.mode !== 'inspect') {
      const focus = ui.focus()
      const now = worldPiece(focus.actor.model.pieces[ui.part.index], focus.object.pose)
      const target = onPlane(g.camera, point(e), g.pick?.canLift ? 0.4 : 0)
      const position = clampGround(target, ui)
      const ref = ui.part
      const draft = g.world.preview({
        op: 'drop',
        ...ref,
        ...position,
        yaw: now.yaw,
        flat: 'auto',
      })
      ui.part = undefined
      ui.commit(draft)
      return
    }
    if (g.pick && g.pick.id !== ui.view.focus?.id) ui.commit({ op: 'focus', id: g.pick.id })
    else if (g.pick?.canLift && ui.mode !== 'inspect' && dist(point(e), g.start) < 0.012)
      notice('长按这块垫子，再拖动就能拿起来', false, 1850)
  }
  view.onpointerdown = (e) => safely(() => down(e))
  view.onpointermove = (e) => safely(() => move(e))
  view.onpointerup = (e) => safely(() => up(e))
  view.onpointercancel = cancel
  view.onlostpointercapture = (e) => {
    if (pointers.has(e.pointerId)) cancel()
  }
  view.oncontextmenu = (e) => e.preventDefault()
  view.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const q = point(e),
        a = ui.orbit,
        prev = a.zoom
      const z = clamp(prev * Math.exp(-clamp(e.deltaY, -110, 110) * 0.0027), 0.72, 7)
      if (ui.mode !== 'face' && ui.mode !== 'inspect') {
        const before = ui.stage.frame?.camera
        if (before) {
          const aim =
            ui.mode === 'plan' ? { x: 0.5, y: 0.49 } : { x: 0.5, y: innerWidth < 730 ? 0.445 : 0.438 }
          a.panX = clamp(a.panX + (q.x - aim.x - a.panX) * (1 - z / prev), -2, 2)
          a.panY = clamp(a.panY + (q.y - aim.y - a.panY) * (1 - z / prev), -2, 2)
        }
      }
      a.zoom = z
      draw(true)
      defer()
    },
    { passive: false },
  )
  window.addEventListener('blur', () => {
    if (gesture.kind !== 'idle') cancel()
  })
  return { cancel, active: () => gesture.kind !== 'idle' }
}
function clampGround(p: { x: number; z: number }, ui: UI) {
  return { x: clamp(p.x, 0, ui.view.room.w), z: clamp(p.z, 0, ui.view.room.d) }
}
