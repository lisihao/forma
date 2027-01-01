import { Vector3 as V } from 'three'
import { twoBonePoints } from '../../plugins/arm-ik'
import type { BodyPath } from './full-body'
import type { RigBinding } from './player'

const up = new V(0, 1, 0)
const wrap = (theta: number) => Math.atan2(Math.sin(theta), Math.cos(theta))

// The convex support function of the actual sole in its pitch plane. Yaw
// cannot change this height. Ankle-to-toe length varies by actor and shoe.
export function soleProfile(points: { k: number; y: number; z: number }[]) {
  const sides = [0, 1].map((k) => points.filter((p) => p.k === k))
  return (side: number, pitch: number) => {
    const c = Math.cos(pitch),
      s = Math.sin(pitch)
    let lift = 0
    for (const p of sides[side]) lift = Math.max(lift, s * p.z - c * p.y)
    return lift
  }
}

// Standing clips inherit the actor's actual two support points. Register the
// first/last foot plants to the idle pose, not to the source avatar's height.
export function groundClip(
  binding: RigBinding,
  sole: number[],
  path: BodyPath,
  time: number,
  weight: number,
) {
  const { r, legs, pelvis, shoe } = binding
  const idle = legs.map(([, , boot]) => {
    const flat = new V(0, 0, 1).applyQuaternion(r.poseQ(boot).multiply(r.rotation(boot).invert()))
    return { at: r.here(boot), yaw: Math.atan2(flat.x, flat.z) }
  })
  const base = r.here(pelvis)
  const root = path.drive(time)
  const hip = base.addScaledVector(path.hip(time), weight)
  const first = path.feet(0),
    last = path.feet(Infinity)
  const targets = path.feet(time).map((s, i) => {
    const start = idle[i],
      end = s.anchor > 0
    const rest = start.at.clone().applyAxisAngle(up, end ? path.endYaw : 0)
    if (end) rest.add(path.end)
    const ref = end ? last[i] : first[i],
      amount = Math.abs(s.anchor)
    const a = s.at
    const air = a.y * weight
    const correction = rest.sub(ref.at)
    a.addScaledVector(correction, amount)
    a.x -= root.x
    a.z -= root.z
    a.applyAxisAngle(up, -root.yaw)
    let yaw = s.heading + wrap(start.yaw + (end ? path.endYaw : 0) - ref.heading) * amount - root.yaw
    // The actor root already turns during the blend. In support, never
    // fade out the inverse yaw: it would swivel the planted heel in place.
    if (!s.locked) yaw = start.yaw + wrap(yaw - start.yaw) * weight
    const pitch = Math.max(-0.25, Math.min(0.48, s.pitch)) * weight
    // Use the fitted sole profile in the pitch plane. The shoe's rest
    // pitch is already included in its calibration; never double it.
    const lift = binding.soleLift?.(i, pitch) ?? sole[i]
    a.y = lift + air
    const [thigh, shin, boot] = legs[i]
    const l = r.rest(thigh).distanceTo(r.rest(shin)),
      m = r.rest(shin).distanceTo(r.rest(boot))
    return { a, yaw, pitch, air, locked: s.locked, l, m }
  })
  return () => {
    // Keep both two-link chains reachable. Move the common pelvis before
    // solving either side, preserving the horizontal contact constraints.
    r.move(pelvis, hip)
    let drop = 0
    targets.forEach(({ a, l, m }, i) => {
      const v = r.here(legs[i][0]).sub(a)
      const span = Math.sqrt(Math.max(0, (l + m - 0.0002) ** 2 - v.x * v.x - v.z * v.z))
      drop = Math.max(drop, v.y - span)
    })
    if (drop > 0) {
      hip.y -= drop
      r.move(pelvis, hip)
    }
    const supports = targets.map(({ a, yaw, pitch, l, m, locked }, i) => {
      const [thigh, shin, boot, toe] = legs[i]
      const hip = r.here(thigh)
      const pole = new V(i ? -0.035 : 0.035, 0, 1).applyAxisAngle(up, yaw)
      const sol = twoBonePoints(hip, a, pole, l, m)
      if (!sol) throw Error('无法定位全身动作的膝部')
      r.align(thigh, shin, sol.elbow)
      r.align(shin, boot, sol.wrist)
      r.axis(boot, (shoe?.pitch ?? 0) + pitch, yaw, 0)
      toe.quaternion.copy(shoe?.toe ?? r.rotation(boot).invert().multiply(r.rotation(toe)))
      return locked && sol.reachable
    })
    return { support: supports, soleHeights: targets.map((t) => t.a.y - t.air), yaw: root.yaw }
  }
}
