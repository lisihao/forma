type Hook = {
  pick: (x: number, y: number, press?: boolean) => string | undefined
  hover: (key?: string, mode?: 'focus' | 'peek') => void
  canEdit: () => boolean
  gestureOwner?: (key?: string) => () => boolean
  orbit: (dx: number, dy: number) => void
  zoom: (factor: number) => void
  drag: (key: string, x: number, y: number) => void
  end: (key: string | undefined, x: number, y: number, moved: boolean) => void
}
type Gesture =
  | { kind: 'idle' }
  | {
      kind: 'press' | 'peek' | 'orbit' | 'drag'
      id: number
      x: number
      y: number
      key?: string
      current?: () => boolean
    }
  | { kind: 'pinch'; span: number }
export function installGestures(canvas: HTMLCanvasElement, h: Hook) {
  const contacts = new Map<number, PointerEvent>()
  const controller = new AbortController(),
    opts = { signal: controller.signal }
  let gesture: Gesture = { kind: 'idle' }
  let hold: ReturnType<typeof setTimeout> | undefined
  const cancelHold = () => {
    if (hold !== undefined) clearTimeout(hold)
    hold = undefined
  }
  const readable = (key?: string) =>
    key === 'budget' || key?.startsWith('entry/') || key?.startsWith('task/')
  const span = () => {
    const [a, b] = [...contacts.values()]
    return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
  }
  const reset = () => {
    cancelHold()
    if (gesture.kind === 'drag') h.end(undefined, 0, 0, true)
    gesture = { kind: 'idle' }
    contacts.clear()
    canvas.style.cursor = 'grab'
    h.hover()
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button || contacts.size >= 2) return
      cancelHold()
      canvas.setPointerCapture(e.pointerId)
      contacts.set(e.pointerId, e)
      if (contacts.size === 2) {
        if (gesture.kind === 'drag') h.end(undefined, 0, 0, true)
        gesture = { kind: 'pinch', span: span() }
        h.hover()
        return
      }
      h.hover()
      const key = h.pick(e.clientX, e.clientY, true)
      gesture = {
        kind: 'press',
        id: e.pointerId,
        key,
        x: e.clientX,
        y: e.clientY,
        current: h.gestureOwner?.(key),
      }
      canvas.style.cursor = 'grabbing'
      if (e.pointerType !== 'touch') h.hover(key)
      else if (readable(key)) {
        const start = gesture
        hold = setTimeout(() => {
          hold = undefined
          if (gesture !== start) return
          if (start.current && !start.current()) return reset()
          gesture = { ...start, kind: 'peek' }
          h.hover(key, 'peek')
        }, 380)
      }
    },
    opts,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!contacts.has(e.pointerId)) {
        if (gesture.kind === 'idle' && e.pointerType === 'mouse') {
          const key = h.pick(e.clientX, e.clientY)
          canvas.style.cursor = key ? 'pointer' : 'grab'
          h.hover(key)
        }
        return
      }
      contacts.set(e.pointerId, e)
      if (gesture.kind === 'pinch') {
        const next = span()
        h.zoom(next / gesture.span)
        gesture.span = next
        return
      }
      if (gesture.kind === 'idle' || gesture.id !== e.pointerId) return
      if (gesture.current && !gesture.current()) return reset()
      if (gesture.kind === 'peek') {
        const next = h.pick(e.clientX, e.clientY)
        if (readable(next) && next !== gesture.key) {
          gesture.key = next
          h.hover(next, 'peek')
        }
        return
      }
      const dx = e.clientX - gesture.x,
        dy = e.clientY - gesture.y
      if (gesture.kind === 'press') {
        if (Math.hypot(dx, dy) < 5) return
        cancelHold()
        const key = gesture.key
        gesture = { ...gesture, kind: key?.includes('/') && h.canEdit() ? 'drag' : 'orbit' }
      }
      if (gesture.kind === 'drag') h.drag(gesture.key!, e.clientX, e.clientY)
      else h.orbit(dx, dy)
      gesture.x = e.clientX
      gesture.y = e.clientY
    },
    opts,
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (!contacts.delete(e.pointerId)) return
      cancelHold()
      const current = gesture
      // A key pressed in a detached future must not be released into reality,
      // or into the next world that happens to have a key of the same name.
      if ('current' in current && current.current && !current.current()) return reset()
      gesture = { kind: 'idle' }
      if ((current.kind === 'press' || current.kind === 'drag') && current.id === e.pointerId)
        h.end(current.key, e.clientX, e.clientY, current.kind === 'drag')
      if (current.kind === 'pinch') contacts.clear()
      canvas.style.cursor = 'grab'
      if (
        e.pointerType === 'touch' &&
        (current.kind === 'press' || current.kind === 'peek') &&
        current.id === e.pointerId &&
        readable(current.key)
      )
        h.hover(current.key, 'focus')
      else h.hover()
    },
    opts,
  )
  for (const name of ['pointercancel', 'lostpointercapture'] as const)
    canvas.addEventListener(
      name,
      (e) => {
        if (contacts.has(e.pointerId)) reset()
      },
      opts,
    )
  canvas.addEventListener(
    'pointerleave',
    (e) => {
      if (e.pointerType !== 'touch' && gesture.kind === 'idle') h.hover()
    },
    opts,
  )
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      h.hover()
      h.zoom(Math.exp(-Math.max(-240, Math.min(240, e.deltaY)) * 0.0015))
    },
    { passive: false, ...opts },
  )
  canvas.addEventListener(
    'contextmenu',
    (event) => {
      if (gesture.kind === 'peek') event.preventDefault()
    },
    opts,
  )
  window.addEventListener('blur', reset, opts)
  return () => {
    cancelHold()
    controller.abort()
  }
}
