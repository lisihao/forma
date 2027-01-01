import { z } from 'zod'

// Only the installed renderer interprets these finite, data-only controls.
const id = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
export const design = z.strictObject({
  palette: z.enum(['sunset', 'glacier', 'rose']),
  rays: z.number().int().min(5).max(16),
  twist: z.number().min(-2).max(2),
  seed: z.number().int().min(1).max(65535),
})
export const signature = design.extend({
  // Metres in the caster's horizontal space, independent of view or resolution.
  x: z.number().finite().min(-5).max(5),
  z: z.number().finite().min(-5).max(5),
  radius: z.number().min(0.16).max(1.32),
})
export type Circle = z.infer<typeof signature>
export const skillSchema = z.strictObject({
  format: z.literal('forma.showcase-skill/1'),
  id,
  title: z.string().trim().min(2).max(18),
  description: z.string().trim().min(2).max(110),
  author: z.string().trim().min(1).max(56),
  effect: design,
})
export type Skill = z.infer<typeof skillSchema>
export const furnishing = z.strictObject({
  id,
  center: z.tuple([
    z.number().min(-100).max(100),
    z.number().min(-10).max(10),
    z.number().min(-100).max(100),
  ]),
  size: z.tuple([z.number().min(0.1).max(30), z.number().min(0.1).max(2), z.number().min(0.1).max(30)]),
  yaw: z.number().min(-Math.PI).max(Math.PI),
})
export type Furnishing = z.infer<typeof furnishing>
export const showcaseSchema = z.strictObject({
  furnishings: z.array(furnishing).max(8).optional(),
  minutes: z.number().int().min(0).max(1439),
  greeting: id,
  recipe: id,
  learned: signature.optional(),
})
export const solar = design.parse({ palette: 'sunset', rays: 8, twist: 0.58, seed: 1701 })
export type Point = { x: number; z: number }
// Least-squares fit after centring the ground hits. An incomplete stroke or
// a straight drag must not turn into a large ring at the horizon.
export function fitCircle(path: readonly Point[]) {
  const n = path.length
  if (n < 10) return
  const center = path.reduce((p, q) => ({ x: p.x + q.x / n, z: p.z + q.z / n }), { x: 0, z: 0 })
  let xx = 0,
    xz = 0,
    zz = 0,
    bx = 0,
    bz = 0
  for (const p of path) {
    const x = p.x - center.x,
      z = p.z - center.z,
      r = (x * x + z * z) * 0.5
    xx += x * x
    xz += x * z
    zz += z * z
    bx += x * r
    bz += z * r
  }
  const det = xx * zz - xz * xz
  if (det < 1e-7) return
  const x = center.x + (bx * zz - bz * xz) / det,
    z = center.z + (bz * xx - bx * xz) / det
  const d = path.map((p) => Math.hypot(p.x - x, p.z - z))
  const radius = d.reduce((a, b) => a + b) / n
  if (radius < 0.11 || radius > 1.7 || Math.hypot(x, z) > 4.6) return
  const bins = new Set(
    path.map((p) => Math.floor(((Math.atan2(p.z - z, p.x - x) + Math.PI) * 6) / Math.PI)),
  )
  if (bins.size < 9 || d.some((r) => Math.abs(r - radius) > 0.62 * radius)) return
  return { x, z, radius: Math.min(1.32, Math.max(0.16, radius)) }
}
