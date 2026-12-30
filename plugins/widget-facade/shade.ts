import * as THREE from 'three'
import { openingDistance } from '../../src/spatial/sdf-opening'
import { validatePoint } from '../../src/world-spatial/geometry'
import { visibleSamples } from '../../src/world-spatial/visibility'
import type { Obstacle, Point, Ray } from '../../src/world-spatial/schema'
import { solarTime } from '../world-coastal-valley/sky'
import { facadeSchema, slatCount, wallSpec, type FacadeConfig } from './model'

export type Blade = { x: number; y: number; z: number; width: number; height: number; depth: number }

/** Same centres and dimensions used by the facade renderer, in model metres. */
export function bladeLayout(input: FacadeConfig): Blade[] {
  const c = facadeSchema.parse(input)
  const s = wallSpec(c)
  const count = slatCount(c)
  const screenWidth = s.openingWidth * 0.36
  const screenCenter = s.openingWidth / 2 - screenWidth / 2 - 0.045
  const spacing = screenWidth / count
  return Array.from({ length: count }, (_, i) => ({
    x: screenCenter - screenWidth / 2 + (i + 0.5) * spacing,
    y: s.sill + 0.18 + s.openingHeight / 2,
    z: s.depth / 2 + 0.11,
    width: Math.min(0.052, spacing * 0.32),
    height: s.openingHeight - 0.12,
    depth: Math.min(0.12, spacing * 0.9),
  }))
}

const Y = new THREE.Vector3(0, 1, 0)
const EPSILON = 1e-7

function atZ(origin: THREE.Vector3, direction: THREE.Vector3, z: number) {
  const t = (z - origin.z) / direction.z
  return t >= 0 ? origin.clone().addScaledVector(direction, t) : undefined
}

/** Check the ray's crossing of both faces and centre of the actual rounded aperture.
 * Slightly inset the wall faces because the CSG field is zero on a solid outer face.
 */
function throughOpening(c: FacadeConfig, origin: THREE.Vector3, direction: THREE.Vector3) {
  const s = wallSpec(c)
  for (const z of [s.depth / 2 - 1e-5, 0, -s.depth / 2 + 1e-5]) {
    const p = atZ(origin, direction, z)
    if (
      !p ||
      Math.abs(p.x) >= s.width / 2 ||
      p.y <= 0.18 ||
      p.y >= s.height + 0.18 ||
      openingDistance(s, p.x, p.y - 0.18, z) <= EPSILON
    )
      return false
  }
  return true
}

/** Estimate direct sun occluded on the louver strip and the seated whole-window view.
 * Values are sample percentages, not irradiance, diffuse light, reflections, the
 * glass/frame transmission or a site-specific sun/sea survey. The view denominator
 * is the set of uniformly sampled window-plane rays that pass the aperture with
 * no blades installed, including the unobstructed part outside the louver strip.
 * These are equal-weight plane samples, not a pixel-weighted rendered image. View rays are
 * limited to ±70° horizontally and ±35° vertically from the bench facing -Z.
 * The facade yaw is applied to the world solar vector; shade is active only in
 * the afternoon, above the horizon, with sun behind the facade.
 */
export function shadeSamples(
  input: FacadeConfig,
  minutes: number,
  eye: Point,
): {
  active: boolean
  altitudeDeg: number
  samples: { angle: number; shade: number; view: number }[]
} {
  const c = facadeSchema.parse(input)
  if (!Number.isFinite(minutes)) throw new RangeError('Solar time must be finite')
  validatePoint(eye)
  const sightEye = new THREE.Vector3(...eye)
  const clock = ((minutes % 1440) + 1440) % 1440
  const solar = solarTime(minutes)
  const sun = solar.direction.clone().applyAxisAngle(Y, -THREE.MathUtils.degToRad(c.angle)).normalize()
  const active =
    clock >= 720 && solar.elevation > 0 && sun.z < -EPSILON && Math.abs(solar.direction.x) > EPSILON
  const blades = bladeLayout(c)
  const s = wallSpec(c),
    screenWidth = s.openingWidth * 0.36
  const screenCenter = s.openingWidth / 2 - screenWidth / 2 - 0.045
  const yCenter = s.sill + 0.18 + s.openingHeight / 2
  const height = s.openingHeight - 0.12
  // Fixed samples make the result deterministic and independent of rendering/LOD.
  const sunRays: Ray[] = []
  const viewRays: Ray[] = []
  const sunZ = s.depth / 2 + 0.11 + 0.09
  const viewZ = s.depth / 2 + 0.11
  for (let row = 0; row < 36; row++)
    for (let col = 0; col < 120; col++) {
      const x = screenCenter - screenWidth / 2 + ((col + 0.5) * screenWidth) / 120
      const y = yCenter - height / 2 + ((row + 0.5) * height) / 36
      if (active) {
        const origin = new THREE.Vector3(x, y, sunZ)
        if (throughOpening(c, origin, sun)) {
          const end = origin.clone().addScaledVector(sun, (origin.z + s.depth / 2) / -sun.z)
          sunRays.push({ from: origin.toArray(), to: end.toArray() })
        }
      }
    }
  // The sight fan samples the entire window, not just the louver strip. Keep
  // only rays that would pass through the unoccluded aperture from this eye.
  for (let row = 0; row < 36; row++)
    for (let col = 0; col < 120; col++) {
      const x = -s.openingWidth / 2 + ((col + 0.5) * s.openingWidth) / 120
      const y = yCenter - s.openingHeight / 2 + ((row + 0.5) * s.openingHeight) / 36
      const target = new THREE.Vector3(x, y, viewZ)
      const direction = target.sub(sightEye).normalize()
      const yaw = Math.atan2(direction.x, -direction.z)
      const elevation = Math.atan2(direction.y, Math.hypot(direction.x, direction.z))
      if (
        Math.abs(yaw) > THREE.MathUtils.degToRad(70) ||
        Math.abs(elevation) > THREE.MathUtils.degToRad(35)
      )
        continue
      if (!throughOpening(c, sightEye, direction)) continue
      const end = sightEye.clone().addScaledVector(direction, (sightEye.z + s.depth / 2) / -direction.z)
      viewRays.push({ from: eye, to: end.toArray() })
    }
  const samples = []
  for (let angle = -70; angle <= 70; angle += 5) {
    const tilt = THREE.MathUtils.degToRad(angle)
    const obstacles: Obstacle[] = blades.map((b, i) => ({
      id: `blade-${i}`,
      kind: 'shade-blade',
      center: [b.x, b.y, b.z],
      bounds: [b.width, b.height, b.depth],
      yaw: tilt,
    }))
    const shaded = sunRays.length - visibleSamples(obstacles, sunRays)
    const visible = visibleSamples(obstacles, viewRays)
    samples.push({
      angle,
      shade: sunRays.length ? Math.round((100 * shaded) / sunRays.length) : 0,
      view: viewRays.length ? Math.round((100 * visible) / viewRays.length) : 0,
    })
  }
  return { active: active && sunRays.length > 0, altitudeDeg: solar.elevation, samples }
}
