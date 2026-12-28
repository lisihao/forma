import * as THREE from 'three'
import type { ActorGrip } from './types'
import { desk } from '../spatial/desk'

const vec = () => new THREE.Vector3()
const quat = () => new THREE.Quaternion()
const finite = (v: THREE.Vector3 | undefined) => !!v && [v.x, v.y, v.z].every(Number.isFinite)
export function validGrip(g: ActorGrip | undefined): g is ActorGrip {
  return (
    !!g &&
    g.position instanceof THREE.Vector3 &&
    finite(g.position) &&
    g.normal instanceof THREE.Vector3 &&
    finite(g.normal) &&
    g.approach instanceof THREE.Vector3 &&
    finite(g.approach) &&
    Number.isFinite(g.weight) &&
    Number.isFinite(g.closure) &&
    g.rotation instanceof THREE.Quaternion &&
    [g.rotation.x, g.rotation.y, g.rotation.z, g.rotation.w].every(Number.isFinite)
  )
}

/** Solve two rigid links in world space, choosing the bend nearest the pole. */
export function twoBonePoints(
  start: THREE.Vector3,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  upper: number,
  lower: number,
) {
  const axis = target.clone().sub(start)
  const distance = axis.length()
  if (distance < 1e-8 || upper < 1e-8 || lower < 1e-8) return undefined
  axis.multiplyScalar(1 / distance)
  const reach = THREE.MathUtils.clamp(distance, Math.abs(upper - lower) + 1e-6, upper + lower - 1e-6)
  const along = (upper * upper - lower * lower + reach * reach) / (2 * reach)
  const bend = pole.clone().addScaledVector(axis, -pole.dot(axis))
  if (bend.lengthSq() < 1e-8)
    bend.crossVectors(
      axis,
      Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0),
    )
  bend.normalize().multiplyScalar(Math.sqrt(Math.max(0, upper * upper - along * along)))
  return {
    elbow: start.clone().addScaledVector(axis, along).add(bend),
    wrist: start.clone().addScaledVector(axis, reach),
    reachable: distance <= upper + lower && distance >= Math.abs(upper - lower),
  }
}

function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3, weight: number) {
  bone.updateWorldMatrix(true, true)
  const origin = bone.getWorldPosition(vec())
  const current = child.getWorldPosition(vec()).sub(origin).normalize()
  const desired = target.clone().sub(origin).normalize()
  if (current.lengthSq() < 0.5 || desired.lengthSq() < 0.5) return
  const world = quat().setFromUnitVectors(current, desired).multiply(bone.getWorldQuaternion(quat()))
  const local = bone.parent!.getWorldQuaternion(quat()).invert().multiply(world)
  bone.quaternion.slerp(local, weight)
  bone.updateWorldMatrix(true, true)
}

// At a fixed wrist the elbow can swivel on a circle around the
// shoulder-to-wrist axis. Choose the arc where the forearm can meet the
// measured palm direction without exceeding the bend budget. This leaves
// the contact and both link lengths untouched.
function swivel(
  shoulder: THREE.Vector3,
  elbow: THREE.Vector3,
  wrist: THREE.Vector3,
  forward: THREE.Vector3,
  limit: number,
) {
  const axis = wrist.clone().sub(shoulder).normalize()
  const center = shoulder.clone().addScaledVector(axis, elbow.clone().sub(shoulder).dot(axis))
  const radius = elbow.distanceTo(center)
  const length = elbow.distanceTo(wrist)
  const closest = forward.clone().projectOnPlane(axis).negate()
  const span = closest.length() * radius
  if (span < 1e-8) return
  closest.normalize()
  const preferred = elbow.clone().sub(center).normalize()
  const angle = Math.atan2(vec().crossVectors(closest, preferred).dot(axis), closest.dot(preferred))
  const threshold = (Math.cos(limit) * length - wrist.clone().sub(center).dot(forward)) / span
  const arc = Math.acos(THREE.MathUtils.clamp(threshold, -1, 1))
  elbow
    .copy(center)
    .addScaledVector(closest.applyAxisAngle(axis, THREE.MathUtils.clamp(angle, -arc, arc)), radius)
}

/** Apply to real bones; palmLocal is measured in the hand bone's coordinates. */
export function solveGrip(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  hand: THREE.Object3D,
  palmLocal: THREE.Vector3,
  grip: ActorGrip,
  pole: THREE.Vector3,
  palmAxis = new THREE.Vector3(0, 0, 1),
  spreadAxis?: THREE.Vector3,
  fingerAxis = new THREE.Vector3(0, -1, 0),
  wristControl?: { forward: THREE.Vector3; limit: number },
) {
  if (!validGrip(grip)) return false
  const weight = THREE.MathUtils.clamp(grip.weight, 0, 1)
  if (!weight) return false
  upper.updateWorldMatrix(true, true)
  // Rotate the hand with the manipulated object and turn its palm toward the surface.
  const baseWorld = hand.getWorldQuaternion(quat())
  const rotated = grip.rotation.clone().normalize().multiply(baseWorld)
  const normal = grip.normal.clone().normalize()
  if (normal.lengthSq() > 0.5) {
    const palmNormal = palmAxis.clone().normalize().applyQuaternion(rotated)
    const facing =
      grip.kind === 'grasp' || grip.kind === 'carry'
        ? new THREE.Vector3(0, -1, 0)
        : normal.clone().negate()
    rotated.premultiply(quat().setFromUnitVectors(palmNormal, facing))
    if (grip.kind === 'handle' && spreadAxis) {
      // A handle runs along its local Y axis. The knuckles are distributed
      // across the rod; the fingers curl around it, not along its length.
      const rod = (grip.anchorId === 'pull' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
        .applyQuaternion(grip.rotation)
        .normalize()
      rod.addScaledVector(facing, -rod.dot(facing)).normalize()
      const spread = spreadAxis.clone().normalize().applyQuaternion(rotated)
      if (rod.lengthSq() > 0.5) {
        const angle = Math.atan2(
          new THREE.Vector3().crossVectors(spread, rod).dot(facing),
          spread.dot(rod),
        )
        rotated.premultiply(quat().setFromAxisAngle(facing, angle))
      }
    } else {
      const tangent =
        grip.kind === 'grasp' || grip.kind === 'carry'
          ? normal.clone().negate().setY(0).normalize()
          : new THREE.Vector3().crossVectors(normal, grip.approach).normalize()
      if (tangent.lengthSq() < 0.5 && grip.kind === 'handle') tangent.set(0, -1, 0)
      if (tangent.lengthSq() > 0.5) {
        if (grip.anchorId !== 'point' && tangent.y > 0) tangent.negate()
        const finger = fingerAxis.clone().normalize().applyQuaternion(rotated)
        const angle = Math.atan2(
          new THREE.Vector3().crossVectors(finger, tangent).dot(facing),
          finger.dot(tangent),
        )
        rotated.premultiply(quat().setFromAxisAngle(facing, angle))
      }
    }
  }
  const relaxed = hand.quaternion.clone()
  const local = hand.parent!.getWorldQuaternion(quat()).invert().multiply(rotated)
  hand.quaternion.slerp(local, weight)
  hand.updateWorldMatrix(true, true)
  const palmOffset = hand.localToWorld(palmLocal.clone()).sub(hand.getWorldPosition(vec()))
  const target = grip.position.clone().sub(palmOffset)
  const shoulder = upper.getWorldPosition(vec()),
    elbow = lower.getWorldPosition(vec()),
    wrist = hand.getWorldPosition(vec())
  const solved = twoBonePoints(
    shoulder,
    target,
    pole,
    shoulder.distanceTo(elbow),
    elbow.distanceTo(wrist),
  )
  if (!solved) return false
  if (wristControl) {
    const forward = wristControl.forward.clone().normalize().applyQuaternion(rotated)
    swivel(shoulder, solved.elbow, solved.wrist, forward, wristControl.limit * 0.87)
  }
  aim(upper, lower, solved.elbow, weight)
  aim(lower, hand, solved.wrist, weight)
  if (wristControl) {
    // Transfer pronation to the sleeve, around the real forearm axis. The
    // projected twist changes neither the wrist location nor the elbow pole.
    const axis = hand.getWorldPosition(vec()).sub(lower.getWorldPosition(vec())).normalize()
    const rest = lower.getWorldQuaternion(quat()).multiply(relaxed)
    const delta = rotated.clone().multiply(rest.invert())
    const twist = 2 * Math.atan2(axis.dot(vec().set(delta.x, delta.y, delta.z)), delta.w)
    const roll = THREE.MathUtils.clamp(Math.atan2(Math.sin(twist), Math.cos(twist)), -1.65, 1.65)
    const world = quat()
      .setFromAxisAngle(axis, roll * weight * 0.78)
      .multiply(lower.getWorldQuaternion(quat()))
    lower.quaternion.copy(lower.parent!.getWorldQuaternion(quat()).invert().multiply(world))
    lower.updateWorldMatrix(true, true)
    hand.quaternion.copy(relaxed)
  }
  // Parent rotations change the hand's world orientation; restore desired world pose.
  const adjusted = hand.parent!.getWorldQuaternion(quat()).invert().multiply(rotated)
  hand.quaternion.slerp(adjusted, weight)
  hand.updateWorldMatrix(true, true)
  if (wristControl && !limitWristBend(lower, hand, wristControl)) return false
  return solved.reachable
}

/** Final safeguard for partial reaches, pointing and infeasible targets.
 * Return false when the requested orientation had to yield to the wrist. */
export function limitWristBend(
  lower: THREE.Object3D,
  hand: THREE.Object3D,
  wristControl: { forward: THREE.Vector3; limit: number },
) {
  const axis = hand.getWorldPosition(vec()).sub(lower.getWorldPosition(vec())).normalize()
  const world = hand.getWorldQuaternion(quat())
  const forward = wristControl.forward.clone().normalize().applyQuaternion(world)
  const bend = axis.angleTo(forward)
  if (bend > wristControl.limit) {
    const correction = quat().setFromUnitVectors(forward, axis)
    world.premultiply(quat().slerp(correction, 1 - wristControl.limit / bend))
    hand.quaternion.copy(hand.parent!.getWorldQuaternion(quat()).invert().multiply(world))
    hand.updateWorldMatrix(true, true)
    return false
  }
  return true
}

/** A small horizontal step only when the wrist would be beyond comfortable reach. */
export function gripStep(base: THREE.Vector3, shoulder: THREE.Vector3, grip: ActorGrip, reach = 0.43) {
  if (!validGrip(grip) || !finite(base) || !finite(shoulder)) return new THREE.Vector3()
  const delta = grip.position.clone().sub(shoulder)
  const vertical = Math.abs(delta.y)
  const horizontal = Math.hypot(delta.x, delta.z)
  const allowed = Math.sqrt(Math.max(0.04, reach * reach - vertical * vertical))
  const distance = Math.max(0, horizontal - allowed)
  if (!horizontal || !Number.isFinite(distance)) return new THREE.Vector3()
  const step = new THREE.Vector3(
    (delta.x / horizontal) * distance,
    0,
    (delta.z / horizontal) * distance,
  )
  if (grip.stance === 'front') {
    // Put the shoulder near the object, leaving space on the handle's outward side.
    const n = grip.normal.clone().setY(0).normalize()
    const clearance = grip.anchorId === 'door' ? 0.29 : 0.05
    step.x = delta.x + n.x * clearance - (grip.anchorId === 'pull' ? 0.12 : 0)
    step.z = delta.z + n.z * clearance
  }
  const obstacle = grip.obstacle
  if (grip.stance !== 'front' && obstacle && finite(obstacle.center) && finite(obstacle.size)) {
    // Keep the torso on its starting side of the padded obstacle; this also
    // prevents a straight transition from passing through the volume.
    const minX = obstacle.center.x - Math.abs(obstacle.size.x) / 2 - 0.23
    const maxX = obstacle.center.x + Math.abs(obstacle.size.x) / 2 + 0.23
    const minZ = obstacle.center.z - Math.abs(obstacle.size.z) / 2 - 0.23
    const maxZ = obstacle.center.z + Math.abs(obstacle.size.z) / 2 + 0.15
    const end = base.clone().add(step)
    if (
      base.x <= minX &&
      end.x > minX &&
      Math.max(base.z, end.z) >= minZ &&
      Math.min(base.z, end.z) <= maxZ
    )
      step.x = minX - base.x
    else if (
      base.x >= maxX &&
      end.x < maxX &&
      Math.max(base.z, end.z) >= minZ &&
      Math.min(base.z, end.z) <= maxZ
    )
      step.x = maxX - base.x
    if (
      base.z <= minZ &&
      end.z > minZ &&
      Math.max(base.x, end.x) >= minX &&
      Math.min(base.x, end.x) <= maxX
    )
      step.z = minZ - base.z
    else if (
      base.z >= maxZ &&
      end.z < maxZ &&
      Math.max(base.x, end.x) >= minX &&
      Math.min(base.x, end.x) <= maxX
    )
      step.z = maxZ - base.z
  }
  if (grip.stance === 'front') {
    const obstacleFront =
      obstacle && finite(obstacle.center) && finite(obstacle.size)
        ? obstacle.center.z + Math.abs(obstacle.size.z) / 2 + 0.15
        : -Infinity
    // While traversing the worktop, also leave room for the carried vessel
    // between the torso and the shelf. The shelf alone is not a safe limit.
    const carriedFront =
      grip.kind === 'carry'
        ? grip.position.z + 0.28
        : grip.anchorId === 'pull'
          ? grip.position.z + 0.17
          : -Infinity
    step.z = Math.max(step.z, Math.max(desk.z + 0.34, obstacleFront, carriedFront) - base.z)
  }
  if (
    grip.stance === 'front' &&
    grip.door &&
    finite(grip.door.from) &&
    finite(grip.door.to) &&
    Number.isFinite(grip.door.thickness)
  ) {
    // Keep the torso and skirt on the oven's right side of the actual open door.
    const from = grip.door.from,
      to = grip.door.to
    const dx = to.x - from.x,
      dz = to.z - from.z,
      length = Math.hypot(dx, dz)
    if (length > 1e-6) {
      const nx = dz / length,
        nz = -dx / length
      const sign = nx < 0 ? -1 : 1
      const end = base.clone().add(step)
      const along = ((end.x - from.x) * dx + (end.z - from.z) * dz) / length
      const distance = ((end.x - from.x) * nx + (end.z - from.z) * nz) * sign
      const padding = 0.29 + Math.max(0, grip.door.thickness) / 2
      if (along >= -padding && along <= length + padding && distance < padding) {
        step.x += nx * sign * (padding - distance)
        step.z += nz * sign * (padding - distance)
      }
    }
  }
  if (grip.stance === 'rear') step.z = Math.min(step.z, desk.z - 0.49 - base.z)
  const weight = THREE.MathUtils.clamp(grip.weight, 0, 1)
  if (grip.stance === 'front' && Math.abs(step.x) > 0.15) {
    // Retreat in front of the open door before travelling across its sweep.
    const doorEnd =
      grip.door && finite(grip.door.from) && finite(grip.door.to)
        ? Math.max(grip.door.from.z, grip.door.to.z) + 0.27
        : -Infinity
    const safeZ = Math.max(base.z, desk.z + 0.9, base.z + step.z, doorEnd)
    const retreat = THREE.MathUtils.smoothstep(weight, 0, 0.25)
    const across = THREE.MathUtils.smoothstep(weight, 0.25, 0.75)
    const approach = THREE.MathUtils.smoothstep(weight, 0.75, 1)
    return new THREE.Vector3(
      step.x * across,
      0,
      (safeZ - base.z) * retreat + (base.z + step.z - safeZ) * approach,
    )
  }
  return step.multiplyScalar(weight)
}
