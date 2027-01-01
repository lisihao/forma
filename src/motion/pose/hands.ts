// Adapted from the MIT Motion DevKit hand calibration. No time-coded pose script:
// successive contact frames follow the solved upper leg and the lower glove.
import { Vector3 as V, Quaternion as Q } from 'three'
import { basis, dir, reach, type Rig, type Chain, type Leg } from './contact'
import type { MotionFrame } from '../contracts'

function calibrate(r: Rig, arm: Chain, s: number, profile: HandSurface) {
  const [, , hand, mid] = arm
  const child = (name: string) =>
    profile.finger?.(hand, name) ?? hand.children.find((o) => o.name.startsWith(name + '_01'))!
  const f = dir(r.rest(hand), r.rest(mid)),
    side = dir(r.rest(child('pinky')), r.rest(child('index')))
  const n = f.clone().cross(side).normalize().multiplyScalar(s),
    g = n.clone().cross(f).multiplyScalar(s)
  const offset = basis(f, g).invert().multiply(r.rotation(hand))
  // Calibrate finger axes in the rest frame. Curl and opposition are specific to each joint.
  const curves = ['index', 'middle', 'ring', 'pinky', 'thumb'].map((name, i) => {
    const first = child(name),
      chain = [first, first.children[0], first.children[0].children[0]]
    function sample(lift: number) {
      let prev = r.rotation(hand)
      return chain.map((b, j) => {
        const bend =
          (([
            [1, 10, 17],
            [2, 13, 21],
            [5, 15, 21],
            [7, 18, 25],
            [8, 6, 3],
          ][i][j] +
            lift * (i === 4 ? 7 + j * 4 : 9 + 6 * j)) *
            Math.PI) /
          180
        const spread =
          (([
            [4, 4, 3],
            [-1, -1, -2],
            [-4, -4, -3],
            [-9, -9, -7],
            [27, 13, 0],
          ][i][j] +
            (i === 4 ? 5 * lift : 0)) *
            Math.PI) /
          180
        const goal = f
          .clone()
          .multiplyScalar(Math.cos(bend) * Math.cos(spread))
          .addScaledVector(g, Math.cos(bend) * Math.sin(spread))
          .addScaledVector(n, Math.sin(bend))
        const child = b.children[0]
        const rest =
          child && child.isObject3D && child.name
            ? dir(r.rest(b), r.rest(child))
            : dir(r.rest(b.parent!), r.rest(b))
        const q = new Q().setFromUnitVectors(rest, goal.normalize()).multiply(r.rotation(b))
        const local = prev.invert().multiply(q)
        prev = q
        return local
      })
    }
    return { chain, a: sample(0), b: sample(1) }
  })
  return (wrist: V, along: V, across: V, weight: number, curl: number) => {
    const reachable = reach(r, arm, wrist, new V((profile.elbowOut ?? 0.83) * s, -0.9, -0.69), weight)
    r.aim(hand, basis(along, across).multiply(offset), weight)
    for (const d of curves)
      d.chain.forEach((j, k) => j.quaternion.slerp(d.a[k].clone().slerp(d.b[k], curl), weight))
    const pt = r.here(hand)
    const palm = pt.clone().lerp(r.here(mid), profile.palmAlong ?? 0.73)
    return { pt, palm, reachable }
  }
}
export type HandSurface = {
  finger?: (hand: Chain[2], name: string) => Chain[2]
  elbowOut?: number
  palmAlong?: number
  armReach?: number
  wristSpread?: number
  handLift?: number
  kneeRadius: number
  glovePad: number
  back: number
  overlap: readonly [number, number, number]
}
export function lapSolver(r: Rig, arms: Chain[], profile: HandSurface) {
  const solve = arms.map((a, i) => calibrate(r, a, 1 - 2 * i, profile))
  return (f: MotionFrame, legs: Leg[], weight: number) => {
    const layer = f.stack
    const lower = layer?.lower === 'R' ? 1 : 0,
      upper = 1 - lower
    const wrists: V[] = [],
      palms: V[] = [],
      contact: V[] = []
    let reachable = true
    // Surface points on the front part of the thigh, a palm width back from the kneecap.
    const leg = legs[lower],
      tangent = dir(leg.hip, leg.knee)
    const normal = new V(0, 1, 0).addScaledVector(tangent, -tangent.y).normalize()
    const top = leg.knee
      .clone()
      .addScaledVector(tangent, -0.05)
      .addScaledVector(normal, profile.kneeRadius)
    for (const i of [lower, upper]) {
      const s = 1 - 2 * i,
        first = i === lower
      const a = layer ? (first ? layer.lowerW : layer.upperW) : 0
      const side = legs[i],
        k = side.knee
      const lift = f.clearance * (1 - a)
      const reachPoint = first
        ? top.clone()
        : palms[lower]
            .clone()
            .addScaledVector(normal, profile.back)
            .add(new V(s * profile.overlap[0], profile.overlap[1], profile.overlap[2]))
      const final = first ? new V(-s * 0.748, 0.2, 0.665) : new V(-s * 0.924, 0.095, 0.382)
      const handLine = new V(-s * 0.48, -0.26, 0.84).lerp(final, a).normalize()
      const bank = new V(-s * 0.82, 0.08, -0.48).lerp(
        new V(-s * final.z, first ? 0.23 : -0.147, -Math.abs(final.x)),
        a,
      )
      const wait = k
        .clone()
        .lerp(side.hip, 0.3)
        .add(new V(s * 0.024, 0.119, -0.037))
      const raised = new V(
        s * (profile.wristSpread ?? 0.16),
        (profile.handLift ?? 0.81) +
          0.059 * Math.sin(f.swing * Math.PI) +
          (f.seat!.originWorldM[1] - f.root[1] - 0.46),
        0.006,
      )
      wait.lerp(raised, f.clearance)
      const centre = reachPoint.clone().addScaledVector(normal, profile.glovePad)
      const target = wait.lerp(centre.addScaledVector(handLine, -(profile.armReach ?? 0.049)), a)
      target.y += (first ? 0.012 : 0.037) * Math.sin(Math.PI * a)
      const result = solve[i](target, handLine, bank, weight, 0.33 * (1 - f.clearance) + 0.73 * lift)
      wrists[i] = result.pt
      palms[i] = result.palm
      if (layer && a > 0.98) reachable &&= result.reachable
      contact[i] = palms[i].clone().addScaledVector(normal, -profile.glovePad)
    }
    const gaps =
      layer && layer.upperW > 0.999
        ? [
            contact[lower].clone().sub(top).dot(normal) * 1000,
            contact[upper].clone().sub(palms[lower]).dot(normal) * 1000 - profile.back * 1000,
          ]
        : []
    return { wrists, palms, gaps, reachable }
  }
}
