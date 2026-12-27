import * as THREE from 'three'
import { desk } from '../spatial/desk'
import type { WorldNavigation } from '../plugins/types'

export type NavigationMode = 'orbit' | 'walk' | 'bird'
type Pose = { position: THREE.Vector3; quaternion: THREE.Quaternion; zoom: number; fov: number }
type Transition = { from: Pose; to: Pose; start: number; duration: number }
type Rect = WorldNavigation['bounds']
const floor: Rect = [0.18, 6.22, 0.18, 5.76]
const halfWidth = 1.82,
  halfDepth = 0.955

/** Camera motion is advanced exclusively by the host's demand-driven paint. */
export function createNavigation(
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
  request: () => void,
  reduced: boolean,
  modeChanged: (mode: NavigationMode) => void,
  orbitPose: () => void,
) {
  let mode: NavigationMode = 'orbit'
  let config: WorldNavigation | undefined
  let transition: Transition | undefined
  let route: THREE.Vector3[] = []
  const turning = new THREE.Vector2()
  let areas: Rect[] = [floor]
  let last: number | undefined
  let blocked = false
  let yaw = 0,
    pitch = 0
  const velocity = new THREE.Vector3()
  const keys = new Set<string>()
  const controller = new AbortController()
  const capture = (): Pose => ({
    position: camera.position.clone(),
    quaternion: camera.quaternion.clone(),
    zoom: camera.zoom,
    fov: camera.fov,
  })
  function apply(p: Pose) {
    camera.position.copy(p.position)
    camera.quaternion.copy(p.quaternion)
    camera.zoom = p.zoom
    camera.fov = p.fov
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function angles() {
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ')
    yaw = e.y
    pitch = e.x
  }
  function turn() {
    camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'))
    camera.updateMatrixWorld()
  }
  function allowed(x: number, z: number) {
    return (
      areas.some(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1) &&
      (Math.abs(x - desk.x) >= halfWidth || Math.abs(z - desk.z) >= halfDepth)
    )
  }
  // Four desk corners plus the overlaps of the deck and paths are enough
  // for a small visibility graph. It is built only for a ground tap.
  function pathTo(goal: THREE.Vector3) {
    const candidates = [goal]
    const add = (x: number, z: number) => {
      if (allowed(x, z)) candidates.push(new THREE.Vector3(x, goal.y, z))
    }
    for (const x of [-1, 1])
      for (const z of [-1, 1]) add(desk.x + x * (halfWidth + 0.1), desk.z + z * (halfDepth + 0.1))
    for (const [i, a] of areas.entries())
      for (const b of areas.slice(0, i)) {
        const x0 = Math.max(a[0], b[0]),
          x1 = Math.min(a[1], b[1])
        const z0 = Math.max(a[2], b[2]),
          z1 = Math.min(a[3], b[3])
        if (x1 >= x0 && z1 >= z0) add((x0 + x1) / 2, (z0 + z1) / 2)
      }
    const clear = (from: THREE.Vector3, to: THREE.Vector3) => {
      const steps = Math.ceil(from.distanceTo(to) / 0.045)
      for (let i = 1; i < steps; i++) {
        const t = i / steps
        if (!allowed(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t)) return false
      }
      return true
    }
    const open = [{ point: camera.position, path: [] as THREE.Vector3[], cost: 0 }]
    const visited = new Set<THREE.Vector3>()
    while (open.length) {
      open.sort((a, b) => b.cost - a.cost)
      const { point, path, cost } = open.pop()!
      if (point === goal) return path
      if (visited.has(point)) continue
      visited.add(point)
      for (const next of candidates)
        if (!visited.has(next) && clear(point, next))
          open.push({ point: next, path: [...path, next], cost: cost + point.distanceTo(next) })
    }
    return []
  }
  function advance(dx: number, dz: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05))
    let changed = false
    for (let i = 0; i < n; i++) {
      const x = camera.position.x,
        z = camera.position.z,
        sx = dx / n,
        sz = dz / n
      if (allowed(x + sx, z + sz)) {
        camera.position.x += sx
        camera.position.z += sz
        changed = true
      } else if (Math.abs(sx) > 1e-7 && allowed(x + sx, z)) {
        camera.position.x += sx
        changed = true
      } else if (Math.abs(sz) > 1e-7 && allowed(x, z + sz)) {
        camera.position.z += sz
        changed = true
      } else break
    }
    return changed
  }
  function releaseInput() {
    route = []
    turning.set(0, 0)
    velocity.set(0, 0, 0)
    keys.clear()
    last = undefined
    blocked = false
  }
  function stop() {
    transition = undefined
    releaseInput()
  }
  function fieldOfView(value: NavigationMode) {
    const wide = value === 'bird'
    return Math.min(
      wide ? 96 : 92,
      Math.max(
        wide ? (config ? 53 : 61) : 58,
        THREE.MathUtils.radToDeg(2 * Math.atan((wide ? 0.7 : 0.65) / Math.max(0.3, camera.aspect))),
      ),
    )
  }
  function animate(to: Pose, duration: number) {
    const from = capture()
    if (reduced) {
      apply(to)
      transition = undefined
      angles()
    } else transition = { from, to, start: performance.now(), duration }
    request()
  }
  function setMode(next: NavigationMode) {
    if (next === mode) return
    stop()
    const from = capture()
    let to: Pose
    if (next === 'orbit') {
      orbitPose()
      to = capture()
      apply(from)
    } else if (next === 'bird') {
      const bird = config?.bird ?? {
        eye: [desk.x, 3.32, desk.z + 0.47],
        target: [desk.x, desk.top, desk.z],
      }
      camera.position.fromArray(bird.eye)
      camera.lookAt(new THREE.Vector3().fromArray(bird.target))
      camera.zoom = 1
      // Preserve a useful horizontal view on narrow screens.
      camera.fov = fieldOfView(next)
      to = capture()
      apply(from)
    } else {
      // Enter from the original desk-facing orbit pose, outside the table.
      orbitPose()
      const p = camera.position.clone()
      if (!allowed(p.x, p.z)) {
        const [x0, x1, z0, z1] = areas[0]
        p.set(
          THREE.MathUtils.clamp(desk.x + 0.46, x0, x1),
          1.6,
          THREE.MathUtils.clamp(desk.z + 2, z0, z1),
        )
      }
      p.y = 1.6
      camera.position.copy(p)
      camera.lookAt(desk.x, desk.top + 0.36, desk.z)
      camera.zoom = 1
      camera.fov = fieldOfView(next)
      to = capture()
      apply(from)
    }
    mode = next
    modeChanged(mode)
    animate(to, next === 'orbit' ? 900 : 800)
  }
  // Interrupt a flight only at a valid walking pose. Otherwise a mid-dive
  // key press could strand the walker hundreds of pixels above the deck.
  function takeControl() {
    if (transition && mode === 'walk') apply(transition.to)
    transition = undefined
    angles()
  }
  function editable(target: EventTarget | null) {
    return (
      (target instanceof Element &&
        !!target.closest(
          'input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [role="dialog"], dialog',
        )) ||
      !!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    )
  }
  const codes = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ])
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        mode !== 'walk' ||
        !codes.has(e.code) ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        editable(e.target)
      )
        return
      e.preventDefault()
      if (!keys.has(e.code)) {
        keys.add(e.code)
        route = []
        takeControl()
        blocked = false
        last = undefined
        request()
      }
    },
    { signal: controller.signal },
  )
  window.addEventListener(
    'keyup',
    (e) => {
      if (keys.delete(e.code)) {
        blocked = false
        request()
      }
    },
    { signal: controller.signal },
  )
  window.addEventListener(
    'focusin',
    (e) => {
      if (editable(e.target)) releaseInput()
    },
    { signal: controller.signal },
  )
  window.addEventListener('blur', releaseInput, { signal: controller.signal })
  const directional = () =>
    Number(keys.has('KeyW') || keys.has('ArrowUp')) !==
      Number(keys.has('KeyS') || keys.has('ArrowDown')) ||
    Number(keys.has('KeyD') || keys.has('ArrowRight')) !==
      Number(keys.has('KeyA') || keys.has('ArrowLeft'))
  function moving() {
    return (
      !!transition ||
      turning.lengthSq() > 0 ||
      (mode === 'walk' && (route.length > 0 || velocity.lengthSq() > 0 || (directional() && !blocked)))
    )
  }
  function step(now: number) {
    if (transition) {
      const t = Math.max(0, Math.min(1, (now - transition.start) / transition.duration)),
        s = t * t * (3 - 2 * t)
      camera.position.lerpVectors(transition.from.position, transition.to.position, s)
      camera.quaternion.slerpQuaternions(transition.from.quaternion, transition.to.quaternion, s)
      camera.zoom = THREE.MathUtils.lerp(transition.from.zoom, transition.to.zoom, s)
      camera.fov = THREE.MathUtils.lerp(transition.from.fov, transition.to.fov, s)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      if (t === 1) {
        apply(transition.to)
        transition = undefined
        angles()
        last = undefined
      }
      return
    }
    const dt = last === undefined ? 1 / 60 : Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    if (turning.lengthSq()) {
      const blend = reduced || turning.lengthSq() < 1e-7 ? 1 : 1 - Math.exp(-dt * 27)
      yaw += turning.x * blend
      pitch = THREE.MathUtils.clamp(pitch + turning.y * blend, -1.45, 1.45)
      turning.multiplyScalar(1 - blend)
      turn()
      blocked = false
    }
    if (mode !== 'walk') return
    const destination = route[0]
    const forward =
      Number(keys.has('KeyW') || keys.has('ArrowUp')) -
      Number(keys.has('KeyS') || keys.has('ArrowDown'))
    const side =
      Number(keys.has('KeyD') || keys.has('ArrowRight')) -
      Number(keys.has('KeyA') || keys.has('ArrowLeft'))
    const desired = new THREE.Vector3()
    if (forward || side) {
      desired
        .set(side, 0, -forward)
        .normalize()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        .multiplyScalar(2.1)
    } else if (destination) {
      desired.subVectors(destination, camera.position).setY(0)
      if (desired.length() < 0.035) {
        route.shift()
        velocity.set(0, 0, 0)
      } else
        desired.normalize().multiplyScalar(Math.min(2.1, camera.position.distanceTo(destination) * 3))
    }
    const response = reduced ? 1 : 1 - Math.exp(-dt * 9)
    velocity.lerp(desired, response)
    if (velocity.lengthSq() < 0.0001 && !desired.lengthSq()) velocity.set(0, 0, 0)
    if (velocity.lengthSq()) {
      const changed = advance(velocity.x * dt, velocity.z * dt)
      if (!changed) {
        velocity.set(0, 0, 0)
        route = []
        blocked = true
      }
      camera.updateMatrixWorld()
    }
    if (!moving()) last = undefined
  }
  function ground(ray: THREE.Ray) {
    const point = ray.intersectPlane(
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      new THREE.Vector3(),
    )
    if (!point) return false
    if (mode === 'bird') {
      const [x0, x1, z0, z1] = areas[0]
      if (point.x >= x0 && point.x <= x1 && point.z >= z0 && point.z <= z1) {
        setMode('orbit')
        return true
      }
      return false
    }
    if (mode !== 'walk' || transition || !allowed(point.x, point.z)) return false
    keys.clear()
    velocity.set(0, 0, 0)
    point.y = camera.position.y
    route = pathTo(point)
    if (!route.length) return false
    blocked = false
    last = undefined
    request()
    return true
  }
  return {
    configure(value: WorldNavigation | undefined) {
      stop()
      config = value
      areas = value ? [value.bounds, ...(value.paths ?? [])] : [floor]
      if (mode !== 'orbit') {
        mode = 'orbit'
        modeChanged(mode)
      }
    },
    setMode,
    mode: () => mode,
    step,
    moving,
    orbit(dx: number, dy: number) {
      if (mode === 'orbit') return
      takeControl()
      route = []
      turning.x -= dx * 0.005
      turning.y -= dy * 0.004
      request()
    },
    zoom(f: number) {
      if (mode === 'orbit' || !Number.isFinite(f) || f <= 0) return
      takeControl()
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * f, 0.65, 3)
      camera.updateProjectionMatrix()
      request()
    },
    ground,
    resize() {
      if (mode !== 'orbit') {
        camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
        camera.fov = fieldOfView(mode)
        if (transition) transition.to.fov = camera.fov
        camera.updateProjectionMatrix()
        request()
      }
    },
    reset() {
      stop()
      if (mode !== 'orbit') {
        mode = 'orbit'
        modeChanged(mode)
      }
    },
    dispose() {
      stop()
      controller.abort()
    },
  }
}
