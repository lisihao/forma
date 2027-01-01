import * as THREE from 'three'
import { twoBonePoints } from '../../src/plugins/arm-ik'
import type { MotionFrame } from './motion'
import type { Pack } from './pack'

export const pumpPitch = 0.563

const V = THREE.Vector3,
  Q = THREE.Quaternion
const axis = (a: THREE.Vector3, b: THREE.Vector3) => b.clone().sub(a).normalize()

/** Split axial roll from swing. A forearm follower receives a fraction of
 * wrist roll; upper-limb followers undo part of the control joint's roll. */
function twist(q: THREE.Quaternion, d: THREE.Vector3, f: number) {
  const w = d.x * q.x + d.y * q.y + d.z * q.z
  // q and -q encode the same pose. Interpolate the short arc or an
  // otherwise relaxed wrist twists its followers through a full revolution.
  const sign = q.w < 0 ? -1 : 1
  return new Q().setFromAxisAngle(d, 2 * Math.atan2(sign * w, sign * q.w) * f)
}
export type Reach = { target: THREE.Vector3; weight: number }
export function rig(pack: Pack, mesh: THREE.SkinnedMesh, bindHead: THREE.Matrix4) {
  const { h } = pack
  const joints = Array.from({ length: 64 }, () => new V())
  const bones = h.bones.map((name) => {
    const b = new THREE.Bone()
    b.name = name
    return b
  })
  for (const [i, b] of bones.entries()) {
    const parent = i < 64 ? h.parents[i] : h.control[i]
    ;(parent < 0 ? mesh : bones[parent]).add(b)
  }
  const inverse = bones.map(() => new THREE.Matrix4())
  const skeleton = new THREE.Skeleton(bones, inverse)
  mesh.bind(skeleton, new THREE.Matrix4())
  const digit = new V()
  let heels = false
  const stance = { evening: [] as number[], day: [] as number[] }
  for (const [name, start, count] of h.ranges) {
    if (!['patent', 'insole', 'leather', 'shoeMetal'].includes(name)) continue
    const set = name === 'leather' ? stance.day : stance.evening
    for (const i of new Set(pack.triangles.subarray(start, start + count))) {
      if (pack.positions[3 * i + 1] < 0.28) set.push(i)
    }
  }
  let grounded = false
  const planted = [0, 0]
  const plantedRoot = new V()
  function plant() {
    // Set the base at the actual lowest sole sample of each shoe. Resolve
    // each ankle once per identity/outfit so an asymmetric stance still
    // plants both feet. A stride retains its own swing displacement.
    if (grounded) return
    grounded = true
    mesh.updateWorldMatrix(true, true)
    mesh.updateMatrixWorld(true)
    const v = new V(),
      min = [Infinity, Infinity]
    for (const i of heels ? stance.evening : stance.day) {
      const side = pack.positions[i * 3] < 0 ? 0 : 1
      v.fromBufferAttribute(mesh.geometry.getAttribute('position'), i)
      mesh.applyBoneTransform(i, v)
      min[side] = Math.min(min[side], v.y)
    }
    const lift = -(min[0] + min[1]) * 0.5
    bones[0].position.y += lift
    // The hips are tilted. Convert deck-up into the hip frame before
    // offsetting each leg so the correction is truly vertical.
    const up = new V(0, 1, 0).applyQuaternion(bones[0].quaternion.clone().invert())
    for (let i = 0; i < 2; i++) {
      const leg = 56 + 4 * i
      bones[leg].position.addScaledVector(up, -(min[i] + lift))
      planted[i] = min[i] + lift
    }
    plantedRoot.copy(bones[0].position)
  }
  const eyeAxis = [new V(), new V()]
  const errorDegrees = [0, 0]
  const pupils = [[], []] as [number[], number[]]
  const [, start, count] = h.ranges.find(([name]) => name === 'eye')!
  for (const vertex of new Set(pack.triangles.subarray(start, start + count))) {
    if (pack.surface[4 * vertex + 3] > 214) pupils[pack.positions[vertex * 3] > 0 ? 0 : 1].push(vertex)
  }
  const twistAxis: THREE.Vector3[] = []
  const control = [9, 10, 11] as const
  function fit(rest: Float32Array, source: Float32Array, evening: boolean) {
    heels = evening
    grounded = false
    for (let i = 0; i < 64; i++) joints[i].fromArray(source, 3 * i)
    for (const [i, bone] of bones.entries()) {
      const p = joints[h.control[i]]
      bone.position.copy(p)
      if (i >= 64) bone.position.set(0, 0, 0)
      else if (i) bone.position.sub(joints[h.parents[i]])
      inverse[i].makeTranslation(-p.x, -p.y, -p.z)
      if (i >= 64) twistAxis[i] = axis(p, joints[h.control[i] + 1])
    }
    digit.fromArray(rest, h.fingertip * 3)
    for (const [i, ids] of pupils.entries()) {
      const center = eyeAxis[i].set(0, 0, 0)
      for (const index of ids) center.add(new V().fromArray(rest, 3 * index))
      center
        .divideScalar(ids.length)
        .sub(joints[i + 6])
        .normalize()
    }
  }
  function pointHand(reach: Reach) {
    const goal = mesh.worldToLocal(reach.target.clone())
    const [upper, lower, hand] = control
    const origin = mesh.worldToLocal(bones[upper].getWorldPosition(new V()))
    const arm = goal.clone().sub(origin)
    if (arm.length() < 1e-5) return
    const handOffset = digit.clone().sub(joints[hand])
    const dir = arm.normalize()
    const palm = goal.clone().addScaledVector(dir, -handOffset.length())
    const solved = twoBonePoints(
      origin,
      palm,
      new V(-0.7, -1, -0.36),
      joints[upper].distanceTo(joints[lower]),
      joints[lower].distanceTo(joints[hand]),
    )
    if (!solved) return
    const q = mesh.getWorldQuaternion(new Q())
    function turn(bone: number, local: THREE.Vector3, desired: THREE.Vector3) {
      const b = bones[bone],
        parent = b.parent!.getWorldQuaternion(new Q())
      const target = new Q().setFromUnitVectors(local, desired)
      b.quaternion.slerp(parent.invert().multiply(q).multiply(target), reach.weight)
      b.updateMatrixWorld(true)
    }
    turn(upper, axis(joints[upper], joints[lower]), axis(origin, solved.elbow))
    turn(lower, axis(joints[lower], joints[hand]), axis(solved.elbow, solved.wrist))
    turn(hand, handOffset.normalize(), dir)
  }
  // All GNM bind frames share the same axes. Express the rest attitude in
  // actor space, then resolve each orientation back into the parent frame.
  // In particular, elbow bend must not amplify the collar's relaxation.
  const rotations = joints.map(() => new Q())
  const bindAxis = (i: number) => axis(joints[i], joints[i + 1])
  function local(i: number) {
    if (i) rotations[i].multiplyQuaternions(rotations[h.parents[i]], bones[i].quaternion)
    else rotations[i].copy(bones[i].quaternion)
  }
  function absolute(i: number, rotation: THREE.Quaternion) {
    rotations[i].copy(rotation)
    bones[i].quaternion.copy(rotations[h.parents[i]]).invert().multiply(rotation)
  }
  const basis = (along: THREE.Vector3, across: THREE.Vector3) => {
    const normal = along.clone().cross(across).normalize()
    return new Q().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(along, normal.clone().cross(along).normalize(), normal),
    )
  }
  function relaxHand(hand: number, side: number, weight: number) {
    // Derive the hand plane from the actual metacarpals. Flexion is around
    // the knuckle line, not the world X axis. The index opens for pointing.
    const forward = axis(joints[hand], joints[hand + 9])
    const across = axis(joints[hand + 17], joints[hand + 5])
    const along = new V(side > 0 ? 0.067 : -0.095, -1, side > 0 ? 0.092 : 0.152).normalize()
    const thumbward = new V(side * 0.21, 0.06, 1).normalize()
    absolute(hand, basis(along, thumbward).multiply(basis(forward, across).invert()))
    const normal = across.clone().cross(forward).normalize().multiplyScalar(side)
    const bendAxis = forward.clone().cross(normal).normalize()
    for (let finger = 0; finger < 4; finger++) {
      const start = hand + 5 + 4 * finger
      const strength = (0.15 + 0.043 * finger) * (1 + weight * (finger === 0 ? -1 : 1.42))
      // Blend away the splay of the open bind pose. Give the outer digits
      // progressively more curl, with a small easing at the fingertips.
      const relaxed = forward
        .clone()
        .addScaledVector(across, 0.012 * (1.5 - finger))
        .normalize()
      for (let k = 0; k < 3; k++) {
        const joint = start + k
        const base = new Q().setFromUnitVectors(bindAxis(joint), relaxed)
        const flex = new Q().setFromAxisAngle(bendAxis, strength * [1, 2.34, 2.89][k])
        absolute(joint, rotations[hand].clone().multiply(flex).multiply(base))
        if (finger === 0 && weight) {
          bones[joint].quaternion.slerp(new Q(), weight)
          local(joint)
        }
      }
    }
    // Oppose the thumb gently, ending alongside the proximal index segment.
    for (let k = 0; k < 3; k++) {
      const joint = hand + 1 + k
      const dir = forward
        .clone()
        .addScaledVector(across, [0.55, 0.17, -0.06][k])
        .addScaledVector(normal, [0.27, 0.19, 0.25][k])
        .normalize()
      absolute(
        joint,
        rotations[hand].clone().multiply(new Q().setFromUnitVectors(bindAxis(joint), dir)),
      )
    }
  }
  function pose(
    m: MotionFrame,
    focal: THREE.Vector3,
    reach?: Reach,
    apply?: () => void,
    sleeveEase = 0,
  ) {
    // Reset to the fitted standing height, never yesterday's animated pelvis.
    if (grounded) bones[0].position.copy(plantedRoot)
    for (const bone of bones) bone.quaternion.identity()
    // Weight over the left foot, hip high on that side. Counter-rotate
    // the thorax and let the lumbar curve carry the head over the pelvis.
    bones[0].position.x = joints[0].x + 0.027
    bones[0].rotation.set(0.057, 0.124, 0.082)
    bones[1].rotation.set(-0.193, -0.043, 0.032)
    bones[2].rotation.set(0.046 + m.breathing, -0.06, -0.107)
    bones[3].rotation.set(0.124 - m.breathing * 1.6, m.headYaw * 0.18 - 0.092, -0.082)
    bones[4].rotation.set(-0.046 - m.headPitch * 0.29, m.headYaw * 0.29, 0.059)
    bones[5].rotation.set(
      0.087 - m.headPitch * 0.71,
      m.headYaw * 0.53 + 0.026,
      0.086 - m.strength * 0.034,
      'YXZ',
    )
    for (let i = 0; i <= 5; i++) local(i)
    for (const [side, b] of [
      [1, 9],
      [-1, 33],
    ]) {
      const right = side > 0
      const collar = b - 1
      bones[collar].rotation.set(0.023, side * 0.085, side * (right ? 0.123 : 0.094))
      local(collar)
      const upper = new V(right ? -0.187 : 0.155, -1, right ? -0.118 : -0.004)
      const lower = new V(right ? -0.079 : 0.125, -1, right ? 0.467 : 0.556)
      // Make room at the relaxed wrist for a flared cut. Gesture/hand IK
      // still owns the final pose and neither bind pivot is moved.
      upper.x -= side * sleeveEase
      lower.x -= side * sleeveEase
      absolute(b, new Q().setFromUnitVectors(bindAxis(b), upper.normalize()))
      absolute(b + 1, new Q().setFromUnitVectors(bindAxis(b + 1), lower.normalize()))
      relaxHand(b + 2, side, right ? (reach?.weight ?? 0) : 0)

      // One soft knee and staggered feet. Foot and toe frames are solved
      // independently of hip tilt so a heel and its sole share the floor.
      const thigh = right ? 56 : 60
      const femur = new V(right ? 0.071 : -0.115, -1, right ? 0.226 : -0.046)
      const shin = new V(right ? -0.005 : -0.064, -1, right ? -0.11 : -0.119)
      absolute(thigh, new Q().setFromUnitVectors(bindAxis(thigh), femur.normalize()))
      absolute(thigh + 1, new Q().setFromUnitVectors(bindAxis(thigh + 1), shin.normalize()))
      const pitch = heels ? pumpPitch : 0
      const foot = new Q().setFromEuler(new THREE.Euler(pitch, right ? -0.129 : 0.23, 0, 'YXZ'))
      absolute(thigh + 2, foot)
      bones[thigh + 3].rotation.x = -pitch
    }
    plant()
    apply?.()
    mesh.updateWorldMatrix(true, true)
    // Each optical axis is measured from that identity's pupil ring.
    // Intersect both gaze rays at the *same* finite fixation point.
    const fixation = bones[5].worldToLocal(focal.clone())
    for (const i of [6, 7]) {
      const visual = eyeAxis[i - 6]
      const target = fixation.clone().sub(bones[i].position).normalize()
      const horizontal = Math.atan2(target.x, target.z),
        vertical = Math.asin(target.y)
      const frontal = 1 - THREE.MathUtils.smoothstep(Math.abs(horizontal), 0.27, 0.5)
      const theta = THREE.MathUtils.lerp(m.ex, horizontal + m.flick, frontal)
      const elevation = THREE.MathUtils.lerp(
        m.ey,
        THREE.MathUtils.clamp(vertical, -0.25, 0.25),
        frontal,
      )
      const direction = new V(
        Math.sin(theta) * Math.cos(elevation),
        Math.sin(elevation),
        Math.cos(theta) * Math.cos(elevation),
      )
      bones[i].quaternion.setFromUnitVectors(visual, direction)
      errorDegrees[i - 6] = THREE.MathUtils.radToDeg(
        visual.clone().applyQuaternion(bones[i].quaternion).angleTo(target),
      )
    }

    if (reach && reach.weight > 0) pointHand(reach)
    // Resolve all twist followers only after pose, contact and pointing IK.
    for (let i = 64; i < 88; i++) {
      const f = h.fraction[i]
      bones[i].quaternion.copy(
        twist(bones[h.driver[i]].quaternion, twistAxis[i], h.driver[i] === h.control[i] ? f - 1 : f),
      )
    }
    mesh.updateMatrixWorld(true)
    const pivot = joints[5]
    bindHead.copy(bones[5].matrixWorld).invert().multiply(mesh.matrixWorld)
    bindHead.premultiply(new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z))
  }
  function tip() {
    const point = new V().fromBufferAttribute(mesh.geometry.getAttribute('position'), h.fingertip)
    return mesh.applyBoneTransform(h.fingertip, point).applyMatrix4(mesh.matrixWorld)
  }
  const focus = () =>
    bones[5].localToWorld(
      joints[6]
        .clone()
        .lerp(joints[7], 0.5)
        .sub(joints[5])
        .add(new V(0, -0.012, -0.029)),
    )
  return {
    bones,
    joints,
    fit,
    support(evening: boolean) {
      heels = evening
      grounded = false
    },
    pose,
    tip,
    focus,
    errorDegrees,
    planted,
    dispose: () => skeleton.dispose(),
  }
}
