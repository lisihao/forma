import * as THREE from 'three'

export type Framing = 'face' | 'half' | 'full'

/** World-space reference supplied by the mounted actor's host. */
export type PortraitReference = {
  origin: THREE.Vector3
  yaw: number
  head?: THREE.Vector3
  bounds?: THREE.Box3
  /** Include the supporting floor in a full portrait, without moving face framing. */
  pedestal?: boolean
  style?: 'stylized' | 'vrm'
  studio?: { background: THREE.Texture; lights: THREE.Group }
}
type Shot = {
  center: THREE.Vector3
  theta: number
  pitch: number
  distance: number
  zoom: number
  full: number
}
type Motion = { from: Shot; start: number }
const duration = 420
const copy = (s: Shot): Shot => ({ ...s, center: s.center.clone() })
const shortest = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))

/** A neutral fitting room sharing the mounted actor and the demand clock. */
export function portraitCamera(camera: THREE.PerspectiveCamera) {
  const scene = new THREE.Scene()
  const neutral = new THREE.Color(0xdce9ec)
  scene.background = neutral
  const key = new THREE.DirectionalLight(0xfff4e2, 2.18)
  key.position.set(-2, 4, 4)
  const fill = new THREE.HemisphereLight(0xfafaff, 0xf8dbd2, 1.94)
  scene.add(key, fill)
  let lighting: THREE.Group | undefined
  function setup(studio?: PortraitReference['studio']) {
    if (lighting === studio?.lights) return
    lighting?.removeFromParent()
    lighting = studio?.lights
    key.visible = fill.visible = !lighting
    scene.background = studio?.background ?? neutral
    if (lighting) scene.add(lighting)
  }
  let framing: Framing | undefined
  let angle = 0,
    pitch = 0,
    zoom = 1
  let current: Shot | undefined,
    motion: Motion | undefined,
    manual = false
  let referenceYaw = 0
  let hadBounds = false
  let lastAspect = camera.aspect
  let clip: { near: number; far: number } | undefined

  function validBounds(bounds?: THREE.Box3): bounds is THREE.Box3 {
    return (
      !!bounds &&
      !bounds.isEmpty() &&
      [...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite) &&
      bounds.getSize(new THREE.Vector3()).lengthSq() > 0
    )
  }

  function target(ref: PortraitReference): Shot {
    referenceYaw = ref.yaw
    const face = framing === 'face',
      full = framing === 'full'
    const head = ref.head
    const theta = ref.yaw + angle
    if (validBounds(ref.bounds)) {
      const size = ref.bounds.getSize(new THREE.Vector3())
      const center = ref.bounds.getCenter(new THREE.Vector3())
      if (full && ref.pedestal && ref.origin.y < ref.bounds.min.y) {
        size.y = ref.bounds.max.y - ref.origin.y
        center.y = ref.origin.y + size.y / 2
      }
      const hasHead = head && [head.x, head.y, head.z].every(Number.isFinite)
      if (face) {
        if (hasHead) center.copy(head)
        else center.y = ref.bounds.min.y + size.y * 0.82
      } else if (!full) center.y = ref.bounds.min.y + size.y * 0.7
      const horizontal = Math.abs(Math.cos(theta)) * size.x + Math.abs(Math.sin(theta)) * size.z
      const depth = Math.abs(Math.sin(theta)) * size.x + Math.abs(Math.cos(theta)) * size.z
      const aspect = Math.max(camera.aspect, 0.001)
      const opticalZoom = zoom * Math.min(1, aspect / (full ? 0.42 : 0.92))
      const tangent = Math.tan(THREE.MathUtils.degToRad(21 / 2))
      // Fit every corner of the world-space box, including depth and pitch.
      const vertical = size.y * Math.cos(pitch) + depth * Math.abs(Math.sin(pitch))
      const toward = depth * Math.cos(pitch) + size.y * Math.abs(Math.sin(pitch))
      const fit =
        toward / 2 + (Math.max(vertical, horizontal / aspect) * opticalZoom * 1.12) / (2 * tangent)
      return {
        center,
        theta,
        pitch,
        distance: full ? fit : fit * (face ? 0.28 : 0.55),
        zoom,
        full: full ? 1 : 0,
      }
    }
    // Some actors expose an approximate anchor while their rig is loading.
    const validHead =
      head &&
      [head.x, head.y, head.z].every(Number.isFinite) &&
      head.y - ref.origin.y > 1.2 &&
      head.y - ref.origin.y < 3
    const nominal = ref.style === 'stylized' ? 1.55 : ref.style === 'vrm' ? 1.607 : 1.574
    const height = validHead ? head.y - ref.origin.y : nominal
    const scale = height / nominal
    const center = new THREE.Vector3(
      ref.origin.x,
      ref.origin.y + (face ? height : (full ? 0.875 : 1.334) * scale),
      ref.origin.z,
    )
    if (face && validHead) {
      center.x = head.x
      center.z = head.z
    }
    return {
      center,
      theta,
      pitch,
      distance: (face ? (ref.style === 'stylized' ? 1.1 : 1.01) : full ? 5.165 : 2.32) * scale,
      zoom,
      full: full ? 1 : 0,
    }
  }
  function place(ref: PortraitReference) {
    if (!framing) return
    const s = current ?? target(ref)
    camera.fov = 21
    if (clip) {
      const size = validBounds(ref.bounds) ? ref.bounds.getSize(new THREE.Vector3()).length() : 0
      camera.near = size ? Math.min(clip.near, Math.max(1e-8, s.distance / 1000)) : clip.near
      camera.far = Math.max(clip.far, s.distance + size * 4)
    }
    camera.zoom = s.zoom * Math.min(1, camera.aspect / THREE.MathUtils.lerp(0.92, 0.42, s.full))
    camera.position
      .set(
        Math.sin(s.theta) * Math.cos(s.pitch),
        Math.sin(s.pitch),
        Math.cos(s.theta) * Math.cos(s.pitch),
      )
      .multiplyScalar(s.distance)
      .add(s.center)
    camera.lookAt(s.center)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    setup(ref.studio)
    if (lighting) {
      lighting.quaternion.copy(camera.quaternion)
      lighting.position.copy(s.center)
    }
  }
  function step(now: number, ref: PortraitReference) {
    if (!framing) return false
    const hasBounds = validBounds(ref.bounds)
    if (hasBounds && !hadBounds) manual = false
    hadBounds = hasBounds
    const to = target(ref)
    if (manual && hasBounds && current?.full === 1 && camera.aspect !== lastAspect)
      current.distance = Math.max(current.distance, to.distance)
    lastAspect = camera.aspect
    if (motion) {
      const t = THREE.MathUtils.clamp((now - motion.start) / duration, 0, 1)
      const k = t * t * (3 - 2 * t),
        from = motion.from
      current = {
        center: from.center.clone().lerp(to.center, k),
        theta: from.theta + shortest(from.theta, to.theta) * k,
        pitch: THREE.MathUtils.lerp(from.pitch, to.pitch, k),
        distance: THREE.MathUtils.lerp(from.distance, to.distance, k),
        zoom: THREE.MathUtils.lerp(from.zoom, to.zoom, k),
        full: THREE.MathUtils.lerp(from.full, to.full, k),
      }
      if (t === 1) {
        current = to
        motion = undefined
      }
    } else if (!manual) current = to
    place(ref)
    return !!motion
  }
  return {
    scene,
    place,
    step,
    active: () => !!framing,
    moving: () => !!motion,
    refresh(ref: PortraitReference) {
      if (!framing) return
      motion = undefined
      manual = false
      hadBounds = validBounds(ref.bounds)
      current = target(ref)
    },
    frame(
      next: Framing | undefined,
      azimuth: number | undefined,
      now: number,
      ref: PortraitReference,
      reduced = false,
    ) {
      // Snapshot the visible intermediate pose before replacing its destination.
      if (framing && motion) step(now, ref)
      const from = current && copy(current)
      framing = next
      manual = false
      if (!next) {
        setup()
        motion = undefined
        current = undefined
        hadBounds = false
        if (clip) {
          camera.near = clip.near
          camera.far = clip.far
          camera.updateProjectionMatrix()
        }
        clip = undefined
        return
      }
      clip ??= { near: camera.near, far: camera.far }
      hadBounds = validBounds(ref.bounds)
      angle = azimuth ?? angle
      pitch = next === 'full' ? 0.032 : 0
      zoom = 1
      const to = target(ref)
      current = from ?? to
      motion = from && !reduced ? { from, start: now } : undefined
      if (!motion) current = to
    },
    orbit(dx: number, dy: number) {
      motion = undefined
      // Continue from the visible shot, not the interrupted destination.
      if (current) {
        angle = current.theta - referenceYaw
        pitch = current.pitch
        zoom = current.zoom
      }
      angle -= dx * 0.009
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, -0.27, 0.37)
      if (current) {
        current.theta = referenceYaw + angle
        current.pitch = pitch
      }
      manual = true
    },
    magnify(factor: number) {
      motion = undefined
      if (current) {
        angle = current.theta - referenceYaw
        pitch = current.pitch
        zoom = current.zoom
      }
      zoom = THREE.MathUtils.clamp(zoom * factor, 0.68, 1.58)
      if (current) current.zoom = zoom
      manual = true
    },
  }
}
