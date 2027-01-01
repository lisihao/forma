import { MathUtils as M, Ray, Triangle, Vector3 as V } from 'three'
import type { Pack } from './pack'
import { type Identity, type Side } from './sections'

export const ribbonSteps = 52,
  ribbonWidth = 7
type Anchor = { ids: number[]; bary: V; normal: V }
type Patch = { ids: number[]; tri: Triangle }
// Index cloth by the *actual* projected shoulder triangles. A separate
// barycentric anchor for each column lets the strap follow the clavicle
// even when its skin weights differ from the centreline.
export function fitStrap(pack: Pack, model: Identity, side: Side, front: V, back: V) {
  const { rest, joints } = model
  const pivot = new V().fromArray(joints, 3 * (side === 1 ? 33 : 9))
  const shoulderHeight = pivot.y - 0.036
  const near: Patch[] = []
  const point = (i: number) => new V().fromArray(rest, 3 * i)
  for (const [key, start, n] of pack.h.ranges) {
    if (key !== 'shoulders' && key !== 'skin') continue
    for (let i = start; i < start + n; i += 3) {
      const a = pack.triangles[i],
        x = rest[3 * a] * side
      if (x < 0.035 || x > 0.17 || rest[3 * a + 1] < shoulderHeight - 0.072) continue
      const ids = [a, pack.triangles[i + 1], pack.triangles[i + 2]]
      near.push({ ids, tri: new Triangle(point(a), point(ids[1]), point(ids[2])) })
    }
  }
  const anchors: Anchor[] = []
  const dir = new V(),
    origin = new V(),
    ray = new Ray(origin, dir),
    hit = new V()
  for (let j = 0; j <= ribbonSteps; j++) {
    const t = j / ribbonSteps
    const angle = Math.PI * t
    for (let k = 0; k < ribbonWidth; k++) {
      const x =
        M.lerp(front.x, back.x, t) +
        side * 0.004 * Math.sin(angle) +
        0.014 * (k / (ribbonWidth - 1) - 0.5)
      origin.set(x, shoulderHeight, pivot.z + 0.007)
      dir.set(0, Math.sin(angle), Math.cos(angle))
      let best = 0,
        anchor: Anchor | undefined
      for (const { tri, ids } of near) {
        if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) continue
        const dist = hit.distanceTo(origin)
        if (dist <= best) continue
        const normal = tri.getNormal(new V())
        if (normal.dot(dir) < 0) normal.negate()
        const bary = tri.getBarycoord(hit, new V())
        if (!bary) continue
        best = dist
        anchor = { ids, bary, normal }
      }
      if (!anchor) throw Error('无法在当前肩面上定位肩带。')
      anchors.push(anchor)
    }
  }
  return anchors
}
