import type { Desk } from './session'
import type { Screen } from '../places/camera'
type Press = {
  kind: 'press' | 'spin' | 'orbit' | 'drag'
  pid: number
  target?: string
  source: number
  start: Screen
  point: Screen
}
type Hooks = {
  inspect: (id: string) => void
  render: () => void
  notice: (s: string) => void
  escape: () => void
  fail: (e: unknown) => void
  hint: (s?: string) => void
}
export function controlTable(desk: Desk, hooks: Hooks) {
  const { scene: s } = desk,
    canvas = s.canvas
  let gesture: Press | undefined
  const touches = new Map<number, Screen>()
  let pinch = 0
  const unit = (e: PointerEvent): Screen => {
    const r = canvas.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const distance = (a: Screen, b: Screen) =>
    Math.hypot((a.x - b.x) * canvas.clientWidth, (a.y - b.y) * canvas.clientHeight)
  const gap = () => {
    const [a, b] = touches.values()
    return distance(a, b)
  }
  function release() {
    if (s.view.kind === 'drag') s.leave()
    gesture = undefined
    delete canvas.dataset.down
    hooks.hint()
    hooks.render()
  }
  function cancel(e: PointerEvent) {
    touches.delete(e.pointerId)
    if (gesture?.pid === e.pointerId) release()
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || desk.state.kind !== 'ready') return
    const p = unit(e)
    canvas.setPointerCapture(e.pointerId)
    touches.set(e.pointerId, p)
    if (touches.size > 1) {
      release()
      pinch = gap()
      return
    }
    const target = s.hit(p)
    gesture = {
      kind: 'press',
      pid: e.pointerId,
      target,
      source: desk.place.revision,
      start: p,
      point: p,
    }
    canvas.dataset.down = ''
    e.preventDefault()
  })
  canvas.addEventListener('pointermove', (e) => {
    const p = unit(e)
    if (touches.has(e.pointerId)) touches.set(e.pointerId, p)
    if (touches.size >= 2) {
      const d = gap()
      if (pinch > 0 && d > 1) s.magnify(-Math.log(d / pinch) / 0.00126)
      pinch = d
      return
    }
    const g = gesture
    if (!g || g.pid !== e.pointerId) {
      if (e.pointerType === 'mouse') canvas.toggleAttribute('data-hover', !!s.hit(p))
      return
    }
    if (g.kind === 'press') {
      if (distance(g.start, p) < (e.pointerType === 'touch' ? 7 : 4)) return
      g.kind = s.view.kind === 'inspect' ? 'spin' : g.target ? 'drag' : 'orbit'
    }
    if (g.kind === 'drag' && g.target) {
      if (!desk.place.currentTarget(g.target, g.source)) {
        release()
        return
      }
      const current = s.drag(g.target, p, g.source)
      hooks.hint(current.error ?? (current.zone ? '松开放入托盘' : '松手送回原位'))
      hooks.render()
    } else s.orbit((p.x - g.point.x) * canvas.clientWidth, (p.y - g.point.y) * canvas.clientHeight)
    g.point = p
  })
  canvas.addEventListener('pointerup', (e) => {
    touches.delete(e.pointerId)
    const g = gesture
    if (!g || g.pid !== e.pointerId) return
    gesture = undefined
    delete canvas.dataset.down
    hooks.hint()
    if (desk.state.kind !== 'ready') {
      release()
      return
    }
    try {
      if (g.kind === 'drag' && g.target) {
        const end = s.preview(g.target, unit(e), g.source)
        if (end.error || !end.pending) {
          release()
          hooks.notice(end.error ?? '请重新拾取')
          return
        }
        desk.command([end.pending], end.zone ? '放入托盘' : '送回展台')
      } else if (g.kind === 'press') {
        if (s.view.kind === 'inspect') return
        if (g.target && desk.place.currentTarget(g.target, g.source)) hooks.inspect(g.target)
      }
    } catch (e) {
      release()
      hooks.fail(e)
    }
  })
  canvas.addEventListener('pointercancel', cancel)
  canvas.addEventListener('lostpointercapture', cancel)
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (desk.state.kind === 'ready' && !gesture) s.magnify(e.deltaY * (e.deltaMode ? 16 : 1))
    },
    { passive: false },
  )
  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.isComposing) return
    if (e.key === 'Escape') {
      if (gesture) release()
      else hooks.escape()
      return
    }
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      void desk.historyMove(e.shiftKey ? 'redo' : 'undo').catch(hooks.fail)
      return
    }
    if (desk.state.kind !== 'ready') return
    const keys: Record<string, () => void> = {
      ArrowLeft: () => s.orbit(-28, 0),
      ArrowRight: () => s.orbit(28, 0),
      ArrowUp: () => s.orbit(0, -24),
      ArrowDown: () => s.orbit(0, 24),
      '+': () => s.magnify(-120),
      '-': () => s.magnify(120),
      '0': () => s.reset(),
      '/': () => document.getElementById('request')?.focus(),
    }
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault()
      keys[e.key]()
      hooks.render()
    }
  })
}
