import type { MotionFrame } from '../motion/contracts'
import { MathUtils, Vector3 } from 'three'
import type { HabitatStage } from '../habitat/stage'
export type Surface = NonNullable<ReturnType<HabitatStage['workSurface']>>
type View = 'shore' | 'face' | 'floor'
type Shot = { at: [number, number, number]; yaw: number; pitch: number; zoom: number }
export function cameraDirector(stage: HabitatStage, surface: Surface, life: AbortSignal) {
  const { canvas, from, camera } = surface
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const gl = canvas.getContext('webgl2')!
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const device = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : ''
  const capable = !!device && !/SwiftShader|llvmpipe|software/i.test(device) && stage.opticsAvailable
  const allowed = () => capable && canvas.clientWidth > 760 && !matchMedia('(pointer: coarse)').matches
  let optics = false,
    requested = true
  function lens(enabled: boolean) {
    optics = enabled && allowed()
    surface.lens(optics ? 'natural' : 'clean')
    surface.request()
  }
  // Authored in subject space. Portrait and wide screens see the same world,
  // with different framing. Use the real orbit distance for the first sample.
  const shots: Record<View, (small: boolean) => Shot> = {
    shore: (small) => ({
      at: [from.x + (small ? 0.065 : 0.38), 0.75, from.z - (small ? 0.045 : 0.23)],
      yaw: 0.58,
      pitch: -0.024,
      zoom: small ? 1.21 : 0.76,
    }),
    face: (small) => ({
      at: [from.x + (small ? 0.006 : 0.106), 1.594, from.z - 0.068],
      yaw: 0.48,
      pitch: 0.016,
      zoom: small ? 5.22 : 3.53,
    }),
    floor: (small) => ({
      at: [from.x + (small ? 0.35 : 0.55), 0.585, from.z + 0.1],
      yaw: 0.38,
      pitch: 0.46,
      zoom: small ? 1.08 : 0.728,
    }),
  }
  let frame = 0,
    finish: ((complete: boolean) => void) | undefined,
    view: View = 'shore',
    last: Shot
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    finish?.(false)
    finish = undefined
  }
  function set(s: Shot) {
    last = s
    stage.frameAt(s.at, s.yaw, s.pitch, s.zoom)
  }
  let manualRevision = 0
  const manual = () => {
    manualRevision++
    stop()
    if (optics) lens(false)
  }
  canvas.addEventListener('pointerdown', manual, { capture: true, signal: life })
  canvas.addEventListener('wheel', manual, { capture: true, passive: true, signal: life })
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.target === canvas) manual()
    },
    { signal: life },
  )
  window.addEventListener(
    'resize',
    () => {
      if (!allowed() && optics) lens(false)
    },
    { signal: life },
  )
  life.addEventListener('abort', stop, { once: true })
  function go(next: View, ms = 1280) {
    stop()
    const to = shots[next](canvas.clientWidth < 700)
    const [yaw, pitch, zoom] = stage.angle()
    const target = new Vector3(...(last?.at ?? to.at))
    const fromShot = { at: target.toArray(), yaw, pitch, zoom }
    view = next
    lens(next === 'face' && requested)
    if (!last || reduced || ms === 0) {
      set(to)
      return Promise.resolve(true)
    }
    const started = performance.now()
    return new Promise<boolean>((resolve) => {
      finish = resolve
      const tick = (now: number) => {
        const t = MathUtils.smootherstep(now - started, 0, ms)
        const lerp = (a: number, b: number) => MathUtils.lerp(a, b, t)
        set({
          at: fromShot.at.map((n, i) => lerp(n, to.at[i])) as Shot['at'],
          yaw:
            yaw +
            Math.atan2(Math.sin(to.yaw - yaw), Math.cos(to.yaw - yaw)) * t +
            0.092 * Math.sin(t * Math.PI),
          pitch: lerp(pitch, to.pitch),
          zoom: Math.exp(lerp(Math.log(zoom), Math.log(to.zoom))),
        })
        if (t < 1) frame = requestAnimationFrame(tick)
        else {
          frame = 0
          finish = undefined
          resolve(true)
        }
      }
      frame = requestAnimationFrame(tick)
    })
  }
  return {
    go,
    stop,
    leave: manual,
    track() {
      stop()
      view = 'shore'
      if (optics) lens(false)
      const started = performance.now(),
        rev = manualRevision
      const [yaw, pitch, zoom] = stage.angle()
      const start = last?.at ?? shots.shore(false).at
      return (f: MotionFrame) => {
        if (manualRevision !== rev) return
        // Only the camera follows the actor. All placement and contact
        // come from the shared seat solver, including its transition phases.
        const t = reduced ? 1 : MathUtils.smootherstep(performance.now() - started, 0, 830)
        const blend = (a: number, b: number) => MathUtils.lerp(a, b, t)
        const narrow = canvas.clientWidth < 700
        const front = f.seat?.front
        const angle = front ? Math.atan2(front[0], front[2]) + 0.36 : yaw
        const at: [number, number, number] = [
          f.root[0],
          f.root[1] + 0.76 - 0.12 * f.seated,
          f.root[2] + 0.12 * f.seated,
        ]
        set({
          at: [blend(start[0], at[0]), blend(start[1], at[1]), blend(start[2], at[2])],
          yaw: blend(yaw, angle),
          pitch: blend(pitch, 0.08 + 0.05 * f.seated),
          zoom: blend(zoom, (narrow ? 1.29 : 0.83) + 0.15 * f.seated),
        })
      }
    },
    optics(on: boolean) {
      requested = on
      lens(on && view === 'face')
    },
    status: () => ({
      view,
      optics,
      capable: allowed(),
      animating: !!frame,
      position: camera.position.toArray(),
    }),
  }
}
