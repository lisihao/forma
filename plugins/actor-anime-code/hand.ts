import * as THREE from 'three'
import { solveGrip, validGrip, limitWristBend } from '../../src/plugins/arm-ik'
import type { ActorGrip } from '../../src/plugins/types'

/* Hand geometry and joint conventions adapted from anime-pilot, models/fingers.ts
 * and models/rig.ts. Copyright (c) 2026 Andrew DiZenzo.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
const V = THREE.Vector3
const Q = THREE.Quaternion
const names = ['index', 'middle', 'ring', 'pinky', 'thumb'] as const

/** Construct before mounting or scaling; all contact coordinates are bone-local. */
export function createHand(model: THREE.Object3D) {
  const bone = (name: string) => {
    const found = model.getObjectByName(name)
    if (!found || !found.parent) throw new Error(`anime-pilot missing bone ${name}`)
    return found
  }
  const upper = bone('upperarm_r'),
    lower = bone('lowerarm_r'),
    hand = bone('hand_r')
  const fingers = names.map((name) => [1, 2, 3].map((n) => bone(`${name}_0${n}_r`)))
  const tips = names.map((name) => bone(`${name}_04_leaf_r`))
  model.updateWorldMatrix(true, true)
  const localPosition = (b: THREE.Object3D) => hand.worldToLocal(b.getWorldPosition(new V()))
  const index = localPosition(fingers[0][0]),
    middle = localPosition(fingers[1][0]),
    ring = localPosition(fingers[2][0])
  const knuckles = index
    .clone()
    .add(middle)
    .add(ring)
    .multiplyScalar(1 / 3)
  const forward = knuckles.clone().normalize()
  const wristControl = { forward, limit: THREE.MathUtils.degToRad(48) }
  const spread = index.clone().sub(ring).normalize()
  const palmNormal = new V().crossVectors(spread, forward).normalize()
  if (forward.lengthSq() < 0.5 || palmNormal.lengthSq() < 0.5)
    throw new Error('anime-pilot hand geometry is degenerate')
  // Contact lies between wrist and knuckles, just below the palm. Each fitting
  // describes the centre of the held object, not an artificial wrist location.
  // +Y runs from wrist to fingers, -X into the palm and +Z toward the
  // index. The grip centre is offset from the measured MCP centroid.
  const rod = knuckles.clone().add(new V(-0.0228467, -0.00845333, -0.00303333))
  const contacts = {
    // The oven rail is 18 mm in diameter. The drawer and small pot use 16 mm.
    door: knuckles.clone().add(new V(-0.0235267, -0.00740333, -0.00303333)),
    pull: rod,
    loop: rod,
    // Earlier worlds use the large, continuously curved handle.
    handle: knuckles.clone().add(new V(-0.02483667, -0.00729333, -0.01115333)),
    rim: knuckles.clone().add(new V(-0.001726993, 0.009201884, 0.0268604)),
  }
  const rimPalm = new V(-0.63297816, 0.147170518, 0.760052293)
  const rimTangent = new V(-0.394472243, 0.783441761, -0.480219384)
  type Fit = keyof typeof contacts
  // Measured against the deformed glove, in degrees. Each row holds the
  // three joint flexions from base to tip, then lateral spread. The thumb
  // opposes the fingers and needs independent directions for its three links.
  const bar = [
    [59.83, 92.35, 60.01, -0.016],
    [58.43, 93.06, 60.54, 0],
    [55, 91.42, 61.16, 0],
    [49.03, 81.83, 59.63, -0.016],
  ]
  const oven = [
    [59.88, 89.675, 59.335, -0.016],
    [58.38, 92.085, 60.09, 0],
    [55.075, 90.47, 60.71, 0],
    [43.655, 77.455, 59.355, -1.65],
  ]
  const curved = [
    [49.8, 66.46, 55.79, 3.512],
    [45.21, 86.485, 61.13, 3.072],
    [41.795, 87.045, 57.46, 2.632],
    [34.895, 64.355, 37.955, 0.944],
  ]
  // For the cup, interpolate absolute phalanx directions along the inside
  // wall. Keep the first two fingers lower and the little finger at the lip.
  const rim = [
    [27.9, 65.48, 87.09, 27.72, 97.56, 142.5, 13.134],
    [40.68, 52.19, 69.18, 43.22, 113.54, 141.05, 11.318],
    [60.04, 66.78, 73.94, 48.92, 111.39, 132.57, 11.8],
    [73.65, 83.32, 91.86, 55.88, 96.81, 115.78, 13.254],
  ]
  const thumbs = {
    bar: [
      [73.07, 40.98, 56.43, 38.81],
      [53.07, -8.41, 23.4, -0.05],
      [19.07, -10.82, -25.96, -16.83],
    ],
    oven: [
      [73.07, 40.98, 57.13, 37.66],
      [53.07, -8.41, 24.575, -0.025],
      [19.07, -10.82, -25.435, -16.88],
    ],
    curved: [
      [67.62, 12.21, 55.62, -3.815],
      [62.17, 2.48, 57.545, -17.795],
      [2.15, -10.85, -3.85, -20.85],
    ],
    rim: [
      [63.64, 50.48, 66.38, 48.18],
      [23.18, 0.06, 23.2, 0.63],
      [-19.73, -15.91, -18.99, -15.99],
    ],
  }
  const rad = Math.PI / 180,
    mix = THREE.MathUtils.lerp
  const direction = (flex: number, fan: number) =>
    new V(
      -Math.sin(flex * rad) * Math.cos(fan * rad),
      Math.cos(flex * rad) * Math.cos(fan * rad),
      Math.sin(fan * rad),
    )
  // Lead with the distal joints, leaving the MCP open until the finger
  // pads are past the rod. A straight interpolation sweeps through the panel.
  const arc = (a: number, b: number, t: number, bias: number) => mix(a, b, t) + 4 * t * (1 - t) * bias
  function curl(kind: Fit, t: number, weight: number, pointing = false) {
    const base = hand.getWorldQuaternion(new Q())
    const thick = kind === 'door' && !pointing
    const wrap = kind === 'handle' ? curved : thick ? oven : bar
    const thumb =
      kind === 'rim' ? thumbs.rim : kind === 'handle' ? thumbs.curved : thick ? thumbs.oven : thumbs.bar
    for (let f = 0; f < 5; f++) {
      let bend = 0
      for (let k = 0; k < 3; k++) {
        const joint = fingers[f][k],
          end = k === 2 ? tips[f] : fingers[f][k + 1]
        let axis: THREE.Vector3
        if (f === 4) {
          const [a, b, c, d] = thumb[k]
          axis = direction(mix(a, c, t), mix(b, d, t))
        } else if (kind === 'rim') {
          axis = direction(mix(rim[f][k], rim[f][k + 3], t), rim[f][6])
        } else {
          const round = kind === 'handle'
          bend += round
            ? mix([15, 16, 8][k], wrap[f][k], t)
            : arc([10.43, 22.75, 16.77][k], wrap[f][k], t, [-21.57, 12.27, 11.18][k])
          const fan = round ? [3, 0, -3, -6] : [2, 0, -1, -2]
          axis = direction(pointing && f === 0 ? 0 : bend, wrap[f][3] + (1 - t) * fan[f])
        }
        const current = end.getWorldPosition(new V()).sub(joint.getWorldPosition(new V())).normalize()
        const rotated = new Q()
          .setFromUnitVectors(current, axis.applyQuaternion(base))
          .multiply(joint.getWorldQuaternion(new Q()))
        joint.quaternion.slerp(
          joint.parent!.getWorldQuaternion(new Q()).invert().multiply(rotated),
          weight,
        )
        joint.updateWorldMatrix(true, true)
      }
    }
  }
  let contact = contacts.door
  let reachable = true
  function solve(grip: ActorGrip) {
    if (!validGrip(grip) || grip.weight <= 0) return
    const kind: Fit =
      grip.kind === 'carry' || grip.kind === 'grasp'
        ? 'rim'
        : grip.anchorId === 'handle' || grip.anchorId === 'loop' || grip.anchorId === 'pull'
          ? grip.anchorId
          : 'door'
    contact = contacts[kind]
    const pole = (
      kind === 'rim'
        ? new V(-1, -0.6, 0.0)
        : kind === 'pull'
          ? new V(-1, -0.45, 0.02)
          : new V(-0.45, -1, -0.45)
    ).applyQuaternion(model.getWorldQuaternion(new Q()))
    const t = THREE.MathUtils.clamp(grip.closure, 0, 1),
      weight = THREE.MathUtils.clamp(grip.weight, 0, 1)
    const roll =
      (kind === 'handle'
        ? 24.2
        : kind === 'pull'
          ? arc(16.02, 41, t, -7.77)
          : kind === 'loop'
            ? arc(21, 38, t, -7.77)
            : arc(8.43, 12, t, -7.77)) * rad
    const palm = new V(-Math.cos(roll), Math.sin(roll), 0)
    // On the small pot the elbow has room to swivel. Reserve more flexion
    // for the approach, then straighten as the fingers take the load.
    const control =
      kind === 'loop' && grip.stance === 'rear'
        ? { forward, limit: rad * mix(32, 27, t) }
        : wristControl
    reachable = solveGrip(
      upper,
      lower,
      hand,
      contact,
      grip,
      pole,
      kind === 'rim' ? rimPalm : palm,
      new V(0, 0, 1),
      kind === 'rim' ? rimTangent : forward,
      control,
    )
    curl(kind, t, weight)
  }
  function point(target: THREE.Vector3, weight: number, touch = false) {
    if (
      !(target instanceof V) ||
      ![target.x, target.y, target.z, weight].every(Number.isFinite) ||
      weight <= 0
    )
      return
    const shoulder = upper.getWorldPosition(new V())
    const direction = target.clone().sub(shoulder).normalize()
    if (direction.lengthSq() < 0.5) return
    const p = shoulder.clone().addScaledVector(direction, Math.min(0.48, shoulder.distanceTo(target)))
    const normal = new V(0, 1, 0).projectOnPlane(direction).normalize()
    if (normal.lengthSq() < 0.5) normal.set(0, 0, 1)
    const grip: ActorGrip = {
      phase: 'reach',
      weight,
      closure: 0,
      position: p,
      normal,
      approach: direction.clone().cross(normal),
      rotation: new Q(),
      kind: 'handle',
      anchorId: 'point',
      objectCenter: target,
    }
    contact = rod
    if (!touch)
      reachable = solveGrip(
        upper,
        lower,
        hand,
        contact,
        grip,
        new V(-0.45, -1, -0.45).applyQuaternion(model.getWorldQuaternion(new Q())),
        palmNormal,
        undefined,
        forward,
        wristControl,
      )
    curl('door', 1, weight, true)
    // Straighten the three index phalanges before aiming the actual wrist-tip
    // line. The animation's relaxed index pose is not necessarily straight.
    const straight = fingers[0][0]
      .getWorldPosition(new V())
      .sub(hand.getWorldPosition(new V()))
      .normalize()
    for (let k = 0; k < 3; k++) {
      const joint = fingers[0][k],
        child = k < 2 ? fingers[0][k + 1] : tips[0]
      const current = child.getWorldPosition(new V()).sub(joint.getWorldPosition(new V())).normalize()
      const world = new Q()
        .setFromUnitVectors(current, straight)
        .multiply(joint.getWorldQuaternion(new Q()))
      const local = joint.parent!.getWorldQuaternion(new Q()).invert().multiply(world)
      joint.quaternion.slerp(local, THREE.MathUtils.clamp(weight, 0, 1))
      joint.updateWorldMatrix(true, true)
    }
    if (touch) {
      // Use the posed index tip as the effector. Aim the finger toward the
      // surface before solving the elbow. Pointing and reaching in two
      // passes can flip the elbow when the target is already near the palm.
      const effector = hand.worldToLocal(tips[0].getWorldPosition(new V()))
      reachable = solveGrip(
        upper,
        lower,
        hand,
        effector,
        { ...grip, position: target },
        new V(-0.8, -1, -0.27).applyQuaternion(model.getWorldQuaternion(new Q())),
        palmNormal,
        undefined,
        effector,
        wristControl,
      )
      return
    }
    const from = tips[0].getWorldPosition(new V()).sub(hand.getWorldPosition(new V())).normalize()
    const toward = target.clone().sub(hand.getWorldPosition(new V())).normalize()
    if (toward.lengthSq() > 0.5) {
      const world = new Q().setFromUnitVectors(from, toward).multiply(hand.getWorldQuaternion(new Q()))
      const local = hand.parent!.getWorldQuaternion(new Q()).invert().multiply(world)
      hand.quaternion.slerp(local, THREE.MathUtils.clamp(weight, 0, 1))
      hand.updateWorldMatrix(true, true)
    }
    if (!limitWristBend(lower, hand, wristControl)) reachable = false
  }
  function diagnostics() {
    hand.updateWorldMatrix(true, true)
    const wrist = hand.getWorldPosition(new V())
    const elbow = lower.getWorldPosition(new V())
    const knuckleWorld = [0, 1, 2]
      .reduce((sum, i) => sum.add(fingers[i][0].getWorldPosition(new V())), new V())
      .multiplyScalar(1 / 3)
    const forearmDirection = wrist.clone().sub(elbow)
    const handDirection = knuckleWorld.clone().sub(wrist)
    const wristAngleDeg = THREE.MathUtils.radToDeg(forearmDirection.angleTo(handDirection))
    return {
      wristAngleDeg,
      palmRoot: knuckleWorld.toArray(),
      palm: hand.localToWorld(contact.clone()).toArray(),
      wrist: wrist.toArray(),
      elbow: elbow.toArray(),
      finger: tips[0].getWorldPosition(new V()).toArray(),
      reachable,
    }
  }
  return { solve, point, diagnostics, fingertip: () => tips[0].getWorldPosition(new V()) }
}
