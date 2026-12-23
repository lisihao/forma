import type { Camera, XY } from './interior'
import type { PortraitMesh } from './portrait-types'

/** Independent one-ray reference for testing a composed frame, using triangle
 * intersections instead of either the software or GPU rasterizer's depth. */
export function meshDepth(mesh: PortraitMesh, c: Camera, p: XY): number | null {
  if (
    c.mode === 'plan' ||
    ![p.x, p.y].every(Number.isFinite) ||
    p.x < 0 ||
    p.y < 0 ||
    p.x >= 1 ||
    p.y >= 1
  )
    return null
  const x = (p.x - c.u) / c.f,
    y = (c.v - p.y) / (c.f * c.aspect)
  const s = Math.sin(c.yaw ?? 0),
    cs = Math.cos(c.yaw ?? 0)
  const t = Math.sin(c.tilt),
    ct = Math.cos(c.tilt),
    along = ct + y * t
  const dx = x * cs - along * s,
    dy = y * ct - t,
    dz = x * s + along * cs
  let nearest = Infinity
  const v = mesh.positions,
    f = mesh.indices
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i] * 3,
      b = f[i + 1] * 3,
      d = f[i + 2] * 3
    const ax = v[a],
      ay = v[a + 1],
      az = v[a + 2]
    const ex = v[b] - ax,
      ey = v[b + 1] - ay,
      ez = v[b + 2] - az
    const fx = v[d] - ax,
      fy = v[d + 1] - ay,
      fz = v[d + 2] - az
    const px = dy * fz - dz * fy,
      py = dz * fx - dx * fz,
      pz = dx * fy - dy * fx
    const det = px * ex + py * ey + pz * ez
    if (Math.abs(det) < 1e-13) continue
    const tx = c.x - ax,
      ty = c.y - ay,
      tz = c.z - az
    const u = (px * tx + py * ty + pz * tz) / det
    if (u < 0 || u > 1) continue
    const qx = ty * ez - tz * ey,
      qy = tz * ex - tx * ez,
      qz = tx * ey - ty * ex
    const bary = (qx * dx + qy * dy + qz * dz) / det
    if (bary < 0 || bary + u > 1) continue
    const z = (qx * fx + qy * fy + qz * fz) / det
    if (z > 0.026 && z < nearest) nearest = z
  }
  return Number.isFinite(nearest) ? nearest : null
}
