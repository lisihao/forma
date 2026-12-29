import type { Box, Hit, Obstacle, Point, Ray } from './schema'

// Tolerance in metres for contact tests and in segment fractions for endpoints.
const EPSILON = 1e-10

export function validatePoint(value: Point): void {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !Number.isFinite(value[0]) ||
    !Number.isFinite(value[1]) ||
    !Number.isFinite(value[2])
  ) {
    throw new TypeError('Expected a finite 3D point')
  }
}

export function validateBounds(value: Point): void {
  validatePoint(value)
  if (value.some((n) => n <= 0)) throw new RangeError('Box dimensions must be positive')
}

export function validateBox(box: Box): void {
  if (!box || typeof box !== 'object') throw new TypeError('Expected a box')
  validatePoint(box.center)
  validateBounds(box.bounds)
  if (box.yaw !== undefined && !Number.isFinite(box.yaw)) throw new TypeError('Invalid box yaw')
}

/** Transform a local offset into world metres using a right-handed Y rotation. */
export function localPoint([x, y, z]: Point, yaw: number, dx: number, dy: number, dz: number): Point {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return [x + c * dx + s * dz, y + dy, z - s * dx + c * dz]
}

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function distanceMeters(a: Point, b: Point): number {
  validatePoint(a)
  validatePoint(b)
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** True only for overlapping volume. Face and edge contact are allowed. */
export function intersects(a: Box, b: Box): boolean {
  validateBox(a)
  validateBox(b)
  if (Math.abs(a.center[1] - b.center[1]) >= (a.bounds[1] + b.bounds[1]) / 2 - EPSILON) {
    return false
  }
  const axes = (yaw = 0): [number, number][] => {
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    return [
      [c, -s],
      [s, c],
    ]
  }
  const aa = axes(a.yaw),
    bb = axes(b.yaw)
  const dx = b.center[0] - a.center[0],
    dz = b.center[2] - a.center[2]
  for (const [x, z] of [...aa, ...bb]) {
    const radius = (box: Box, basis: [number, number][]) =>
      (box.bounds[0] / 2) * Math.abs(x * basis[0][0] + z * basis[0][1]) +
      (box.bounds[2] / 2) * Math.abs(x * basis[1][0] + z * basis[1][1])
    if (Math.abs(dx * x + dz * z) >= radius(a, aa) + radius(b, bb) - EPSILON) return false
  }
  return true
}

/** Segment/box slab intersection. An endpoint-only touch and a zero-length segment do not block. */
export function segmentHit(ray: Ray, obstacle: Obstacle): Hit | undefined {
  if (!ray || typeof ray !== 'object') throw new TypeError('Expected a ray')
  validatePoint(ray.from)
  validatePoint(ray.to)
  validateBox(obstacle)
  if (
    typeof obstacle.id !== 'string' ||
    !obstacle.id ||
    typeof obstacle.kind !== 'string' ||
    !obstacle.kind
  ) {
    throw new TypeError('Obstacle requires an id and kind')
  }
  const delta: Point = [ray.to[0] - ray.from[0], ray.to[1] - ray.from[1], ray.to[2] - ray.from[2]]
  if (delta.every((v) => v === 0)) return undefined
  const yaw = obstacle.yaw ?? 0,
    c = Math.cos(yaw),
    s = Math.sin(yaw)
  const x = ray.from[0] - obstacle.center[0],
    z = ray.from[2] - obstacle.center[2]
  // Inverse of Three.js Y rotation, transforming the ray into box-local space.
  const origin: Point = [c * x - s * z, ray.from[1] - obstacle.center[1], s * x + c * z]
  const direction: Point = [c * delta[0] - s * delta[2], delta[1], s * delta[0] + c * delta[2]]
  let enter = -Infinity,
    exit = Infinity
  for (let i = 0; i < 3; i++) {
    const half = obstacle.bounds[i] / 2
    if (Math.abs(direction[i]) < Number.EPSILON) {
      if (origin[i] < -half || origin[i] > half) return undefined
      continue
    }
    const t1 = (-half - origin[i]) / direction[i]
    const t2 = (half - origin[i]) / direction[i]
    enter = Math.max(enter, Math.min(t1, t2))
    exit = Math.min(exit, Math.max(t1, t2))
    if (enter > exit) return undefined
  }
  if (exit <= EPSILON || enter >= 1 - EPSILON) return undefined
  const t = Math.max(0, enter)
  return {
    id: obstacle.id,
    kind: obstacle.kind,
    hitPoint: [ray.from[0] + delta[0] * t, ray.from[1] + delta[1] * t, ray.from[2] + delta[2] * t],
    t,
  }
}
