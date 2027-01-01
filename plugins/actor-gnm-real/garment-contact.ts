import { MathUtils as M, Vector3 as V, type SkinnedMesh } from 'three'
import type { MotionFrame } from '../../src/motion/contracts'
import type { Sections } from './sections'
type Region = 'torso' | 'thigh' | 'calf' | 'seat'
export type Capsule = { region: Region; a: V; axis: V; inv: number; radius: number; slope: number }
const v = new V()
function capsule(region: Region, a: V, b: V, radius: number, end = radius): Capsule {
  const axis = b.clone().sub(a)
  return { region, a, axis, inv: 1 / Math.max(1e-10, axis.lengthSq()), radius, slope: end - radius }
}
/** In actor metres. Segment lengths are measured after IK, never from a
 * photographed pose. Taper the knee end so the fingers can touch a knee. */
export function colliders(mesh: SkinnedMesh, sections: Sections, frame: MotionFrame | null) {
  const point = (i: number) => mesh.worldToLocal(mesh.skeleton.bones[i].getWorldPosition(new V()))
  const hip = point(0),
    waist = point(2),
    chest = point(3)
  const legs = [56, 60].map((k) => [point(k), point(k + 1), point(k + 2)])
  const { height: h, waist: w } = sections
  const pelvis = sections.torsoAt(h),
    middle = sections.torsoAt(w)
  const bodies: Capsule[] = [
    capsule('torso', hip, waist, pelvis.rz * 0.62, middle.rz * 0.68),
    capsule('torso', waist, chest, middle.rz * 0.68, sections.torsoAt(w + 0.105).rz * 0.68),
  ]
  const thick = sections.legAt(h * 0.543),
    top = sections.legAt(h * 0.846),
    thin = sections.legAt(h * 0.383)
  const knee = M.clamp(thick.rx * 0.88, 0.052, 0.075)
  for (const [a, b, c] of legs) {
    const joint = a.clone().lerp(b, 0.47)
    bodies.push(
      capsule('thigh', a, joint, top.rx, top.rx * 0.98),
      capsule('thigh', joint, b, top.rx * 0.98, knee),
      capsule('calf', b, b.clone().lerp(c, 0.48), knee, Math.max(thin.rx, thin.rz) + 0.003),
      capsule('calf', b.clone().lerp(c, 0.48), c, Math.max(thin.rx, thin.rz) + 0.003, 0.039),
    )
  }
  const seat = frame?.seat
  let seatPoint: V | undefined, seatFront: V | undefined, seatRight: V | undefined
  if (seat) {
    seatPoint = mesh.worldToLocal(new V(...seat.originWorldM))
    seatFront = new V(...seat.front).transformDirection(mesh.matrixWorld.clone().invert())
    seatRight = new V(seatFront.z, 0, -seatFront.x)
    const r = 0.042,
      half = seat.sizeM[0] * 0.5 - r
    const edge = seatPoint.clone().addScaledVector(seatFront, seat.sizeM[1] * 0.5 - r)
    edge.y -= r
    bodies.push(
      capsule(
        'seat',
        edge.clone().addScaledVector(seatRight, -half),
        edge.clone().addScaledVector(seatRight, half),
        r,
      ),
    )
  }
  function cushion(p: V, move = false) {
    if (!seat || !seatPoint || !seatRight || !seatFront) return Infinity
    const d = v.subVectors(p, seatPoint)
    const across = Math.abs(d.dot(seatRight)) - seat.sizeM[0] * 0.5
    const along = d.dot(seatFront) - seat.sizeM[1] * 0.5
    const gap = Math.max(across, along, d.y)
    if (move && gap < 0.004) {
      if (along > d.y + 0.008) p.addScaledVector(seatFront, 0.004 - along)
      else p.y = seatPoint.y + 0.004
    }
    return gap
  }
  return {
    bodies,
    legs,
    hip,
    waist,
    cushion,
    lip: seat && seatPoint ? seatPoint.z + seat.sizeM[1] * 0.5 : 0,
  }
}
export function gap(p: V, c: Capsule) {
  const t = M.clamp(v.subVectors(p, c.a).dot(c.axis) * c.inv, 0, 1)
  return v.addScaledVector(c.axis, -t).length() - c.radius - c.slope * t
}
export type Obstacles = ReturnType<typeof colliders>
export function outside(p: V, set: Obstacles, margin = 0.003) {
  for (let j = 0; j < 6; j++) {
    let clear = true
    for (const c of set.bodies) {
      const sd = gap(p, c)
      if (sd >= margin) continue
      if (v.lengthSq() < 1e-12) v.set(0, 0, 1)
      p.addScaledVector(v.normalize(), margin + 0.001 - sd)
      clear = false
    }
    if (set.cushion(p, true) < 0.004) clear = false
    if (clear) return
  }
  // At a tight junction of two capsules, opposing normals may cancel.
  // Continue along an outward exit ray instead of changing either radius.
  const side = p.x < set.hip.x ? -1 : 1
  for (let i = 0; i < 16; i++) {
    let amount = 0.003 - set.cushion(p)
    for (const c of set.bodies) amount = Math.max(amount, margin - gap(p, c))
    if (amount <= 0.00001) return
    p.x += side * Math.max(0.004, amount)
  }
}
