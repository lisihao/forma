import type { Screen } from './camera'
import type { RenderHit } from './render'
import type { StageView } from './stage'
import type { Stage } from './stage'
import { people } from './blueprint'
type Pointer = {
  id: number
  start: Screen
  target: string
  now: Screen
  mode: 'press' | 'orbit' | 'drag'
  hit?: RenderHit
  view: StageView
  revision: number
}
type Hooks = {
  select: (id: string) => void
  open: (id: string) => void
  pick: (id: string) => void
  drop: () => void
  hint: (s: string) => void
  hover: (id: string) => void
  escape: () => void
  undo: (dir: 'undo' | 'redo') => void
  focus: () => void
  back: () => void
  blocked: () => boolean
  target: () => string
  page: (delta: number) => void
}
const drive = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'ArrowDown',
  'ShiftLeft',
])
const editable = (t: EventTarget) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement
/** One captured gesture, or a two-finger zoom. A lost pointer never drops a held
 * object. Only an explicit up on a valid surface can commit a position. */
export function installControls(stage: Stage, h: Hooks, signal: AbortSignal) {
  const canvas = stage.canvas
  let active: Pointer | undefined
  const fingers = new Map<number, Screen>()
  let pinch = 0
  const gap = () => {
    const [a, b] = Array.from(fingers.values())
    return Math.hypot((a.x - b.x) * canvas.clientWidth, (a.y - b.y) * canvas.clientHeight)
  }
  const coord = (e: PointerEvent | MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height }
  }
  let lastMove = 0
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button > 1 || h.blocked()) return
      canvas.focus({ preventScroll: true })
      const p = coord(e)
      canvas.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId, p)
      if (fingers.size > 1) {
        active = undefined
        pinch = gap()
        return
      }
      const hit = stage.painter.hit(p)
      const frame = stage.painter.projection
      active = {
        id: e.pointerId,
        start: p,
        now: p,
        mode: 'press',
        target: hit?.id ?? '',
        hit,
        view: stage.view,
        revision: frame?.worldRevision ?? -1,
      }
      h.hover('')
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (h.blocked()) return
      const p = coord(e)
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, p)
      if (fingers.size >= 2) {
        const size = gap()
        if (pinch > 0 && size > 0) stage.zoom(Math.log(pinch / size) / 0.00134)
        pinch = size
        return
      }
      const a = active
      if (!a) {
        if (fingers.size || e.pointerType === 'touch') return
        if (stage.holding) {
          stage.previewDrop(p)
          h.hint(stage.dropHint)
          return
        }
        if (stage.view.kind === 'room' && performance.now() - lastMove > 35) {
          lastMove = performance.now()
          const hit = stage.painter.hit(p)
          const id = hit?.id && stage.place.currentTarget(hit.id, hit.worldRevision) ? hit.id : ''
          canvas.classList.toggle('over', !!id)
          h.hover(id)
        }
        return
      }
      if (a.id !== e.pointerId) return
      if (a.view !== stage.view || (a.target && !stage.place.currentTarget(a.target, a.revision))) {
        active = undefined
        return
      }
      if (a.mode === 'press') {
        if (
          Math.hypot((p.x - a.start.x) * canvas.clientWidth, (p.y - a.start.y) * canvas.clientHeight) <
          6
        )
          return
        const object = stage.place.current.items.some((i) => i.id === a.target)
        if (stage.view.kind === 'room' && object && e.button !== 1 && !e.altKey && !stage.holding) {
          h.pick(a.target)
          a.mode = 'drag'
        } else if (stage.holding && e.pointerType !== 'touch' && !e.altKey) a.mode = 'drag'
        else a.mode = 'orbit'
      }
      if (a.mode === 'drag') {
        stage.previewDrop(p)
        h.hint(stage.dropHint)
      }
      if (a.mode === 'orbit') stage.turn(p.x - a.now.x, p.y - a.now.y)
      a.now = p
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerleave',
    () => {
      h.hover('')
      canvas.classList.remove('over')
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      fingers.delete(e.pointerId)
      const a = active
      if (!a || a.id !== e.pointerId) return
      active = undefined
      if (h.blocked() || a.mode === 'orbit' || a.view !== stage.view) return
      if (a.target && !stage.place.currentTarget(a.target, a.revision)) return
      if (!a.target && a.revision !== stage.place.revision) return
      const p = coord(e)
      if (stage.holding) {
        stage.previewDrop(p)
        h.drop()
        return
      }
      if (stage.view.kind === 'read') {
        h.page(p.x > 0.5 ? 2 : -2)
        return
      }
      if (stage.view.kind !== 'room') return
      if (a.target) {
        if (people(stage.place.current).some((r) => r.id === a.target)) h.open(a.target)
        else if (h.target() === a.target && e.detail >= 2) h.open(a.target)
        else h.select(a.target)
      } else {
        h.select('')
        if (a.hit && a.hit.point[1] < 0.09) stage.walkTo(a.hit.point)
      }
    },
    { signal },
  )
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      fingers.delete(e.pointerId)
      if (active?.id === e.pointerId) active = undefined
    },
    { signal },
  )
  canvas.addEventListener(
    'dblclick',
    (e) => {
      if (stage.view.kind !== 'room' || stage.holding) return
      const hit = stage.painter.hit(coord(e))
      if (hit?.id && stage.place.currentTarget(hit.id, hit.worldRevision)) h.open(hit.id)
    },
    { signal },
  )
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (h.blocked()) return
      e.preventDefault()
      stage.zoom(e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : e.ctrlKey ? 4 : 1))
    },
    { passive: false, signal },
  )
  const keyboard = (e: KeyboardEvent) => {
    const target = e.composedPath()[0]
    if (e.key === 'Escape') {
      h.escape()
      e.preventDefault()
      return
    }
    if (editable(target)) return
    if (h.blocked()) return
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
      h.undo(e.shiftKey ? 'redo' : 'undo')
      e.preventDefault()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (drive.has(e.code)) {
      if (stage.view.kind === 'read' && ['ArrowLeft', 'ArrowRight'].includes(e.code))
        h.page(e.code === 'ArrowRight' ? 2 : -2)
      else if (stage.isIsolated && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code))
        stage.turn(
          (e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0) * 0.03,
          (e.code === 'ArrowUp' ? 1 : e.code === 'ArrowDown' ? -1 : 0) * 0.03,
        )
      else stage.drive(e.code, true)
      e.preventDefault()
      return
    }
    if (e.repeat) return
    if (e.code === 'KeyF') h.focus()
    else if (e.code === 'Home' || e.code === 'KeyH') h.back()
    else if (e.code === 'KeyE' && h.target()) h.open(h.target())
    else if (e.code === 'KeyR' && stage.holding) stage.rotateHeld(Math.PI / 6)
    else if (e.code === 'Space' && stage.holding && target === canvas) h.drop()
    else if (e.code === 'Equal') stage.zoom(-100)
    else if (e.code === 'Minus') stage.zoom(100)
    else return
    e.preventDefault()
  }
  const root = canvas.getRootNode() as ShadowRoot
  root.addEventListener('keydown', keyboard as EventListener, { signal })
  window.addEventListener(
    'keyup',
    (e) => {
      if (drive.has(e.code)) stage.drive(e.code, false)
    },
    { signal },
  )
  window.addEventListener(
    'blur',
    () => {
      active = undefined
      fingers.clear()
      stage.stopMovement()
    },
    { signal },
  )
}
