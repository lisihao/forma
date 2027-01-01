import * as T from 'three'
import type { Surface } from './camera'
import { fitCircle, type Point } from './contracts'

export function projectGround(
  { canvas, camera, from }: Surface,
  x: number,
  y: number,
  walkable: T.Object3D[],
) {
  const r = canvas.getBoundingClientRect()
  const ray = new T.Raycaster()
  ray.setFromCamera(
    new T.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2),
    camera,
  )
  const hit = ray.intersectObjects(walkable, false)[0]?.point
  if (!hit || hit.distanceTo(from) > 5) return
  return { x: hit.x - from.x, z: hit.z - from.z }
}
export function drawOnDeck(
  surface: Surface,
  notice: (s: string) => void,
  done: (p: Point & { radius: number }) => void,
  signal: AbortSignal,
) {
  const { canvas, scene, from } = surface
  const walkable: T.Object3D[] = []
  scene.traverseVisible((obj) => {
    if (obj.userData.walkable) walkable.push(obj)
  })
  if (!walkable.length) throw Error('这个世界没有可绘制的地面。')
  const ink = new T.MeshBasicMaterial({
    color: 0xffdf8a,
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  })
  const ring = new T.Mesh(new T.RingGeometry(0.977, 1, 112).rotateX(-Math.PI / 2), ink)
  ring.position.copy(from)
  ring.position.y += 0.018
  ring.visible = false
  const path = new T.BufferGeometry()
  const attr = new T.BufferAttribute(new Float32Array(3 * 512), 3)
  path.setAttribute('position', attr)
  path.setDrawRange(0, 0)
  const trail = new T.Line(path, new T.LineBasicMaterial({ color: 0xfff3c9, depthWrite: false }))
  trail.frustumCulled = false
  trail.position.copy(ring.position)
  scene.add(ring, trail)
  const points: Point[] = []
  let pointer: number | undefined
  const swallow = (e: PointerEvent) => {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  function sample(e: PointerEvent) {
    const p = projectGround(surface, e.clientX, e.clientY, walkable)
    const last = points.at(-1)
    if (!p || points.length >= 512 || (last && Math.hypot(p.x - last.x, p.z - last.z) < 0.008)) return
    attr.setXYZ(points.length, p.x, 0, p.z)
    attr.needsUpdate = true
    points.push(p)
    path.setDrawRange(0, points.length)
    const circle = fitCircle(points)
    const origin = points[0]
    const center = circle ?? {
      x: (origin.x + p.x) / 2,
      z: (origin.z + p.z) / 2,
      radius: Math.min(1.32, Math.hypot(origin.x - p.x, origin.z - p.z) / 2),
    }
    ring.position.set(from.x + center.x, from.y + 0.018, from.z + center.z)
    ring.scale.setScalar(center.radius)
    ring.visible = points.length > 1
    surface.request()
  }
  const opts = { capture: true, signal }
  canvas.style.cursor = 'crosshair'
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      swallow(e)
      if (pointer !== undefined) return
      pointer = e.pointerId
      points.length = 0
      canvas.setPointerCapture(pointer)
      sample(e)
    },
    opts,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      swallow(e)
      if (pointer === e.pointerId) sample(e)
    },
    opts,
  )
  function end(e: PointerEvent) {
    swallow(e)
    if (pointer !== e.pointerId) return
    pointer = undefined
    if (e.type === 'pointerup') sample(e)
    const found = fitCircle(points)
    if (found && e.type === 'pointerup') done(found)
    else {
      ring.visible = false
      path.setDrawRange(0, 0)
      surface.request()
      notice('在脚边的木地板上，慢慢画一个完整的圈。')
    }
  }
  canvas.addEventListener('pointerup', end, opts)
  canvas.addEventListener('pointercancel', end, opts)
  signal.addEventListener(
    'abort',
    () => {
      if (pointer !== undefined && canvas.hasPointerCapture(pointer))
        canvas.releasePointerCapture(pointer)
      canvas.style.removeProperty('cursor')
      scene.remove(ring, trail)
      ring.geometry.dispose()
      ink.dispose()
      path.dispose()
      trail.material.dispose()
      surface.request()
    },
    { once: true },
  )
}
