// The solver works in the actor's metre frame; only the final write touches
// the scene. Rest directions preserve each rig's own twist and segment lengths.
import { Matrix4, Quaternion as Q, Vector3 as V, Euler, type Object3D } from 'three'
import { twoBonePoints } from '../../plugins/arm-ik'
import { ease, type MotionFrame, type Pose } from '../contracts'
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const dir = (p: V, q: V) => q.clone().sub(p).normalize()
export const turn = (x: number, y: number, z: number) => new Q().setFromEuler(new Euler(x, y, z, 'YXZ'))
export function basis(axis: V, side: V) {
  const x = axis.clone().normalize(),
    z = x.clone().cross(side).normalize()
  return new Q().setFromRotationMatrix(new Matrix4().makeBasis(x, z.clone().cross(x), z))
}
export function rigSpace(root: Object3D, bind: Map<Object3D, Matrix4>) {
  const refs = new Map(
    [...bind].map(([bone, m]) => {
      const pos = new V(),
        q = new Q()
      m.decompose(pos, q, new V())
      return [bone, { pos, q }] as const
    }),
  )
  const rest = (b: Object3D) => refs.get(b)!.pos
  const rotation = (b: Object3D) => refs.get(b)!.q.clone()
  const here = (b: Object3D) => root.worldToLocal(b.getWorldPosition(new V()))
  const poseQ = (b: Object3D) =>
    root.getWorldQuaternion(new Q()).invert().multiply(b.getWorldQuaternion(new Q()))
  function aim(b: Object3D, q: Q, w = 1) {
    b.quaternion.slerp(poseQ(b.parent!).invert().multiply(q), w)
    b.updateWorldMatrix(true, false)
  }
  function align(b: Object3D, end: Object3D, target: V, w = 1) {
    aim(
      b,
      new Q().setFromUnitVectors(dir(rest(b), rest(end)), dir(here(b), target)).multiply(rotation(b)),
      w,
    )
  }
  function axis(b: Object3D, x: number, y: number, z: number, w = 1) {
    aim(b, turn(x, y, z).multiply(rotation(b)), w)
  }
  function move(b: Object3D, to: V) {
    b.position.copy(b.parent!.worldToLocal(root.localToWorld(to.clone())))
    b.updateWorldMatrix(true, false)
  }
  return { here, aim, align, rest, rotation, axis, poseQ, move }
}
export type Rig = ReturnType<typeof rigSpace>
export type Chain = [Object3D, Object3D, Object3D, Object3D]
export type Leg = { hip: V; knee: V; ankle: V; support: boolean }
const amount = (p: Pose | undefined, stem: string) =>
  p?.startsWith(stem) ? (p.endsWith('L') ? 1 : -1) : 0
// Resolve poses in one local coordinate system. Signed left/right weights
// pass through neutral, so the outgoing leg lands before the incoming lift.
export function weights(f: MotionFrame) {
  const mix = (k: string) => lerp(amount(f.pose, k), amount(f.goal, k), f.swing)
  return { side: mix('side'), ankles: mix('ankles'), cross: mix('cross') }
}
export type Footwear = { pitch: number; toe: Q; kneeLift?: number; stanceZ?: number; toeOut?: number }
export function solveLeg(
  r: Rig,
  leg: Chain,
  s: number,
  f: MotionFrame,
  sole: number,
  shoe?: Footwear,
): Leg {
  const { side, ankles, cross } = weights(f)
  const [up, low, foot, toe] = leg,
    hip = r.here(up)
  const upper = r.rest(up).distanceTo(r.rest(low)),
    lower = r.rest(low).distanceTo(r.rest(foot))
  const over = Math.max(0, s * cross),
    under = Math.max(0, -s * cross)
  const angle = Math.abs(ankles),
    lateral = Math.abs(side)
  const flight = Math.sin(Math.PI * over),
    tap = Math.sin(Math.PI * angle)
  const axial = hip.z + upper
  let kx = lerp(s * 0.077, s * 0.052, f.seated)
  kx = lerp(kx, s * 0.054 - 0.085 * side, lateral)
  kx = lerp(kx, s * 0.059 - 0.026 * ankles, angle)
  kx = lerp(kx, s * 0.012, under)
  kx = lerp(kx, -s * 0.021, ease(over, 0.16, 1)) + s * 0.057 * flight
  let x = lerp(s * 0.069, s * 0.063, f.seated)
  let z = lerp(0.038 + 0.016 * s, (shoe?.stanceZ ?? 0.116) + 0.028 * s, f.seated)
  x = lerp(x, s * 0.066 - 0.242 * side, lateral)
  z = lerp(z, 0.058 + 0.03 * s * side, lateral)
  const lead = s * ankles > 0
  x = lerp(x, -s * 0.044, angle)
  z = lerp(z, lead ? 0.244 : 0.006, angle) + (lead ? 0.077 : -0.01) * tap
  let y = sole + tap * (lead ? 0.093 : 0.014) + 0.026 * Math.sin(Math.PI * lateral)
  let yaw = lerp(0.07, shoe?.toeOut ?? 0.022, f.seated) * s - 0.32 * side - 0.045 * ankles
  const R = Math.sqrt(Math.max(0.0001, upper * upper - (kx - hip.x) ** 2))
  const radius = Math.sqrt(Math.max(0.0001, lower * lower - (x - kx) ** 2))
  const plane = twoBonePoints(new V(0, hip.y, hip.z), new V(0, y, z), new V(0, 0, 1), R, radius)!
  const knee = plane.elbow.clone().setX(kx)
  let ankle = new V(x, y, z)
  if (over > 0) {
    const ky = lerp(knee.y, hip.y + (shoe?.kneeLift ?? 0.29) * upper, over) + 0.118 * flight
    knee.set(
      kx,
      ky,
      hip.z + Math.sqrt(Math.max(0.01, (axial - hip.z) ** 2 - (kx - hip.x) ** 2 - (ky - hip.y) ** 2)),
    )
    const shin = dir(plane.elbow.clone().setX(kx), ankle)
    const tilt = new V(-s * 0.142, -0.267, 0.034).normalize()
    shin.lerp(tilt, ease(over, 0.08, 1)).add(new V(-s * 0.185, 0, 0.575).multiplyScalar(flight))
    ankle = knee.clone().addScaledVector(shin.normalize(), lower)
    yaw -= s * 0.22 * over
  }
  r.align(up, low, knee)
  r.align(low, foot, ankle)
  const pitch =
    Math.max(
      -0.08,
      Math.min(0.38, 0.276 + 0.12 * flight - Math.atan2(ankle.z - knee.z, knee.y - ankle.y)),
    ) * ease(over, 0, 0.32)
  r.axis(foot, pitch + (shoe?.pitch ?? 0), yaw, -s * 0.23 * over)
  // Restore the toe roll relative to the boot in the original bind pose.
  toe.quaternion.copy(shoe?.toe ?? r.rotation(foot).invert().multiply(r.rotation(toe)))
  return {
    hip,
    knee: r.here(low),
    ankle: r.here(foot),
    support: over < 0.001 && tap < 0.001 && Math.sin(Math.PI * lateral) < 0.001,
  }
}
export function reach(r: Rig, chain: Chain, target: V, pole: V, w: number) {
  const [arm, fore, hand] = chain
  const from = r.here(arm),
    l = r.rest(arm).distanceTo(r.rest(fore)),
    m = r.rest(fore).distanceTo(r.rest(hand))
  const solved = twoBonePoints(from, target, pole, l, m)
  if (!solved) return false
  r.align(arm, fore, solved.elbow, w)
  r.align(fore, hand, solved.wrist, w)
  return solved.reachable
}
