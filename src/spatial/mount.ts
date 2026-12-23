import type { Change, Review } from './space-contract'
import { openScript } from './script'
import { SpatialStage } from './stage'
import {
  calibrate,
  defaultOrbit,
  project,
  onPlane,
  type Calibration,
  type Mode,
  type XY,
} from './interior'
import { movable, type Projection } from './layout'
import { worldPiece } from './soft-parts'
import type { InteriorFrame } from './interior-backend'
import { corners } from './floor'

export type MountedOptions = {
  mode?: Mode
  backend?: 'cpu' | 'gpu' | 'auto'
  photo?: { pixels: ImageData; lens: Calibration }
  onChange?: (view: Projection, frame: InteriorFrame) => void
  error?: (message: string) => void
}
function plain() {
  const data = new ImageData(16, 9)
  data.data.fill(244)
  return data
}
/** A small complete host for scripts. The stage and workspace can also be used
 * independently for custom shells, alternative input, headless tests and agents. */
export async function mountScript(
  container: HTMLElement,
  script: unknown,
  options: MountedOptions = {},
) {
  const app = openScript(script)
  let view = app.project(),
    mode = options.mode ?? 'plan',
    orbit = defaultOrbit(mode)
  let latest = 0,
    submitted = 0
  const room = app.definition.room
  const source = options.photo
    ? calibrate(room, options.photo.lens)
    : {
        x: room.w / 2,
        y: Math.max(room.d, room.w) * 0.53,
        z: -Math.max(room.d, room.w) * 0.92,
        u: 0.5,
        v: 0.16,
        f: 0.82,
        aspect: 16 / 9,
      }
  const previous = container.style.touchAction
  container.style.touchAction = 'none'
  // Reserved regions are measurements, not new pickable objects. Only draw
  // the plan overlay, since a room photo may already include the obstacle.
  const ns = 'http://www.w3.org/2000/svg'
  const obstacles = document.createElementNS(ns, 'svg')
  obstacles.setAttribute('viewBox', '0 0 100 100')
  obstacles.setAttribute('preserveAspectRatio', 'none')
  obstacles.setAttribute('aria-hidden', 'true')
  Object.assign(obstacles.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  })
  const outlines = room.obstacles.map(() => {
    const outline = document.createElementNS(ns, 'polygon')
    outline.setAttribute('fill', '#fdfbf247')
    outline.setAttribute('stroke', '#514c4380')
    outline.setAttribute('stroke-dasharray', '5 4')
    outline.setAttribute('vector-effect', 'non-scaling-stroke')
    obstacles.append(outline)
    return outline
  })
  const stage = new SpatialStage(container, {
    backend: options.backend,
    error: options.error,
    onRoom(frame) {
      if (frame.revision !== submitted) return
      latest = frame.revision
      if (outlines.length) {
        obstacles.style.display = mode === 'plan' ? 'block' : 'none'
        if (mode === 'plan')
          outlines.forEach((path, index) => {
            const points = corners(room.obstacles[index]).map((point) => {
              const q = project(frame.camera, { ...point, y: 0 })
              return q.x * 100 + ',' + q.y * 100
            })
            path.setAttribute('points', points.join(' '))
          })
      }
      options.onChange?.(view, frame)
    },
  })
  const draw = (review?: Review) => {
    view = app.project(review?.after)
    const inspect = mode === 'inspect'
    const actors = inspect ? (view.focus ? [view.focus.actor] : []) : view.rows.map((r) => r.actor)
    submitted = stage.show(
      {
        room: view.room,
        source,
        actors,
        orbit,
        sample: false,
        debug: false,
        warn: !view.clear,
        guides: !inspect,
        focus: view.focus?.actor.owner,
      },
      app.revision,
      !!review,
      false,
    )
  }
  const abort = new AbortController()
  const dispose = () => {
    abort.abort()
    container.style.touchAction = previous
    obstacles.remove()
    stage.stop()
  }
  try {
    await stage.start(options.photo?.pixels ?? plain())
    if (outlines.length) container.append(obstacles)
    const pointer = (e: PointerEvent) => {
      const bounds = container.getBoundingClientRect()
      return {
        x: (e.clientX - bounds.left) / bounds.width,
        y: (e.clientY - bounds.top) / bounds.height,
      }
    }
    type Grab = {
      id: string
      index: number
      pointer: number
      anchor: XY
      revision: number
      camera: InteriorFrame['camera']
      proposal?: Review
    }
    let grab: Grab | undefined
    function pick(at: XY) {
      if (submitted !== latest) return
      const hit = stage.hit(at)
      const object = hit && view.rows.find((r) => r.actor.owner === hit.owner)
      if (!hit || !object) return
      return { id: object.id, index: hit.piece, frame: hit.frameId, depth: hit.depth }
    }
    const on = (name: string, fn: (e: PointerEvent) => void) => {
      container.addEventListener(
        name,
        (e) => {
          try {
            fn(e as PointerEvent)
          } catch (error) {
            grab = undefined
            draw()
            options.error?.(error instanceof Error ? error.message : String(error))
          }
        },
        { signal: abort.signal },
      )
    }
    on('pointerdown', (e) => {
      if (e.button !== 0 || grab) return
      const at = pointer(e),
        hit = pick(at),
        camera = stage.frame?.camera
      if (!hit || !camera) return
      e.preventDefault()
      const row = view.rows.find((r) => r.id === hit.id)!
      const piece = row.actor.model.pieces[hit.index]
      grab = {
        ...hit,
        index: movable(piece) && !e.shiftKey ? hit.index : -1,
        pointer: e.pointerId,
        anchor: at,
        camera,
        revision: app.revision,
      }
      container.setPointerCapture(e.pointerId)
    })
    on('pointermove', (e) => {
      if (!grab || grab.pointer !== e.pointerId || grab.revision !== app.revision || mode === 'inspect')
        return
      const now = pointer(e),
        { id, index, anchor, camera } = grab
      const p = app.project().rows.find((r) => r.id === id)!
      const item =
        index >= 0 ? worldPiece(p.actor.model.pieces[index], p.object.pose) : { ...p.object.pose, y: 0 }
      const screen = project(camera, item)
      const target = onPlane(
        camera,
        { x: screen.x + now.x - anchor.x, y: screen.y + now.y - anchor.y },
        item.y,
      )
      const step = app.definition.dragStep
      const snap = (v: number) => (step === undefined ? v : Math.round(v / step) * step)
      const report = app.definition.boundsPolicy === 'report' && index < 0
      const x = report ? snap(target.x) : Math.max(0, Math.min(room.w, snap(target.x))),
        z = report ? snap(target.z) : Math.max(0, Math.min(room.d, snap(target.z)))
      grab.proposal = undefined
      grab.proposal = app.preview(
        index >= 0
          ? { op: 'drop', id, index, x, z, yaw: item.yaw, flat: 'auto' }
          : { op: 'move', id, pose: { x, z, yaw: item.yaw } },
      )
      draw(grab.proposal)
    })
    on('pointerup', (e) => {
      if (!grab || e.pointerId !== grab.pointer) return
      const held = grab
      grab = undefined
      if (held.revision === app.revision) {
        if (held.proposal) app.adopt(held.proposal)
        else app.apply({ op: 'focus', id: held.id })
      }
      draw()
    })
    const cancel = () => {
      if (grab) {
        grab = undefined
        draw()
      }
    }
    on('pointercancel', cancel)
    on('lostpointercapture', cancel)
    draw()
    return {
      inspect: () =>
        structuredClone({
          revision: app.revision,
          canUndo: app.canUndo,
          canRedo: app.canRedo,
          state: app.state,
          view: app.project(),
          frame: stage.frame,
          stats: stage.stats,
        }),
      save: () => app.save(),
      pick,
      patch: (change: Change) => {
        cancel()
        app.apply(change)
        draw()
      },
      undo: () => {
        cancel()
        const changed = app.undo()
        draw()
        return changed
      },
      redo: () => {
        cancel()
        const changed = app.redo()
        draw()
        return changed
      },
      switchView: (next: Mode) => {
        if (!['room', 'plan', 'inspect'].includes(next)) throw Error('未知的观察方式')
        cancel()
        mode = next
        orbit = defaultOrbit(next)
        draw()
      },
      dispose,
    }
  } catch (e) {
    dispose()
    throw e
  }
}
