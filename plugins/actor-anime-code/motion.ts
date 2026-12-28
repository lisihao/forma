import * as THREE from 'three'
import { easeIn, expressionAt } from '../../src/plugins/actor-expression'
import { activePerformance, targetAngles } from '../../src/plugins/actor-pose'
import type { ActorPerformance } from '../../src/plugins/types'
import type { Joint, Point } from './form'
import type { Rig } from './tailor'
import type { brushes } from './silk'

const V = THREE.Vector3
const Q = THREE.Quaternion
const rest = (p: Point) => new V(...p)

/** Bend in the joint's parent frame. The forearm, then the index, are re-aimed
 * from their actual world origins, even when the elbow is still coming up. */
function aim(j: Joint, end: Point, target: THREE.Vector3, weight: number, bias?: THREE.Vector3) {
  const parent = j.bone.parent!
  const toward = target.clone().sub(j.bone.getWorldPosition(new V())).normalize()
  toward.applyQuaternion(parent.getWorldQuaternion(new Q()).invert())
  if (bias) toward.add(bias).normalize()
  const local = rest(end).sub(rest(j.at)).normalize()
  j.bone.quaternion.slerp(new Q().setFromUnitVectors(local, toward), weight)
}

/** Damped secondary motion integrated in seconds. The analytic envelope brings
 * the tail to exact rest before the finite host tick window closes. */
function spring() {
  let value = 0,
    speed = 0
  return (target: number, delta: number) => {
    if (delta <= 0 || delta > 0.18) {
      value = target
      speed = 0
      return value
    }
    const steps = Math.ceil(delta * 90)
    for (let i = 0; i < steps; i++) {
      speed += (((target - value) * 115 - speed * 13) * delta) / steps
      value += (speed * delta) / steps
    }
    return value
  }
}

export function choreography(rig: Rig, paint: ReturnType<typeof brushes>, root: THREE.Group) {
  const { spine, chest, neck, head, hair, ends, drape, train, arms } = rig
  const { brow, lips, gaze } = paint.uniforms
  let current: ActorPerformance | null = null
  const crown = spring(),
    tips = spring(),
    skirt = spring(),
    seam = spring()
  let previous = 0
  let pointed = 0
  const capture = () => ({
    bones: rig.g.joints.map((j) => j.bone.quaternion.clone()),
    gaze: gaze.value.clone(),
    brow: brow.value.clone(),
    lips: lips.value.clone(),
    pointed,
  })
  let from: ReturnType<typeof capture> | undefined
  const eyePosition = () => head.bone.localToWorld(new V(0, 7, 7))
  function pose(now: number) {
    const cue = activePerformance(current, now)
    const dt = cue ? now - previous : 0
    previous = now
    const face = cue && expressionAt(cue, now)
    const time = cue ? now - cue.startedAt : 0
    const left = cue ? (cue.durationMs ?? 2400) / 1000 - time : 0
    const object = cue?.target?.()
    const target = object && [object.x, object.y, object.z].every(Number.isFinite) ? object : undefined
    const angles = targetAngles(root, () => target, eyePosition())
    const glance = (from ? 1 : easeIn(0, 0.19, time)) * easeIn(0.14, 0.61, left)
    const turn = (from ? 1 : easeIn(0.023, 0.54, time)) * easeIn(0.155, 0.76, left)
    const lean = (from ? 1 : easeIn(0.08, 0.71, time)) * easeIn(0.15, 0.83, left)
    const nod = cue?.mood === 'happy' ? Math.sin(time * 7.2) * Math.exp(-1.18 * time) * 0.21 : 0
    const yaw = angles?.yaw ?? 0,
      pitch = angles?.pitch ?? 0
    const pointing = cue?.intent === 'point' && target
    const lift = pointing ? easeIn(0.295, 0.775, time) * easeIn(0.18, 0.76, left) : 0
    const side = yaw < -0.045 ? -1 : 1
    pointed = lift * side
    // Slight shift of weight, open shoulders, and a relaxed wrist at rest.
    spine.bone.rotation.set(0.025 * lean, 0.27 * yaw * lean, 0.014 + 0.021 * pointed)
    chest.bone.rotation.set(0.052 * turn, 0.15 * yaw * lean, -0.022 - 0.036 * pointed)
    neck.bone.rotation.set(0.18 * pitch * turn, 0.19 * yaw * turn, -0.027)
    head.bone.position.y = 8.78
    head.bone.rotation.set(
      0.016 + 0.58 * pitch * turn + nod * (face?.weight ?? 0),
      0.43 * yaw * turn,
      0.016 + 0.066 * (face?.browInnerUp ?? 0),
      'YXZ',
    )
    brow.value.set(
      face?.browInnerUp ?? 0,
      face?.browDown ?? 0,
      face?.eyeWide ?? 0,
      face?.eyeSquint ?? 0,
    )
    lips.value.set(
      face?.jawOpen ?? 0,
      face?.mouthSmile ?? 0,
      face?.eyeBlink ?? 0,
      face?.browInnerUp ?? 0,
    )
    gaze.value.set(
      THREE.MathUtils.clamp(yaw * (glance * 1.57 - turn * 0.91), -0.65, 0.65),
      THREE.MathUtils.clamp(-pitch * (glance * 1.92 - turn * 0.86), -0.51, 0.51),
    )
    for (const arm of arms) {
      const { shoulder, elbow, wrist, hand, fingers, tips } = arm
      const s = arm.side,
        active = s === side ? lift : 0
      shoulder.bone.rotation.set(s < 0 ? 0.08 : 0.087, 0, s * 0.081)
      elbow.bone.rotation.set(s < 0 ? -0.48 : -0.29, s * 0.04, -s * 0.044)
      wrist.bone.rotation.set(0.08, s * 0.21, -s * 0.084)
      fingers.bone.rotation.z = -s * (0.091 + 0.825 * active)
      tips.bone.rotation.z = -s * (0.177 + 1.13 * active)
      hand.bone.rotation.x = -0.014
      if (!active || !target) continue
      aim(shoulder, elbow.at, target, active, new V(0.196 * s, -0.43, -0.02))
      aim(elbow, wrist.at, target, active)
      aim(wrist, [22.47 * s, 68.47, 9.55], target, active)
    }
    const driving = 0.129 * yaw * turn + 0.048 * pointed
    const swing = crown(driving, dt)
    const end = tips(swing, dt)
    const cloth = skirt(driving, dt)
    const hem = seam(cloth, dt)
    const release = easeIn(0, 0.19, left)
    hair.bone.rotation.set(-0.018 * lift, 0.125 * yaw * turn, (swing - driving) * release)
    ends.bone.rotation.z = 1.4 * (end - driving) * release
    drape.bone.rotation.y = cloth * release
    train.bone.rotation.z = (hem - driving) * release
    if (from) {
      // Follow a moving vessel straight from the last point. Only the held
      // transforms survive this short blend, never the old target resolver.
      const mix = 1 - easeIn(0, 0.355, time)
      for (const { id, bone } of rig.g.joints) bone.quaternion.slerp(from.bones[id], mix)
      gaze.value.lerp(from.gaze, 1 - easeIn(0, 0.13, time))
      brow.value.lerp(from.brow, mix)
      lips.value.lerp(from.lips, mix)
      pointed = THREE.MathUtils.lerp(pointed, from.pointed, mix)
      if (mix === 0 || !cue) from = undefined
    }
  }
  function perform(cue: ActorPerformance | null) {
    from = cue && activePerformance(current, cue.startedAt) ? capture() : undefined
    current = cue
    if (!cue) pose(0)
  }
  pose(0)
  return {
    pose,
    perform,
    eyePosition,
    diagnostics() {
      const side = pointed < 0 ? -1 : 1
      const hand = arms.find((a) => a.side === side)!.hand
      return {
        point: pointed,
        yaw: head.bone.rotation.y,
        pitch: head.bone.rotation.x,
        gaze: gaze.value.toArray(),
        finger: hand.bone.localToWorld(new V(-0.49 * side, -10.63, 3.07)).toArray(),
        wrist: hand.bone.parent!.getWorldPosition(new V()).toArray(),
        jawOpen: lips.value.x,
        mouthSmile: lips.value.y,
        eyeBlink: lips.value.z,
        brow: brow.value.toArray(),
        hairSwing: ends.bone.rotation.z,
        hemSwing: train.bone.rotation.z,
      }
    },
  }
}
