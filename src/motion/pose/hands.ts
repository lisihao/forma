// Adapted from the MIT Motion DevKit hand calibration. No time-coded pose script:
// successive contact frames follow the solved upper leg and the lower glove.
import { Vector3 as V, Quaternion as Q } from 'three'
import { basis, dir, reach, type Rig, type Chain, type Leg } from './contact'
import { ease, type MotionFrame } from '../contracts'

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
            [6, 19, 26],
            [10, 25, 33],
            [13, 32, 41],
            [18, 38, 49],
            [10, 15, 21],
          ][i][j] +
            lift * (i === 4 ? 7 + j * 4 : 9 + 6 * j)) *
            Math.PI) /
          180
        const spread =
          (([
            [-3.5, -3, -1],
            [-0.6, -0.5, 0],
            [1.5, 1, 0.5],
            [3.5, 2, 1],
            [23, 11, 3],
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
  const digits = (weight: number, curl: number) => {
    for (const d of curves)
      d.chain.forEach((j, k) => j.quaternion.slerp(d.a[k].clone().slerp(d.b[k], curl), weight))
  }
  function walk(along: V, radial: V, weight: number) {
    r.aim(hand, basis(along, radial).multiply(offset), weight)
    digits(weight, 0.52)
  }
  // Preserve authored flexion on grips and a closed fist. Soften only
  // the high, open fan of an upright palm, in this hand's own rest frame.
  function present(weight: number, facing: V) {
    const forward = dir(r.here(hand), r.here(mid))
    const axis = dir(r.here(mid), r.here(curves[1].chain[2]))
    const lift = ease(r.here(hand).y - r.here(arm[0]).y, -0.14, 0.04)
    const open = ease(axis.dot(forward), 0.62, 0.94) * ease(forward.y, 0.18, 0.66)
    const show = weight * lift * open
    if (show <= 0) return
    // Follow the chest, never the camera. Roll around the palm's own long
    // axis; preserve the clip's wrist position and side-to-side sweep.
    const normal = n.clone().applyQuaternion(r.rotation(hand).invert()).applyQuaternion(r.poseQ(hand))
    const twist = Math.atan2(forward.dot(normal.clone().cross(facing)), normal.dot(facing))
    const amount = Math.max(-0.88, Math.min(0.88, twist * 0.78)) * show
    r.aim(hand, new Q().setFromAxisAngle(forward, amount).multiply(r.poseQ(hand)))
    digits(show * 0.52, 0)
  }
  const lap = (wrist: V, along: V, across: V, weight: number, curl: number) => {
    const reachable = reach(r, arm, wrist, new V((profile.elbowOut ?? 0.83) * s, -0.9, -0.69), weight)
    r.aim(hand, basis(along, across).multiply(offset), weight)
    digits(weight, curl)
    const pt = r.here(hand)
    const palm = pt.clone().lerp(r.here(mid), profile.palmAlong ?? 0.73)
    return { pt, palm, reachable }
  }
  return { lap, walk, present }
}
export type HandSurface = {
  finger?: (hand: Chain[2], name: string) => Chain[2]
  walkClearance?: number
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
  function lap(f: MotionFrame, legs: Leg[], weight: number) {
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
      const final = first ? new V(-s * 0.735, -0.045, 0.68) : new V(-s * 0.88, -0.123, 0.475)
      const handLine = new V(-s * 0.48, -0.26, 0.84).lerp(final, a).normalize()
      const bank = new V(-s * 0.82, 0.08, -0.48).lerp(
        new V(-s * final.z, first ? 0.135 : -0.095, -Math.abs(final.x)),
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
      const result = solve[i].lap(
        target,
        handLine,
        bank,
        weight,
        0.33 * (1 - f.clearance) + 0.73 * lift,
      )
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

  function walk(feet: V[], hip: V, weight: number) {
    const limit = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
    for (const [i, [up, fore, wrist]] of arms.entries()) {
      const side = 1 - i * 2,
        shoulder = r.here(up),
        elbow = r.here(fore)
      // Preserve the recorded swing. Couple its amplitude to the opposite
      // leg so that a tight corner or a shortened step cannot fling an arm.
      const opposite = limit((feet[1 - i].z - feet[i].z) / 0.49, -1, 1)
      const source = dir(shoulder, elbow)
      const swing = limit(
        Math.asin(limit(source.z, -1, 1)) * 0.43 + opposite * 0.092 - 0.14,
        -0.38,
        0.103,
      )
      const bend = 0.31 + 0.056 * opposite
      const width = Math.abs(r.rest(up).x)
      const extra = profile.walkClearance ?? 0.008
      const l = shoulder.distanceTo(elbow),
        m = elbow.distanceTo(r.here(wrist))
      const reach = width + 0.066 + extra - 0.011 * opposite * opposite
      const gap = reach - side * (shoulder.x - hip.x)
      const elbowOut = limit((0.41 * gap) / l, 0.035, 0.178)
      const foreOut = limit((gap - l * elbowOut) / m, -0.055, 0.36)
      const aim = (out: number, angle: number) =>
        new V(
          side * out,
          -Math.cos(angle) * Math.sqrt(1 - out * out),
          Math.sin(angle) * Math.sqrt(1 - out * out),
        )
      r.align(up, fore, shoulder.addScaledVector(aim(elbowOut, swing), l), weight)
      r.align(fore, wrist, r.here(fore).addScaledVector(aim(foreOut, swing + bend), m), weight)
      solve[i].walk(
        new V(side * 0.104, -1, 0.065 + 0.53 * swing).normalize(),
        new V(-side * 0.22, 0.03, 1),
        weight,
      )
    }
  }
  function present(weight: number) {
    const facing = dir(r.here(arms[1][0]), r.here(arms[0][0]))
      .cross(new V(0, 1, 0))
      .normalize()
    for (const hand of solve) hand.present(weight, facing)
  }
  return { lap, walk, present }
}
