import type { Vec, Palette } from './solid'
export type Spot = { at: Vec; aim: Vec; lux: number; angle: number }
export type Eye = { at: Vec; yaw: number; pitch: number; fov: number }
export type Lens = Eye & {
  sky: Palette
  spin?: number
  debug?: boolean
  studio?: boolean
  exposure?: number
  /** Virtual illuminance at each spot’s aim point; angle is the cone half-angle in degrees. */
  lights?: { ambient: number; spots: Spot[] }
}
export type Screen = { x: number; y: number }
export function lookAt(at: Vec, look: Vec, fov = 42): Eye {
  const dx = look[0] - at[0],
    dy = look[1] - at[1],
    dz = look[2] - at[2]
  return { at: [...at], yaw: Math.atan2(dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), fov }
}
export const plus = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export function basis(c: Eye) {
  const cy = Math.cos(c.yaw),
    sy = Math.sin(c.yaw),
    cp = Math.cos(c.pitch),
    sp = Math.sin(c.pitch)
  const forward: Vec = [sy * cp, sp, -cy * cp],
    right: Vec = [cy, 0, sy],
    up: Vec = [-sy * sp, cp, cy * sp]
  return { forward, right, up, tan: Math.tan((c.fov * Math.PI) / 360) }
}
export function project(c: Eye, q: Vec, aspect: number) {
  const { forward, right, up, tan } = basis(c),
    d = plus(q, c.at, -1),
    z = dot(forward, d)
  return { x: 0.5 + dot(d, right) / (2 * tan * aspect * z), y: 0.5 - dot(d, up) / (2 * tan * z), z }
}
export function unproject(c: Eye, p: Screen, aspect: number, depth: number): Vec {
  const { forward, right, up, tan } = basis(c)
  return plus(
    c.at,
    plus(plus(forward, right, (p.x - 0.5) * 2 * tan * aspect), up, (0.5 - p.y) * 2 * tan),
    depth,
  )
}
export function onPlane(c: Eye, p: Screen, aspect: number, y: number): Vec | undefined {
  const end = unproject(c, p, aspect, 1)
  const depth = (y - c.at[1]) / (end[1] - c.at[1])
  if (depth <= 0.02 || depth > 48 || !Number.isFinite(depth)) return
  return unproject(c, p, aspect, depth)
}
export function lerpCamera(a: Eye, b: Eye, k: number): Eye {
  const delta = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))
  return {
    at: plus(a.at, plus(b.at, a.at, -1), k),
    yaw: a.yaw + k * delta,
    pitch: a.pitch + (b.pitch - a.pitch) * k,
    fov: a.fov + (b.fov - a.fov) * k,
  }
}
export function config(lens: Lens, w: number, h: number, fast: boolean, meshShadows = false) {
  const u = { coast: 0.554, grove: 0.7, dusk: 0.62 }[lens.sky]
  if (
    !lens.at.every(Number.isFinite) ||
    ![lens.fov, lens.yaw, lens.pitch].every(Number.isFinite) ||
    lens.fov < 6 ||
    lens.fov > 110
  )
    throw Error('相机参数无效')
  const lights = lens.lights
  if (lights) {
    if (
      !Number.isFinite(lights.ambient) ||
      lights.ambient < 0 ||
      lights.ambient > 10000 ||
      !Array.isArray(lights.spots) ||
      lights.spots.length > 4
    )
      throw Error('灯光参数无效')
    for (const spot of lights.spots) {
      if (
        !spot.at ||
        !spot.aim ||
        spot.at.length !== 3 ||
        spot.aim.length !== 3 ||
        ![...spot.at, ...spot.aim, spot.lux, spot.angle].every(Number.isFinite) ||
        [...spot.at, ...spot.aim].some((n) => Math.abs(n) > 128) ||
        spot.lux < 0 ||
        spot.lux > 10000 ||
        spot.angle < 1 ||
        spot.angle > 89 ||
        Math.hypot(...spot.at.map((n, i) => n - spot.aim[i])) < 0.01
      )
        throw Error('灯光参数无效')
    }
  }
  return Float32Array.from([
    w,
    h,
    ...lens.at,
    lens.yaw,
    lens.pitch,
    lens.fov,
    +fast,
    u + (lens.spin ?? 0),
    ['coast', 'grove', 'dusk'].indexOf(lens.sky),
    lens.exposure ?? 1,
    Number(!!lens.debug),
    // Bit 0 selects the studio. Bit 1 asks the analytic pass to preserve
    // direct illumination in alpha until mesh shadows are composited.
    Number(!!lens.studio) | (meshShadows ? 2 : 0),
    ...(lights
      ? [
          lights.ambient,
          lights.spots.length,
          ...lights.spots.flatMap((s) => [...s.at, ...s.aim, s.lux, s.angle]),
        ]
      : []),
  ])
}
