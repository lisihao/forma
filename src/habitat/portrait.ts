import * as THREE from 'three'
import type { HabitatView } from '../composer/habitat'

export type Framing = 'face' | 'half' | 'full'

/** A neutral fitting room. Reuse the mounted actor, WebGL context and demand
 * clock. No clone of the rig, second canvas, screenshot texture or polling. */
export function portraitCamera(camera: THREE.PerspectiveCamera) {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xdce9ec)
  const key = new THREE.DirectionalLight(0xfff4e2, 2.18)
  key.position.set(-2, 4, 4)
  scene.add(key, new THREE.HemisphereLight(0xfafaff, 0xf8dbd2, 1.94))
  let framing: Framing | undefined
  let angle = 0,
    pitch = 0,
    zoom = 1
  function place(view: HabitatView) {
    if (!framing) return
    const { x, z, yaw } = view.guide.pose
    const face = framing === 'face',
      full = framing === 'full'
    const stylized = view.spec.character.actor === 'anime-code'
    const high = view.spec.character.actor === 'vrm'
    const center = new THREE.Vector3(
      x,
      face ? (stylized ? 1.55 : high ? 1.607 : 1.574) : full ? 0.875 : 1.334,
      z,
    )
    const theta = Math.PI - yaw + angle
    const distance = face ? (stylized ? 0.89 : 1.01) : full ? 5.165 : 2.32
    camera.fov = 21
    camera.zoom = zoom * Math.min(1, camera.aspect / (full ? 0.42 : 0.92))
    camera.position
      .set(Math.sin(theta) * Math.cos(pitch), Math.sin(pitch), Math.cos(theta) * Math.cos(pitch))
      .multiplyScalar(distance)
      .add(center)
    camera.lookAt(center)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  return {
    scene,
    place,
    active: () => !!framing,
    frame(next?: Framing, azimuth = angle) {
      framing = next
      angle = azimuth
      pitch = next === 'full' ? 0.032 : 0
      zoom = 1
    },
    orbit(dx: number, dy: number) {
      angle -= dx * 0.009
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, -0.27, 0.37)
    },
    magnify(factor: number) {
      zoom = THREE.MathUtils.clamp(zoom * factor, 0.68, 1.58)
    },
  }
}
