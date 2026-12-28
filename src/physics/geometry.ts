import type {
  ArticulationAnchor,
  ArticulationSlot,
  PhysicsObject,
  PhysicsObservation,
  PhysicsScene,
  Vec3,
} from './types'

// Boxes use centre and orthonormal axes; face contact is permitted.
export interface Box {
  center: Vec3
  half: Vec3
  axes: [Vec3, Vec3, Vec3]
}
const EPS = 1e-8
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (v: Vec3): Vec3 => {
  const n = Math.sqrt(dot(v, v))
  if (!Number.isFinite(n) || n < EPS) throw new Error('关节轴无效')
  return mul(v, 1 / n)
}
const rotate = (v: Vec3, axis: Vec3, angle: number): Vec3 =>
  add(
    add(mul(v, Math.cos(angle)), mul(cross(axis, v), Math.sin(angle))),
    mul(axis, dot(axis, v) * (1 - Math.cos(angle))),
  )
const identity = (): [Vec3, Vec3, Vec3] => [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const finiteVec = (v: Vec3 | undefined): v is Vec3 => !!v && v.length === 3 && v.every(Number.isFinite)
const sizeOk = (v: Vec3 | undefined): v is Vec3 => finiteVec(v) && v.every((n) => n > 0)

/** Separating-axis test for AABBs and OBBs, allowing touching surfaces. */
export function boxesOverlap(a: Box, b: Box): boolean {
  return sweptOverlap(a, b, 0)
}

function sweptOverlap(a: Box, b: Box, height: number): boolean {
  const vertical: Vec3 = [0, 1, 0]
  const displacement = sub(b.center, add(a.center, mul(vertical, height / 2)))
  const axes = [
    ...a.axes,
    ...b.axes,
    ...a.axes.flatMap((x) => b.axes.map((y) => cross(x, y))),
    ...a.axes.map((x) => cross(x, vertical)),
    ...b.axes.map((x) => cross(x, vertical)),
  ]
  return axes.every((axis) => {
    const length = Math.sqrt(dot(axis, axis))
    if (length < EPS) return true
    const n = mul(axis, 1 / length)
    const radius = (box: Box) =>
      box.axes.reduce((s, basis, i) => s + box.half[i] * Math.abs(dot(n, basis)), 0)
    return Math.abs(dot(displacement, n)) < radius(a) + radius(b) + (Math.abs(n[1]) * height) / 2 - EPS
  })
}

function pose(
  object: PhysicsObject,
  part: string | undefined,
  observation: PhysicsObservation,
  point: Vec3,
  axes: [Vec3, Vec3, Vec3],
): { point: Vec3; axes: [Vec3, Vec3, Vec3] } {
  let p = point
  let basis = axes
  for (const joint of object.articulation?.joints ?? []) {
    if (!part || (joint.part !== part && !joint.parts?.includes(part))) continue
    const value = observation.joints[`${object.id}_${joint.id}`] ?? joint.initial
    if (!Number.isFinite(value)) throw new Error('关节姿态无效')
    const axis = unit(joint.axis)
    if (joint.type === 'prismatic') p = add(p, mul(axis, value))
    else {
      const pivot = joint.pivot ?? [0, 0, 0]
      const radians = (value * Math.PI) / 180
      p = add(pivot, rotate(sub(p, pivot), axis, radians))
      basis = basis.map((v) => rotate(v, axis, radians)) as [Vec3, Vec3, Vec3]
    }
  }
  return { point: p, axes: basis }
}

export function slotPosition(
  object: PhysicsObject,
  slot: ArticulationSlot,
  observation: PhysicsObservation,
): Vec3 {
  if (!finiteVec(object.position) || !finiteVec(slot.position)) throw new Error('槽位位置无效')
  return add(object.position, pose(object, slot.part, observation, slot.position, identity()).point)
}

/** The output is relative to the table centre, in metres, with Y up.
 * Missing directions default to up and forward; directions rotate with the part. */
export function anchorPose(
  object: PhysicsObject,
  anchor: ArticulationAnchor,
  observation: PhysicsObservation,
) {
  if (!finiteVec(object.position) || !finiteVec(anchor.position)) throw new Error('锚点位置无效')
  const normal = unit(anchor.normal ?? [0, 1, 0])
  const approach = unit(anchor.approach ?? [0, 0, 1])
  const transformed = pose(object, anchor.part, observation, anchor.position, [
    normal,
    approach,
    [0, 0, 1],
  ])
  return {
    position: add(object.position, transformed.point),
    normal: transformed.axes[0],
    approach: transformed.axes[1],
  }
}

function objectBoxes(
  object: PhysicsObject,
  observation: PhysicsObservation,
  position: Vec3,
  useFallback = true,
): Box[] {
  const colliders = object.articulation?.colliders ?? []
  if (colliders.length)
    return colliders.map((collider) => {
      if (
        !finiteVec(collider.center) ||
        !sizeOk(collider.size) ||
        (collider.rotation && !finiteVec(collider.rotation))
      )
        throw new Error(`物件 ${object.id} 的碰撞体无效`)
      const rotation = collider.rotation ?? [0, 0, 0]
      // Euler XYZ: X is applied last, matching GLB/three.js Euler XYZ.
      const axes = identity().map((v) =>
        rotate(
          rotate(rotate(v, [0, 0, 1], rotation[2]), [0, 1, 0], rotation[1]),
          [1, 0, 0],
          rotation[0],
        ),
      ) as [Vec3, Vec3, Vec3]
      const transformed = pose(object, collider.part, observation, collider.center, axes)
      return {
        center: add(position, transformed.point),
        half: mul(collider.size, 0.5),
        axes: transformed.axes,
      }
    })
  if (!useFallback) return []
  if (!sizeOk(object.size)) throw new Error(`物件 ${object.id} 的尺寸无效`)
  return [
    {
      center: add(position, [0, object.size[1] / 2, 0]),
      half: mul(object.size, 0.5),
      axes: identity(),
    },
  ]
}

function currentPosition(
  scene: PhysicsScene,
  observation: PhysicsObservation,
  object: PhysicsObject,
): Vec3 {
  for (const container of scene.objects)
    for (const slot of container.articulation?.slots ?? []) {
      const key = `${container.id}_${slot.id}`
      if (observation.slots[key] === object.id) {
        const height = observation.heights[key] ?? 0
        if (!Number.isFinite(height)) throw new Error('物件高度无效')
        return add(slotPosition(container, slot, observation), [0, height, 0])
      }
    }
  if (!finiteVec(object.position)) throw new Error(`物件 ${object.id} 的位置无效`)
  return object.position
}

/** Check a placement at the slot's current pose; ownership and joint gates are checked by the solver. */
export function assertPlacement(
  scene: PhysicsScene,
  observation: PhysicsObservation,
  id: string,
  slot: string,
  item: string,
  height = 0,
): void {
  if (!Number.isFinite(height) || height < 0) throw new Error('下落高度无效')
  const container = scene.objects.find((object) => object.id === id)
  const target = container?.articulation?.slots.find((s) => s.id === slot)
  const placed = scene.objects.find((object) => object.id === item)
  if (!container || !target || !placed || container === placed) throw new Error('物件或槽位不存在')
  if (!sizeOk(target.size) || !sizeOk(placed.size)) throw new Error('槽位或物件尺寸无效')
  const slotPose = pose(container, target.part, observation, target.position, identity())
  const position = add(container.position, slotPose.point)
  const slotCenter = add(position, mul(slotPose.axes[1], target.size[1] / 2))
  const candidate = objectBoxes(placed, observation, position)
  const itemBounds: Box = {
    center: add(position, [0, placed.size[1] / 2, 0]),
    half: mul(placed.size, 0.5),
    axes: identity(),
  }
  for (const shape of [itemBounds, ...candidate])
    for (let i = 0; i < 3; i++) {
      const axis = slotPose.axes[i]
      const extent = shape.axes.reduce(
        (sum, basis, j) => sum + shape.half[j] * Math.abs(dot(axis, basis)),
        0,
      )
      if (Math.abs(dot(sub(shape.center, slotCenter), axis)) + extent > target.size[i] / 2 + EPS)
        throw new Error('物件超出槽位边界')
    }
  for (const object of scene.objects) {
    if (
      object === placed ||
      (object !== container && !object.size && !object.articulation?.colliders?.length)
    )
      continue
    const otherPosition = currentPosition(scene, observation, object)
    const others = objectBoxes(object, observation, otherPosition, object !== container)
    if (candidate.some((a) => others.some((b) => sweptOverlap(a, b, height))))
      throw new Error(`放置会与物件 ${object.id} 发生碰撞`)
  }
}
