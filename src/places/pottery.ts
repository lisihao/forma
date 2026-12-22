import type { Solid } from './solid'

/** Metres. base, belly and lip are outer radii; waistHeight is the location
 * of the maximum radius as a fraction of height. wall is radial thickness,
 * so normal thickness is smaller on sloped sides. Maximum material and cavity
 * dimensions are nominal: this does not model shrinkage, glaze or kiln limits. */
export type Vessel = {
  height: number
  base: number
  belly: number
  lip: number
  waistHeight: number
  wall: number
}
function validate(v: Vessel): void {
  if (
    !v ||
    ![v.height, v.base, v.belly, v.lip, v.waistHeight, v.wall].every(Number.isFinite) ||
    v.height < 0.07 ||
    v.height > 0.5 ||
    v.belly < 0.03 ||
    v.belly > 0.18 ||
    v.wall < 0.002 ||
    v.wall > 0.01 ||
    v.base < 0.013 ||
    v.lip < 0.013 ||
    v.base > v.belly ||
    v.lip > v.belly ||
    v.waistHeight < 0.2 ||
    v.waistHeight > 0.8
  )
    throw new Error('陶器参数超出支持范围')
}
function radius(v: Vessel, t: number): number {
  t = Math.max(0, Math.min(1, t))
  const a = t <= v.waistHeight ? v.base : v.belly,
    b = t <= v.waistHeight ? v.belly : v.lip
  const x = t <= v.waistHeight ? t / v.waistHeight : (t - v.waistHeight) / (1 - v.waistHeight)
  return a + (b - a) * x * x * (3 - 2 * x)
}
/** Outer wall radius before the rounded lip, evaluated at normalized height t.
 * t is clamped to [0,1]; the actual radius in the top half-wall is rounded inward. */
export function radiusAt(v: Vessel, t: number): number {
  validate(v)
  if (!Number.isFinite(t)) throw new Error('高度必须是有限数值')
  return radius(v, t)
}
export function vesselSolid(v: Vessel, color: number): Solid {
  validate(v)
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff) throw new Error('颜色必须是 RGB 整数')
  return {
    shape: 'vessel',
    at: [0, v.height / 2, 0],
    size: [v.belly * 2, v.height, v.belly * 2],
    color,
    material: 'clay',
    profile: [v.base, v.belly, v.lip, v.waistHeight, v.wall],
  }
}
function integrate(f: (x: number) => number, a: number, b: number, n = 256): number {
  const step = (b - a) / n
  let sum = f(a) + f(b)
  for (let i = 1; i < n; i++) sum += f(a + step * i) * (i % 2 ? 4 : 2)
  return (sum * step) / 3
}
/** Cavity and clay volume of the mathematical profile, ml and cm³ respectively. */
export function vesselStats(v: Vessel): { capacityMl: number; clayCm3: number } {
  validate(v)
  const seam = v.height - v.wall / 2,
    rad = v.wall / 2
  const area = (y: number) => {
    const r = radius(v, y / v.height)
    return Math.PI * r * r
  }
  const inside = (y: number) => {
    const r = radius(v, y / v.height) - v.wall
    return Math.PI * r * r
  }
  const rim = (y: number) => {
    const center = radius(v, y / v.height) - rad,
      d = Math.sqrt(Math.max(0, rad * rad - (y - seam) * (y - seam)))
    return { outer: Math.PI * (center + d) ** 2, inner: Math.PI * (center - d) ** 2 }
  }
  const outsideVolume = integrate(area, 0, seam) + integrate((y) => rim(y).outer, seam, v.height)
  const insideVolume = integrate(inside, v.wall, seam) + integrate((y) => rim(y).inner, seam, v.height)
  return { capacityMl: insideVolume * 1e6, clayCm3: (outsideVolume - insideVolume) * 1e6 }
}
/** Watertight, consistently oriented binary STL, coordinates millimetres, Z up. */
export function vesselSTL(v: Vessel): Uint8Array {
  validate(v)
  const around = 96,
    vertical = 80,
    rimSteps = 20,
    seam = v.height - v.wall / 2,
    wallR = v.wall / 2
  type P = [number, number, number]
  const rings: P[][] = []
  const ring = (r: number, z: number): P[] =>
    Array.from({ length: around }, (_, i) => {
      const a = (2 * Math.PI * i) / around
      return [1000 * r * Math.cos(a), 1000 * r * Math.sin(a), 1000 * z]
    })
  for (let i = 0; i <= vertical; i++) {
    const y = (seam * i) / vertical
    rings.push(ring(radius(v, y / v.height), y))
  }
  for (let i = 1; i <= rimSteps; i++) {
    const theta = (Math.PI * i) / rimSteps,
      y = seam + wallR * Math.sin(theta)
    rings.push(ring(radius(v, y / v.height) - wallR + wallR * Math.cos(theta), y))
  }
  for (let i = 1; i <= vertical; i++) {
    const y = seam + ((v.wall - seam) * i) / vertical
    rings.push(ring(radius(v, y / v.height) - v.wall, y))
  }
  const count = around * 2 * (rings.length - 1) + around * 2
  const out = new Uint8Array(84 + count * 50),
    view = new DataView(out.buffer)
  new TextEncoder().encodeInto('Forma vessel | mm | Z up', out.subarray(0, 80))
  view.setUint32(80, count, true)
  let offset = 84
  const tri = (a: P, b: P, c: P) => {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx,
      len = Math.hypot(nx, ny, nz)
    for (const n of [nx / len, ny / len, nz / len, ...a, ...b, ...c]) {
      view.setFloat32(offset, n, true)
      offset += 4
    }
    view.setUint16(offset, 0, true)
    offset += 2
  }
  for (let j = 0; j < rings.length - 1; j++)
    for (let i = 0; i < around; i++) {
      const n = (i + 1) % around,
        a = rings[j][i],
        b = rings[j][n],
        c = rings[j + 1][i],
        d = rings[j + 1][n]
      tri(a, b, d)
      tri(a, d, c)
    }
  const bottom: P = [0, 0, 0],
    floor: P = [0, 0, v.wall * 1000]
  for (let i = 0; i < around; i++) {
    const n = (i + 1) % around
    tri(bottom, rings[0][n], rings[0][i])
    tri(rings.at(-1)![i], rings.at(-1)![n], floor)
  }
  return out
}
