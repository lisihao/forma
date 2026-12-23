import { assess, corners, type Placement, type Point, type Rect, type Room } from './floor'

/** Metres on the x/z ground plane, radians for yaw. Part centres are relative to
 * the shape origin. Missing parts means one centred w-by-d rectangle; explicit
 * parts (1–64) replace that rectangle and may extend beyond the nominal w/d.
 * Numeric and room limits are inherited from floor.ts. Placement search is a
 * bounded local/grid search at the requested yaw and yaw + pi/2, not exhaustive.
 */
export type Shape = { w: number; d: number; parts?: Rect[] }
export type Pose = Point & { yaw: number }

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number }
function validate(shape: Shape, pose: Pose): Rect[] {
  if (!shape || typeof shape !== 'object' || !pose || typeof pose !== 'object')
    throw new Error('shape and pose are required')
  corners({ x: pose.x, z: pose.z, yaw: pose.yaw, w: shape.w, d: shape.d })
  if (shape.parts === undefined) return [{ x: 0, z: 0, w: shape.w, d: shape.d, yaw: 0 }]
  if (!Array.isArray(shape.parts) || shape.parts.length === 0 || shape.parts.length > 64)
    throw new Error('shape.parts must contain 1 to 64 rectangles')
  for (let i = 0; i < shape.parts.length; i++) corners(shape.parts[i])
  return shape.parts
}
function transform(parts: Rect[], pose: Pose): Rect[] {
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw)
  return parts.map((part) => ({
    x: pose.x + part.x * c - part.z * s,
    z: pose.z + part.x * s + part.z * c,
    w: part.w,
    d: part.d,
    yaw: part.yaw + pose.yaw,
  }))
}
export function worldParts(shape: Shape, pose: Pose): Rect[] {
  const parts = transform(validate(shape, pose), pose)
  // Validate transformed positions and combined angles as well as local input.
  for (const part of parts) corners(part)
  return parts
}
export function assessShape(room: Room, shape: Shape, pose: Pose): Placement {
  const parts = worldParts(shape, pose)
  let inside = true,
    overlap = false,
    blocked = false,
    gap = Infinity
  for (const part of parts) {
    const result = assess(room, part)
    inside = inside && result.inside
    overlap = overlap || result.overlap
    blocked = blocked || result.blocked
    gap = Math.min(gap, result.gap)
  }
  return { inside, overlap, blocked, gap, fits: inside && !overlap && !blocked }
}
function bounds(parts: Rect[], yaw: number): Bounds {
  const points = transform(parts, { x: 0, z: 0, yaw }).flatMap(corners)
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minZ: Math.min(...points.map((p) => p.z)),
    maxZ: Math.max(...points.map((p) => p.z)),
  }
}
function clampAxis(value: number, min: number, max: number, extent: number): number {
  const lower = -min,
    upper = extent - max
  return lower > upper ? (lower + upper) / 2 : Math.max(lower, Math.min(upper, value))
}
function clampWith(room: Room, b: Bounds, pose: Pose): Pose {
  return {
    x: clampAxis(pose.x, b.minX, b.maxX, room.w),
    z: clampAxis(pose.z, b.minZ, b.maxZ, room.d),
    yaw: pose.yaw,
  }
}
/** Clamp only against the walls; if a footprint is too long, centre it on that axis. */
export function clampPose(room: Room, shape: Shape, pose: Pose): Pose {
  const parts = validate(shape, pose)
  // Reuse floor's complete room and transformed-part validation.
  assess(room, worldParts(shape, pose)[0])
  return clampWith(room, bounds(parts, pose.yaw), pose)
}
/** Try the preferred pose first, then nearby candidates at the same yaw or +90°. */
export function findPlace(room: Room, shape: Shape, prefer: Pose): Pose | undefined {
  const parts = validate(shape, prefer)
  const first = worldParts(shape, prefer)
  // Validate the room even when no candidate can fit.
  assess(room, first[0])
  const fits = (pose: Pose): boolean => transform(parts, pose).every((part) => assess(room, part).fits)
  if (fits(prefer)) return { ...prefer }
  const orientations = [prefer.yaw, prefer.yaw + Math.PI / 2]
  const options: { pose: Pose; order: number }[] = []
  for (let order = 0; order < orientations.length; order++) {
    const yaw = orientations[order]
    const b = bounds(parts, yaw)
    if (b.maxX - b.minX > room.w + 1e-9 || b.maxZ - b.minZ > room.d + 1e-9) continue
    const centre = clampWith(room, b, { ...prefer, yaw })
    const add = (x: number, z: number) =>
      options.push({ pose: clampWith(room, b, { x, z, yaw }), order })
    add(prefer.x, prefer.z)
    for (const radius of [0.15, 0.3, 0.5, 0.75, 1, 1.5, 2]) {
      for (let i = 0; i < 8; i++)
        add(
          centre.x + radius * Math.cos((i * Math.PI) / 4),
          centre.z + radius * Math.sin((i * Math.PI) / 4),
        )
    }
    for (let x = 0; x <= 8; x++)
      for (let z = 0; z <= 8; z++) {
        add(
          -b.minX + ((room.w - (b.maxX - b.minX)) * x) / 8,
          -b.minZ + ((room.d - (b.maxZ - b.minZ)) * z) / 8,
        )
      }
  }
  options.sort(
    (a, b) =>
      Math.hypot(a.pose.x - prefer.x, a.pose.z - prefer.z) -
        Math.hypot(b.pose.x - prefer.x, b.pose.z - prefer.z) || a.order - b.order,
  )
  const seen = new Set<string>()
  for (const { pose, order } of options) {
    const key = `${order}/${pose.x}/${pose.z}`
    if (seen.has(key)) continue
    seen.add(key)
    if (fits(pose)) return pose
  }
  return undefined
}
