import * as THREE from 'three'
import type { ActorGrip } from '../plugins/types'
import type { ArticulationAnchor, PhysicsObject, PhysicsObservation, Vec3 } from '../physics/types'
import { anchorPose } from '../physics/geometry'
import { desk } from '../spatial/desk'

const V = THREE.Vector3
const origin = new V(desk.x, desk.top, desk.z)
const ease = THREE.MathUtils.smoothstep
type Attachment = Omit<ActorGrip, 'weight' | 'phase' | 'closure'>
type Sample = { grip: Attachment; gaze?: THREE.Vector3 }
type Phase = { kind: 'reach' | 'grasp' | 'landed' | 'release'; elapsed: number } | { kind: 'idle' }
export type Manipulation = ReturnType<typeof manipulation>

/** The presentation has one clock. The tool stays put while reaching and after
 * landing. Only the middle phase advances the actual ECS / physics driver. */
export function manipulation(
  targetId: string,
  part: string,
  sample: () => Sample,
  advance: (dt: number, elapsed: number) => boolean,
  start = performance.now(),
) {
  const setup = sample().grip
  const travel =
    setup.stance === 'front' ? THREE.MathUtils.clamp((setup.position.x - desk.x + 1) * 360, 90, 660) : 0
  const arrive = 970 + travel
  let phase: Phase = { kind: 'reach', elapsed: 0 }
  let previous = start
  const get = () => {
    if (phase.kind === 'idle') return
    const { kind, elapsed } = phase
    const weight =
      kind === 'reach'
        ? ease(elapsed, 0, arrive)
        : kind === 'release'
          ? 1 - ease(elapsed, 185, arrive + 20)
          : 1
    const closure =
      kind === 'reach'
        ? ease(elapsed, arrive - 50, arrive + 150)
        : kind === 'release'
          ? 1 - ease(elapsed, 0, 205)
          : 1
    return { phase: kind === 'landed' ? ('grasp' as const) : kind, weight, closure, ...sample().grip }
  }
  return {
    targetId,
    part,
    grip: get,
    target() {
      if (phase.kind === 'idle') return
      const point = sample()
      return point.gaze ?? point.grip.position
    },
    step(now: number) {
      if (phase.kind === 'idle') return false
      // A tab returning from suspension must see contact before displacement.
      const dt = THREE.MathUtils.clamp(now - previous, 0, 100)
      previous = Math.max(now, previous)
      phase.elapsed += dt
      if (phase.kind === 'reach') {
        if (phase.elapsed >= arrive + 170) phase = { kind: 'grasp', elapsed: 0 }
      } else if (phase.kind === 'grasp') {
        if (!advance(dt, phase.elapsed)) phase = { kind: 'landed', elapsed: 0 }
      } else if (phase.kind === 'landed') {
        if (phase.elapsed >= 235) phase = { kind: 'release', elapsed: 0 }
      } else if (phase.elapsed >= arrive + 20) phase = { kind: 'idle' }
      return phase.kind !== 'idle'
    },
    cancel() {
      phase = { kind: 'idle' }
    },
  }
}

/** The mounted group includes both ECS rotation and the widget scale. The
 * anchor is already in metres at final size, relative to the model foot. */
export function carriedGrip(
  group: THREE.Group,
  foot: THREE.Vector3,
  anchor: ArticulationAnchor,
  obstacle?: PhysicsObject,
): Attachment {
  const objectCenter = group.localToWorld(foot.clone())
  const rotation = group.getWorldQuaternion(new THREE.Quaternion())
  const direction = (axis: Vec3) => new V(...axis).normalize().applyQuaternion(rotation)
  return {
    position: new V(...anchor.position).applyQuaternion(rotation).add(objectCenter),
    rotation,
    objectCenter,
    anchorId: anchor.id,
    normal: direction(anchor.normal ?? [0, 1, 0]),
    approach: direction(anchor.approach ?? [0, 0, 1]),
    kind: anchor.kind === 'spout' ? 'grasp' : anchor.kind,
    obstacle: obstacle && obstruction(obstacle),
  }
}
function obstruction(object: PhysicsObject) {
  if (!object.size) return
  const size = new V(...object.size)
  const center = new V(...object.position).add(origin)
  center.y += size.y / 2
  return { center, size }
}

export function jointGrip(
  object: PhysicsObject,
  anchor: ArticulationAnchor,
  view: PhysicsObservation,
): Attachment {
  const { position, normal, approach } = anchorPose(object, anchor, view)
  const joint = object.articulation!.joints.find(
    (j) => j.part === anchor.part || j.parts?.includes(anchor.part),
  )
  const rotation = new THREE.Quaternion()
  if (joint?.type === 'revolute')
    rotation.setFromAxisAngle(
      new V(...joint.axis).normalize(),
      THREE.MathUtils.degToRad(view.joints[object.id + '_' + joint.id]),
    )
  return {
    position: new V(...position).add(origin),
    rotation,
    normal: new V(...normal),
    approach: new V(...approach),
    objectCenter: new V(...object.position).add(origin),
    obstacle: obstruction(object),
    anchorId: anchor.id,
    kind: 'handle',
  }
}

/** Position of the slab at the actual gate angle, not a rest-pose bounding box.
 * Only a vertical hinge has an upright line segment in the walking plane. */
export function gateEdge(object: PhysicsObject, gate: string | undefined, view: PhysicsObservation) {
  const joint = object.articulation?.joints.find((j) => j.id === gate)
  if (joint?.type !== 'revolute' || Math.abs(joint.axis[1]) < 1e-6) return
  const slab = object.articulation?.colliders.find((c) => c.part === joint.part)
  if (!slab) return
  const [x, y, z] = slab.center
  const end = (dx: number) => {
    const { position } = anchorPose(
      object,
      { id: joint.id, kind: 'handle', part: joint.part, position: [x + dx, y, z] },
      view,
    )
    return new V(...position).add(origin)
  }
  return { from: end(-slab.size[0] / 2), to: end(slab.size[0] / 2), thickness: slab.size[2] }
}

/** Approach a front-opening cavity horizontally above the shelf, or lower
 * vertically into a pulled-out drawer. Extraction retraces the same path. */
export function carryPath(from: Vec3, to: Vec3, t: number, drawer: boolean): Vec3 {
  const mix = THREE.MathUtils.lerp
  const high = Math.max(from[1], to[1], drawer ? 0.31 : 0.16)
  // Move across first, then into the opening. Avoid cutting through the jamb.
  const x = mix(from[0], to[0], ease(t, 0.14, drawer ? 0.72 : 0.48))
  const clearance = Math.max(from[2], to[2] + 0.28)
  const z = drawer
    ? mix(from[2], to[2], ease(t, 0.18, 0.72))
    : mix(mix(from[2], clearance, ease(t, 0, 0.25)), to[2], ease(t, 0.48, 0.85))
  const lift = mix(from[1], high, ease(t, 0, 0.29))
  const y = mix(lift, to[1], ease(t, drawer ? 0.7 : 0.78, 1))
  return [x, y, z]
}
