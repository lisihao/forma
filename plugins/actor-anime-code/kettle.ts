import * as THREE from 'three'
import { twoBonePoints } from '../../src/plugins/arm-ik'
import type { ActorGrip } from '../../src/plugins/types'
import { desk } from '../../src/spatial/desk'
import type { Rig } from './tailor'

const V = THREE.Vector3
const Q = THREE.Quaternion
const { clamp, lerp, smoothstep } = THREE.MathUtils
const up = new V(0, 1, 0)
// Fitted in wrist-local centimetres to the curved handle of mist-teapot.
// Keep the same roll and palm offset from first contact to set-down.
export const loopCenter = new V(2.902, -5.562, 0.428)
const localGrip = new Q().setFromEuler(
  new THREE.Euler(-Math.PI / 2 + 0.05838, (95.093 * Math.PI) / 180, 0, 'YXZ'),
)

export function isKettleGrip(grip: ActorGrip) {
  return (
    grip.stance === 'rear' &&
    grip.kind === 'handle' &&
    grip.anchorId === 'handle' &&
    Number.isFinite(grip.objectCenter?.y)
  )
}

export function pourTilt(grip: ActorGrip) {
  return clamp(grip.normal.y / Math.sin((42 * Math.PI) / 180), 0, 1)
}

export function kettleFacing(grip: ActorGrip) {
  const spout = new V(1, 0, 0).applyQuaternion(grip.rotation)
  return Math.atan2(spout.x, spout.z) * 0.42
}

// Bend the knees as the hips lower to the tabletop, keeping each shoe level.
// Solve in the sagittal plane so the stance width stays unchanged.
export function bendKnee(leg: THREE.Bone, knee: THREE.Bone, ankle: THREE.Bone, drop: number) {
  ankle.rotation.x = 0
  if (!drop) return
  const thigh = knee.position.clone().setX(0)
  const calf = ankle.position.clone().setX(0)
  const goal = thigh.clone().add(calf).addScaledVector(up, drop)
  const result = twoBonePoints(new V(), goal, new V(0, 0, 1), thigh.length(), calf.length())
  if (!result) return
  const angle = (v: THREE.Vector3) => Math.atan2(v.z, -v.y)
  const a = angle(thigh) - angle(result.elbow)
  const b = angle(calf) - angle(result.wrist.sub(result.elbow))
  leg.rotation.x += a
  knee.rotation.x += b - a
  ankle.rotation.x = -b
}

// Open on the outside of the loop, tuck the edge fingers through its
// narrow opening, then oppose the thumb. Releasing reverses this path.
function graspLoop(arm: Rig['arms'][number], grip: ActorGrip, weight: number, seat: number) {
  const close = clamp(grip.closure, 0, 1)
  const splay = 1 - smoothstep(grip.weight, 0.82, 0.92)
  // Thumb opposition precedes finger closure. The four pairs are the open
  // and closed proximal/distal angles in radians fitted to the curved tube.
  const curl = (base: THREE.Bone, tip: THREE.Bone, a: number, b: number, c: number, d: number) => {
    base.rotation.z = lerp(base.rotation.z, lerp(lerp(a, 0, splay), c, close), weight)
    tip.rotation.z = lerp(tip.rotation.z, lerp(lerp(b, 0.05, splay), d, close), weight)
  }
  curl(arm.index.bone, arm.indexTip.bone, 0.32, 0.3, 0.9739, 0.91035)
  if (arm.indexDistal) arm.indexDistal.bone.rotation.z = 0.73 * close * weight
  curl(arm.fingers.bone, arm.tips.bone, 0.11089, 0.23849, 0.65305, 1.65622)
  curl(arm.outer[0].base.bone, arm.outer[0].end.bone, 0.07103, 0.16932, 0.611, 1.677)
  curl(arm.outer[1].base.bone, arm.outer[1].end.bone, 0.37, 0.45, 0.3871, 1.48355)
  arm.thumb.bone.rotation.set(
    lerp(1.1335, -0.01536, close) * weight,
    lerp(1.07925, 0.66152, close) * weight,
    lerp(1.9809, 1.1085, close) * weight,
  )
  if (arm.thumbTip) arm.thumbTip.bone.rotation.z = lerp(-0.65944, -1.39613, close) * weight
  const narrow = weight * (1 - close) * (0.28 + 3 * seat * (1 - seat))
  arm.index.bone.rotation.x = 0.028 * narrow
  arm.outer[1].base.bone.rotation.x = -0.056 * narrow
}

function align(axis: THREE.Vector3, direction: THREE.Vector3, basis: THREE.Quaternion) {
  return new Q()
    .setFromUnitVectors(axis.clone().normalize().applyQuaternion(basis), direction)
    .multiply(basis)
}

/** Keep a fixed grip on the loop. Work back from the wrist to a bent elbow,
 * then place the shoulder by stepping along the rear of the table. This
 * avoids driving the wrist through a half turn as the kettle changes yaw. */
export function holdKettle(root: THREE.Group, arm: Rig['arms'][number], grip: ActorGrip, low: number) {
  const weight = smoothstep(grip.weight, 0, 0.74)
  const standoff = 1 - smoothstep(grip.weight, 0.675, 0.922)
  const seat = 1 - smoothstep(grip.weight, 0.906, 0.995)
  graspLoop(arm, grip, weight, seat)
  const shoulder = arm.shoulder.bone,
    elbow = arm.elbow.bone,
    wrist = arm.wrist.bone
  const shoulderPos = shoulder.getWorldPosition(new V())
  const scale = wrist.getWorldScale(new V()).x
  const upper = elbow.position.length() * scale
  const lower = wrist.position.length() * scale
  const pose = grip.rotation.clone().normalize().multiply(localGrip)
  const end = grip.position.clone().sub(loopCenter.clone().multiplyScalar(scale).applyQuaternion(pose))
  // Feed the fingers in from outside the loop before seating the palm.
  end.addScaledVector(grip.normal, standoff * 0.115).addScaledVector(grip.approach, 0.019 * seat)
  const handAxis = arm.hand.bone.position.clone().applyQuaternion(pose).normalize()
  const tilt = pourTilt(grip)
  // The elbow leads the lift and rises to pour. The remaining pitch is
  // taken by the wrist. Leave a horizontal component to the upper arm.
  const arc = Math.sin(weight * Math.PI)
  const rise = (1 - weight) * 0.165 + arc * 0.185
  const pitch = 0.088 - 0.29 * low - 0.345 * tilt + arc * 0.56
  const vertical = end.y + rise - shoulderPos.y
  const dy = clamp(vertical - lower * Math.sin(pitch), -0.93 * upper, 0.85 * upper)
  const upperAxis = new V(0, 0, 1)
    .applyAxisAngle(up, kettleFacing(grip) - 0.48 + 0.315 * tilt)
    .multiplyScalar(Math.sqrt(upper * upper - dy * dy))
    .setY(dy)
  const foreY = clamp((vertical - dy) / lower, -0.9, 0.9)
  const foreAxis = handAxis
    .clone()
    .setY(0)
    .normalize()
    .multiplyScalar(Math.sqrt(1 - foreY * foreY))
    .setY(foreY)
  const shift = end.clone().sub(shoulderPos).sub(upperAxis).addScaledVector(foreAxis, -lower).setY(0)
  const base = root.getWorldPosition(new V())
  shift.z = Math.min(shift.z, desk.z - 0.49 - base.z)
  const step = base.clone().addScaledVector(shift, weight)
  root.position.copy(root.parent ? root.parent.worldToLocal(step) : step)
  const plannedStart = shoulderPos.clone().add(shift)
  const plannedEnd = end.clone().addScaledVector(up, rise)
  const solved = twoBonePoints(plannedStart, plannedEnd, upperAxis, upper, lower)
  if (!solved) return
  upperAxis.copy(solved.elbow).sub(plannedStart).normalize()
  foreAxis.copy(solved.wrist).sub(solved.elbow).normalize()
  // Carry axial roll on the forearm, leaving only a small swing at the wrist.
  const parent = shoulder.parent!.getWorldQuaternion(new Q())
  const fore = align(wrist.position, foreAxis, pose)
  const armWorld = align(elbow.position, upperAxis, parent).slerp(
    align(elbow.position, upperAxis, fore),
    0.35,
  )
  const upperTarget = parent.invert().multiply(armWorld)
  const lowerTarget = armWorld.invert().multiply(fore)
  const handTarget = fore.invert().multiply(pose)
  // Fold the elbow before swinging the hand over the desk edge.
  const lead = 1 - (1 - weight) ** 6
  shoulder.quaternion.slerp(upperTarget, weight ** 2)
  elbow.quaternion.slerp(lowerTarget, lead)
  wrist.quaternion.slerp(handTarget, 1 - (1 - weight) ** 2.5)
}
