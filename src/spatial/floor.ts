/** Ground-plane geometry in metres. Rect x/z are the footprint centre; yaw is radians.
 * Inputs are finite, dimensions positive, clearance nonnegative, and coordinates and
 * dimensions at most 1,000,000 m in magnitude. Rooms accept at most 256 obstacles and
 * 512 route points. Touching walls, obstacles or the clearance boundary is allowed.
 * Candidate search is bounded and considers yaw 0 and pi/2; it is not exhaustive.
 */
export type Point = { x: number; z: number }
export type Rect = Point & { w: number; d: number; yaw: number }
export type RoomEnclosure = {
  height: number
  finish?: 'daylight'
  floorColor?: number
  wallColor?: number
  windowWall?: 'left' | 'right' | 'back' | 'none'
  doorwayWall?: 'left' | 'right' | 'back' | 'none'
  rug?: { x: number; z: number; w: number; d: number; color?: number }
}
export type Room = {
  w: number
  d: number
  obstacles: Rect[]
  route: Point[]
  clearance: number
  enclosure?: RoomEnclosure
}
export type Placement = {
  inside: boolean
  overlap: boolean
  blocked: boolean
  gap: number
  fits: boolean
}

const EPS = 1e-9
const LIMIT = 1_000_000
function number(value: unknown, name: string, min = -LIMIT, max = LIMIT): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be a finite number in range`)
}
function dimension(value: unknown, name: string): asserts value is number {
  number(value, name, 0)
  if (value <= 0) throw new Error(`${name} must be positive`)
}
function point(value: Point, name: string): void {
  if (!value || typeof value !== 'object') throw new Error(`${name} must be a point`)
  number(value.x, `${name}.x`)
  number(value.z, `${name}.z`)
}
function rectangle(value: Rect, name: string): void {
  point(value, name)
  dimension(value.w, `${name}.w`)
  dimension(value.d, `${name}.d`)
  if (typeof value.yaw !== 'number' || !Number.isFinite(value.yaw))
    throw new Error(`${name}.yaw must be finite`)
}
function validateRoom(room: Room): void {
  if (!room || typeof room !== 'object') throw new Error('room is required')
  dimension(room.w, 'room.w')
  dimension(room.d, 'room.d')
  number(room.clearance, 'room.clearance', 0)
  if (!Array.isArray(room.obstacles) || room.obstacles.length > 256)
    throw new Error('room.obstacles must be an array of at most 256 rectangles')
  if (!Array.isArray(room.route) || room.route.length > 512)
    throw new Error('room.route must be an array of at most 512 points')
  for (let i = 0; i < room.obstacles.length; i++) rectangle(room.obstacles[i], `room.obstacles[${i}]`)
  for (let i = 0; i < room.route.length; i++) point(room.route[i], `room.route[${i}]`)
}
function uncheckedCorners(r: Rect): Point[] {
  const c = Math.cos(r.yaw),
    s = Math.sin(r.yaw),
    hw = r.w / 2,
    hd = r.d / 2
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([x, z]) => ({ x: r.x + x * c - z * s, z: r.z + x * s + z * c }))
}
export function corners(rect: Rect): Point[] {
  rectangle(rect, 'rect')
  return uncheckedCorners(rect)
}
function contains(r: Rect, p: Point): boolean {
  const c = Math.cos(r.yaw),
    s = Math.sin(r.yaw),
    dx = p.x - r.x,
    dz = p.z - r.z
  return Math.abs(dx * c + dz * s) <= r.w / 2 + EPS && Math.abs(-dx * s + dz * c) <= r.d / 2 + EPS
}
export function hit(rect: Rect, p: Point): boolean {
  rectangle(rect, 'rect')
  point(p, 'point')
  return contains(rect, p)
}
function overlaps(a: Rect, b: Rect): boolean {
  const ca = Math.cos(a.yaw),
    sa = Math.sin(a.yaw),
    cb = Math.cos(b.yaw),
    sb = Math.sin(b.yaw)
  const dx = b.x - a.x,
    dz = b.z - a.z
  for (const [x, z] of [
    [ca, sa],
    [-sa, ca],
    [cb, sb],
    [-sb, cb],
  ]) {
    const ra = (a.w * Math.abs(ca * x + sa * z) + a.d * Math.abs(-sa * x + ca * z)) / 2
    const rb = (b.w * Math.abs(cb * x + sb * z) + b.d * Math.abs(-sb * x + cb * z)) / 2
    if (Math.abs(dx * x + dz * z) >= ra + rb - EPS) return false
  }
  return true
}
function pointSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    length = dx * dx + dz * dz
  if (length === 0) return Math.hypot(p.x - a.x, p.z - a.z)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length))
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz)
}
function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
}
function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  const x = cross(a, b, c),
    y = cross(a, b, d),
    z = cross(c, d, a),
    w = cross(c, d, b)
  if (((x > 0 && y < 0) || (x < 0 && y > 0)) && ((z > 0 && w < 0) || (z < 0 && w > 0))) return true
  return (
    (Math.abs(x) <= EPS && pointSegment(c, a, b) <= EPS) ||
    (Math.abs(y) <= EPS && pointSegment(d, a, b) <= EPS) ||
    (Math.abs(z) <= EPS && pointSegment(a, c, d) <= EPS) ||
    (Math.abs(w) <= EPS && pointSegment(b, c, d) <= EPS)
  )
}
function routeGap(r: Rect, vertices: Point[], route: Point[]): number {
  if (route.length === 0) return Infinity
  if (route.some((p) => contains(r, p))) return 0
  let best = Infinity
  const segments = Math.max(1, route.length - 1)
  for (let i = 0; i < segments; i++) {
    const a = route[i],
      b = route[Math.min(i + 1, route.length - 1)]
    for (let j = 0; j < 4; j++) {
      const c = vertices[j],
        d = vertices[(j + 1) % 4]
      if (intersects(a, b, c, d)) return 0
      best = Math.min(
        best,
        pointSegment(a, c, d),
        pointSegment(b, c, d),
        pointSegment(c, a, b),
        pointSegment(d, a, b),
      )
    }
  }
  return best
}
function assessValidated(room: Room, item: Rect): Placement {
  const vertices = uncheckedCorners(item)
  const inside = vertices.every(
    (p) => p.x >= -EPS && p.x <= room.w + EPS && p.z >= -EPS && p.z <= room.d + EPS,
  )
  const overlap = room.obstacles.some((obstacle) => overlaps(item, obstacle))
  const gap = routeGap(item, vertices, room.route)
  const blocked = gap < room.clearance / 2 - EPS
  return { inside, overlap, blocked, gap, fits: inside && !overlap && !blocked }
}
export function assess(room: Room, item: Rect): Placement {
  validateRoom(room)
  rectangle(item, 'item')
  return assessValidated(room, item)
}

/** Bounded grid plus wall/obstacle-adjacent coordinates. At most 128 returned, nearest preference first. */
export function candidateSpots(room: Room, size: { w: number; d: number }, prefer?: Point): Rect[] {
  validateRoom(room)
  if (!size || typeof size !== 'object') throw new Error('size is required')
  dimension(size.w, 'size.w')
  dimension(size.d, 'size.d')
  if (prefer !== undefined) point(prefer, 'prefer')
  const goal = prefer ?? { x: room.w / 2, z: room.d / 2 }
  const results: Rect[] = []
  for (const yaw of [0, Math.PI / 2]) {
    const ex = (yaw === 0 ? size.w : size.d) / 2,
      ez = (yaw === 0 ? size.d : size.w) / 2
    if (2 * ex > room.w + EPS || 2 * ez > room.d + EPS) continue
    const xs = new Set<number>(),
      zs = new Set<number>()
    const add = (set: Set<number>, value: number, min: number, max: number) => {
      if (value >= min - EPS && value <= max + EPS) set.add(Math.max(min, Math.min(max, value)))
    }
    for (let i = 0; i <= 12; i++) {
      xs.add(ex + ((room.w - 2 * ex) * i) / 12)
      zs.add(ez + ((room.d - 2 * ez) * i) / 12)
    }
    add(xs, goal.x, ex, room.w - ex)
    add(zs, goal.z, ez, room.d - ez)
    // Obstacle bounding boxes provide useful adjacent positions without unbounded search.
    for (const obstacle of room.obstacles.slice(0, 12)) {
      const points = uncheckedCorners(obstacle)
      const left = Math.min(...points.map((p) => p.x)),
        right = Math.max(...points.map((p) => p.x))
      const front = Math.min(...points.map((p) => p.z)),
        back = Math.max(...points.map((p) => p.z))
      add(xs, left - ex, ex, room.w - ex)
      add(xs, right + ex, ex, room.w - ex)
      add(zs, front - ez, ez, room.d - ez)
      add(zs, back + ez, ez, room.d - ez)
    }
    for (const x of xs)
      for (const z of zs) {
        const item = { x, z, w: size.w, d: size.d, yaw }
        if (assessValidated(room, item).fits) results.push(item)
      }
  }
  results.sort(
    (a, b) =>
      Math.hypot(a.x - goal.x, a.z - goal.z) - Math.hypot(b.x - goal.x, b.z - goal.z) ||
      a.yaw - b.yaw ||
      a.x - b.x ||
      a.z - b.z,
  )
  const bothOrientations = results.some((p) => p.yaw === 0) && results.some((p) => p.yaw !== 0)
  if (!bothOrientations) return results.slice(0, 128)
  const counts = [0, 0]
  return results.filter((p) => {
    const index = p.yaw === 0 ? 0 : 1
    return counts[index]++ < 64
  })
}
