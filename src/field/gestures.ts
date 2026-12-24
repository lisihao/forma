import { stackMove, checkStack, type StackSpec } from '../spatial/stacks'
import { $, modal, thumb } from './ui'
import { slotCode, type DeckView } from './deck-view'

type Link = { id?: string; slot?: number }
type Gesture = {
  pointer: number
  x: number
  y: number
  px: number
  py: number
  hit: Link
  mode: 'pressed' | 'drag' | 'orbit' | 'pan'
  canvas: boolean
  secondary: boolean
  revision: number
}
type Options = {
  surface: () => DeckView | undefined
  spec: () => StackSpec
  selected: () => string
  generation: () => number
  allowed: () => boolean
  select: (id: string) => void
  act: (hit: Link) => void
  move: (id: string, dest: number) => void
  observe: () => void
}
export function installGestures(o: Options) {
  let gesture: Gesture | undefined
  let ghost: HTMLElement | undefined, highlighted: HTMLElement | undefined
  const contacts = new Map<number, { x: number; y: number }>()
  let pinch: number | undefined
  const canvasAt = (t: EventTarget | null) => t instanceof HTMLCanvasElement && !!t.closest('#three')
  const work = $('work')
  const tip = $('tip')
  function linkAt(x: number, y: number, target: Element | null, ignore?: string): Link {
    const button = target?.closest<HTMLElement>('[data-cargo],[data-slot]')
    if (button && work.contains(button))
      return {
        id: button.dataset.cargo,
        slot: button.dataset.slot !== undefined ? Number(button.dataset.slot) : undefined,
      }
    if (target?.closest('#three')) return o.surface()?.pick(x, y, ignore) ?? {}
    if (target?.closest('#manifest,#waiting,#selection')) return { slot: -1 }
    return {}
  }
  function cleanup() {
    if (gesture && work.hasPointerCapture(gesture.pointer)) work.releasePointerCapture(gesture.pointer)
    gesture = undefined
    document.body.classList.remove('dragging')
    ghost?.remove()
    ghost = undefined
    o.surface()?.endLift()
    highlighted?.classList.remove('dropTarget')
    highlighted = undefined
    tip.hidden = true
  }
  function stop() {
    cleanup()
    contacts.clear()
    pinch = undefined
  }
  function distance() {
    const [a, b] = [...contacts.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  work.addEventListener('contextmenu', (e) => {
    if (canvasAt(e.target)) e.preventDefault()
  })
  work.addEventListener('dragstart', (e) => {
    if ((e.target as Element).closest('[data-cargo]')) e.preventDefault()
  })
  work.addEventListener('pointerdown', (e) => {
    tip.hidden = true
    if (!o.allowed() || modal.open) return
    const target = e.target as Element,
      isCanvas = canvasAt(target)
    if (!isCanvas && !target.closest('[data-cargo]')) return
    if (isCanvas && e.pointerType === 'touch') {
      contacts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (contacts.size === 2) {
        cleanup()
        pinch = distance()
        o.observe()
        return
      }
      if (contacts.size > 2 || pinch !== undefined) return
    }
    if (gesture) return
    const hit = linkAt(e.clientX, e.clientY, target)
    gesture = {
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      px: e.clientX,
      py: e.clientY,
      hit,
      mode: 'pressed',
      canvas: isCanvas,
      secondary: e.shiftKey || e.button === 2,
      revision: o.generation(),
    }
    if (isCanvas) work.setPointerCapture(e.pointerId)
  })
  function hover(event: PointerEvent) {
    if (
      event.pointerType === 'touch' ||
      !o.allowed() ||
      !(event.target instanceof Element) ||
      !event.target.closest('#area')
    ) {
      tip.hidden = true
      return
    }
    const target = event.target
    const hit = linkAt(event.clientX, event.clientY, target)
    if (canvasAt(target))
      (target as HTMLCanvasElement).style.cursor = hit.slot !== undefined ? 'pointer' : 'grab'
    if (hit.slot === undefined || hit.slot < 0) {
      tip.hidden = true
      return
    }
    const spec = o.spec(),
      slot = spec.slots[hit.slot],
      selected = o.selected()
    let text = slotCode(hit.slot, spec.plan.columns) + ' · '
    if (selected) {
      try {
        const plan = stackMove(spec, selected, hit.slot)
        const state = checkStack(plan)
        text += '可放入 ' + selected + ' · 放置后两排差 ' + state.delta + ' 吨'
      } catch (error) {
        text += error instanceof Error ? error.message : '不可放入'
      }
    } else {
      const stack = [...slot].reverse().map((id) => {
        const item = spec.items.find((r) => r.id === id)!
        return item.id + ' ' + item.massT + ' 吨 · 第 ' + item.rank + ' 批'
      })
      text += stack.length ? (stack.length > 1 ? '自上而下  ' : '') + stack.join(' ／ ') : '空位'
    }
    tip.textContent = text
    const box = $('area').getBoundingClientRect()
    tip.hidden = false
    tip.style.left =
      Math.max(6, Math.min(event.clientX - box.left + 15, box.width - tip.offsetWidth - 8)) + 'px'
    tip.style.top = Math.max(6, event.clientY - box.top - tip.offsetHeight - 14) + 'px'
  }
  work.addEventListener('pointerleave', () => {
    tip.hidden = true
  })
  window.addEventListener('pointermove', (e) => {
    if (contacts.has(e.pointerId)) {
      contacts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinch !== undefined) {
        if (contacts.size === 2) {
          const next = distance()
          if (pinch > 4 && next > 4) o.surface()?.zoom(next / pinch)
          pinch = next
        }
        return
      }
    }
    if (!gesture) {
      hover(e)
      return
    }
    const g = gesture
    if (g.pointer !== e.pointerId) return
    if (g.revision !== o.generation() || !o.allowed()) {
      stop()
      return
    }
    const dx = e.clientX - g.px,
      dy = e.clientY - g.py
    if (g.mode === 'pressed') {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return
      if (g.secondary && g.canvas) g.mode = 'pan'
      else if (g.hit.id) {
        g.mode = 'drag'
        work.setPointerCapture(g.pointer)
        const item = o.spec().items.find((r) => r.id === g.hit.id)
        if (!item) {
          cleanup()
          return
        }
        ghost = document.createElement('div')
        ghost.id = 'ghost'
        ghost.append(thumb(item), document.createTextNode(item.id + ' · ' + item.massT + ' 吨'))
        document.body.append(ghost)
        document.body.classList.add('dragging')
        o.select(item.id)
        if (!gesture) return
      } else if (g.canvas) {
        g.mode = 'orbit'
      } else {
        cleanup()
        return
      }
      if (g.mode !== 'drag') o.observe()
    }
    g.px = e.clientX
    g.py = e.clientY
    if (g.mode === 'drag') {
      if (ghost) {
        ghost.style.left = e.clientX + 'px'
        ghost.style.top = e.clientY - 32 + 'px'
      }
      const target = document.elementFromPoint(e.clientX, e.clientY)
      const link = linkAt(e.clientX, e.clientY, target, g.hit.id)
      const next =
        link.slot === undefined
          ? undefined
          : (work.querySelector<HTMLElement>('#area [data-slot="' + link.slot + '"]') ?? undefined)
      if (next !== highlighted) {
        highlighted?.classList.remove('dropTarget')
        highlighted = next
        highlighted?.classList.add('dropTarget')
      }
      o.surface()?.lift(g.hit.id!, e.clientX, e.clientY)
    } else if (g.mode === 'orbit') o.surface()?.orbit(dx, dy)
    else if (g.mode === 'pan') o.surface()?.pan(dx, dy)
  })
  window.addEventListener('pointerup', (e) => {
    contacts.delete(e.pointerId)
    if (!contacts.size) pinch = undefined
    if (!gesture || gesture.pointer !== e.pointerId) return
    const g = gesture
    const current = g.revision === o.generation() && o.allowed()
    const target = document.elementFromPoint(e.clientX, e.clientY)
    const end = g.mode === 'drag' ? linkAt(e.clientX, e.clientY, target, g.hit.id) : undefined
    cleanup()
    if (!current) return
    if (g.mode === 'drag' && end?.slot !== undefined && g.hit.id) o.move(g.hit.id, end.slot)
    else if (g.mode === 'pressed' && g.canvas && e.button === 0) o.act(g.hit)
  })
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
  work.addEventListener('lostpointercapture', (e) => {
    if (gesture?.pointer === e.pointerId) cleanup()
  })
  work.addEventListener('click', (e) => {
    const button = (e.target as Element).closest<HTMLElement>('[data-slot],[data-cargo]')
    if (!button || !o.allowed() || modal.open) return
    o.act(linkAt(e.clientX, e.clientY, button))
  })
  let lastWheel = -Infinity
  $('three').addEventListener(
    'wheel',
    (e) => {
      if (!o.allowed() || !o.surface()) return
      e.preventDefault()
      if (performance.now() - lastWheel > 220) o.observe()
      lastWheel = performance.now()
      o.surface()?.zoom(Math.exp(-Math.sign(e.deltaY) * Math.min(140, Math.abs(e.deltaY)) * 0.002))
    },
    { passive: false },
  )
  $('three').addEventListener('keydown', (e) => {
    if (!o.allowed() || !o.surface()) return
    const actions: Record<string, () => void> = {
      ArrowLeft: () => o.surface()?.orbit(-20, 0),
      ArrowRight: () => o.surface()?.orbit(20, 0),
      ArrowUp: () => o.surface()?.orbit(0, 16),
      ArrowDown: () => o.surface()?.orbit(0, -16),
      '+': () => o.surface()?.zoom(1.16),
      '-': () => o.surface()?.zoom(1 / 1.16),
    }
    if (Object.hasOwn(actions, e.key)) {
      e.preventDefault()
      o.observe()
      actions[e.key]()
    }
  })
  return { stop }
}
