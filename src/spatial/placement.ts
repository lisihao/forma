import { assessShape, worldParts, type Pose, type Shape } from './footprint'
import { corners, type Point, type Rect, type Room } from './floor'

export type Candidate = { pose: Pose; margin: number; travel: number; turn: number }
export type JointItemEvidence = Readonly<{
  id: string
  candidateCount: number
  truncated: boolean
  status: 'no-sampled-candidate' | 'mutually-unconfirmed'
  firstPose?: Readonly<Pose>
}>

/** A bounded search failure, with evidence rather than a claim of impossibility. */
export class JointPlacementError extends Error {
  readonly evidence: readonly JointItemEvidence[]
  constructor(evidence: readonly JointItemEvidence[]) {
    const missing = evidence.filter((item) => item.status === 'no-sampled-candidate').length
    super(
      `搜索预算内未找到整组摆法，未移动任何物件 · ${missing} 件未采到单件候选，${evidence.length - missing} 件有单件候选但整组未确认`,
    )
    this.name = 'JointPlacementError'
    this.evidence = Object.freeze(
      evidence.map((item) =>
        Object.freeze({
          ...item,
          ...(item.firstPose ? { firstPose: Object.freeze({ ...item.firstPose }) } : {}),
        }),
      ),
    )
  }
}
export type Search = {
  step: number
  radius: number
  extra: number
  error: number
  axis: 'x' | 'z' | 'both'
  quarterTurn: boolean
  limit: number
}
export const defaultSearch: Search = {
  step: 0.05,
  radius: 3,
  extra: 0,
  error: 0.01,
  axis: 'both',
  quarterTurn: true,
  limit: 10000,
}
const EPS = 1e-9
function validate(search: Search) {
  if (
    !search ||
    !Number.isFinite(search.step) ||
    search.step <= 0 ||
    !Number.isFinite(search.radius) ||
    search.radius < 0 ||
    !Number.isFinite(search.extra) ||
    search.extra < 0 ||
    !Number.isFinite(search.error) ||
    search.error < 0 ||
    !['x', 'z', 'both'].includes(search.axis) ||
    typeof search.quarterTurn !== 'boolean' ||
    !Number.isInteger(search.limit) ||
    search.limit < 1000 ||
    search.limit > 10000
  )
    throw new Error('invalid search parameters')
}
function bounds(parts: Rect[]) {
  const points = parts.flatMap(corners)
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minZ: Math.min(...points.map((p) => p.z)),
    maxZ: Math.max(...points.map((p) => p.z)),
  }
}
function pointSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    n = dx * dx + dz * dz
  const t = n ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / n)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz)
}
// Independent route check: transform each segment into the rectangle's local frame,
// intersect it with the box using slabs, then measure its distance to the box.
function segmentBox(a: Point, b: Point, r: Rect): number {
  const c = Math.cos(r.yaw),
    s = Math.sin(r.yaw)
  const local = (p: Point) => ({
    x: (p.x - r.x) * c + (p.z - r.z) * s,
    z: -(p.x - r.x) * s + (p.z - r.z) * c,
  })
  const p = local(a),
    q = local(b),
    hx = r.w / 2,
    hz = r.d / 2
  let lo = 0,
    hi = 1
  for (const [start, delta, half] of [
    [p.x, q.x - p.x, hx],
    [p.z, q.z - p.z, hz],
  ]) {
    if (Math.abs(delta) < 1e-15) {
      if (start < -half || start > half) {
        lo = 1
        hi = 0
        break
      }
    } else {
      const u = (-half - start) / delta,
        v = (half - start) / delta
      lo = Math.max(lo, Math.min(u, v))
      hi = Math.min(hi, Math.max(u, v))
    }
  }
  if (lo <= hi) return 0
  const dist = (v: Point) =>
    Math.hypot(Math.max(0, Math.abs(v.x) - hx), Math.max(0, Math.abs(v.z) - hz))
  return Math.min(
    dist(p),
    dist(q),
    ...[
      { x: -hx, z: -hz },
      { x: hx, z: -hz },
      { x: hx, z: hz },
      { x: -hx, z: hz },
    ].map((v) => pointSegment(v, p, q)),
  )
}
// Polygon clipping gives intersection area, so boundary contact remains legal.
function overlap(a: Rect, b: Rect): boolean {
  let poly = corners(a)
  const clip = corners(b)
  for (let i = 0; i < 4 && poly.length; i++) {
    const u = clip[i],
      v = clip[(i + 1) % 4],
      input = poly
    poly = []
    const side = (p: Point) => (v.x - u.x) * (p.z - u.z) - (v.z - u.z) * (p.x - u.x)
    for (let j = 0; j < input.length; j++) {
      const p = input[j],
        q = input[(j + 1) % input.length],
        sp = side(p),
        sq = side(q)
      if (sp >= 0) poly.push(p)
      if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
        const t = sp / (sp - sq)
        poly.push({ x: p.x + t * (q.x - p.x), z: p.z + t * (q.z - p.z) })
      }
    }
  }
  let area = 0
  if (poly.length)
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length],
        o = poly[0]
      area += (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
    }
  return Math.abs(area) / 2 > 1e-12
}
export function verifyPlacement(
  room: Room,
  shape: Shape,
  pose: Pose,
  options: { extra: number; error: number },
): { ok: boolean; reason: string; margin: number } {
  if (
    !options ||
    !Number.isFinite(options.extra) ||
    options.extra < 0 ||
    !Number.isFinite(options.error) ||
    options.error < 0
  )
    throw new Error('invalid verification parameters')
  const parts = worldParts(shape, pose)
  // Validate all room inputs using the public validator; do not use its result.
  assessShape(room, shape, pose)
  let gap = Infinity,
    inside = true,
    collides = false
  for (const part of parts) {
    inside &&= corners(part).every(
      (p) => p.x >= -EPS && p.x <= room.w + EPS && p.z >= -EPS && p.z <= room.d + EPS,
    )
    collides ||= room.obstacles.some((o) => overlap(part, o))
    for (let i = 0; i < room.route.length; i++) {
      if (i === room.route.length - 1 && i > 0) break
      gap = Math.min(
        gap,
        segmentBox(room.route[i], room.route[Math.min(i + 1, room.route.length - 1)], part),
      )
    }
  }
  const margin = gap - room.clearance / 2
  const reason = !inside
    ? 'outside room'
    : collides
      ? 'overlaps obstacle'
      : margin - options.error < options.extra - EPS
        ? 'insufficient route clearance'
        : 'ok'
  return { ok: reason === 'ok', reason, margin }
}
function run(room: Room, shape: Shape, origin: Pose, search: Search, budget: number) {
  worldParts(shape, origin)
  assessShape(room, shape, origin)
  const orientations = search.quarterTurn ? [origin.yaw, origin.yaw + Math.PI / 2] : [origin.yaw]
  const options: { pose: Pose; travel: number; turn: number }[] = []
  const seen = new Set<string>()
  let omitted = false
  function add(x: number, z: number, yaw: number, turn: number) {
    if (
      (search.axis === 'x' && Math.abs(z - origin.z) > EPS) ||
      (search.axis === 'z' && Math.abs(x - origin.x) > EPS)
    )
      return
    const travel = Math.hypot(x - origin.x, z - origin.z)
    if (travel > search.radius + EPS) return
    const key = [x, z, yaw].map((v) => v.toFixed(9)).join('/')
    if (seen.has(key)) return
    if (options.length >= 30000) {
      omitted = true
      return
    }
    seen.add(key)
    options.push({ pose: { x, z, yaw }, travel, turn })
  }
  for (let oi = 0; oi < orientations.length; oi++) {
    const yaw = orientations[oi],
      turn = (oi * Math.PI) / 2
    const b = bounds(worldParts(shape, { x: 0, z: 0, yaw }))
    const xs = [origin.x, -b.minX, room.w - b.maxX],
      zs = [origin.z, -b.minZ, room.d - b.maxZ]
    for (const obstacle of room.obstacles) {
      const ob = bounds([obstacle])
      xs.push(ob.minX - b.maxX, ob.maxX - b.minX)
      zs.push(ob.minZ - b.maxZ, ob.maxZ - b.minZ)
    }
    const clearance = room.clearance / 2 + search.extra + search.error
    // Exact adjacency to horizontal/vertical route segments supports along-wall moves.
    for (let i = 0; i < room.route.length; i++) {
      const a = room.route[i],
        c = room.route[Math.min(i + 1, room.route.length - 1)]
      if (Math.abs(a.x - c.x) < EPS) xs.push(a.x - clearance - b.maxX, a.x + clearance - b.minX)
      if (Math.abs(a.z - c.z) < EPS) zs.push(a.z - clearance - b.maxZ, a.z + clearance - b.minZ)
    }
    // Single-axis adjacency and room corners; pair count remains bounded.
    for (const x of xs) add(x, origin.z, yaw, turn)
    for (const z of zs) add(origin.x, z, yaw, turn)
    if (xs.length > 128 || zs.length > 128) omitted = true
    for (const x of xs.slice(0, 128)) for (const z of zs.slice(0, 128)) add(x, z, yaw, turn)
    const steps = Math.min(Math.ceil(search.radius / search.step), 10000)
    let generated = 0
    outer: for (let ring = 0; ring <= steps; ring++) {
      const emit = (dx: number, dz: number) => {
        add(origin.x + dx * search.step, origin.z + dz * search.step, yaw, turn)
        return ++generated >= 20000
      }
      if (ring === 0) {
        if (emit(0, 0)) {
          omitted = true
          break
        }
        continue
      }
      if (search.axis === 'x') {
        if (emit(-ring, 0) || emit(ring, 0)) {
          omitted = true
          break
        }
      } else if (search.axis === 'z') {
        if (emit(0, -ring) || emit(0, ring)) {
          omitted = true
          break
        }
      } else {
        for (let dx = -ring; dx <= ring; dx++)
          if (emit(dx, -ring) || emit(dx, ring)) {
            omitted = true
            break outer
          }
        for (let dz = -ring + 1; dz < ring; dz++)
          if (emit(-ring, dz) || emit(ring, dz)) {
            omitted = true
            break outer
          }
      }
    }
    if (steps * search.step + EPS < search.radius) omitted = true
  }
  options.sort(
    (a, b) =>
      a.travel - b.travel ||
      a.turn - b.turn ||
      a.pose.x - b.pose.x ||
      a.pose.z - b.pose.z ||
      a.pose.yaw - b.pose.yaw,
  )
  const candidates: Candidate[] = []
  let examined = 0
  for (const option of options) {
    if (examined >= budget) break
    examined++
    const a = assessShape(room, shape, option.pose),
      margin = a.gap - room.clearance / 2
    if (a.inside && !a.overlap && margin - search.error >= search.extra - EPS) {
      const check = verifyPlacement(room, shape, option.pose, search)
      if (check.ok) candidates.push({ ...option, margin: check.margin })
    }
  }
  return { candidates, examined, truncated: omitted || examined < options.length }
}
export function searchPoses(
  room: Room,
  shape: Shape,
  origin: Pose,
  search: Search,
): { candidates: Candidate[]; examined: number; truncated: boolean } {
  validate(search)
  return run(room, shape, origin, search, search.limit)
}
export function jointPlacement(
  room: Room,
  items: { id: string; shape: Shape; prefer: Pose }[],
  search: Search,
):
  | { kind: 'proposal'; poses: Record<string, Pose>; examined: number }
  | { kind: 'unknown'; reason: string; examined: number; evidence: readonly JointItemEvidence[] } {
  validate(search)
  if (
    !Array.isArray(items) ||
    items.length > 4 ||
    items.some((i) => !i || typeof i.id !== 'string' || !i.id) ||
    new Set(items.map((i) => i.id)).size !== items.length
  )
    throw new Error('items must have unique nonempty ids and contain at most 4 entries')
  const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  let examined = 0
  const poses: Record<string, Pose> = Object.create(null)
  const perItem = Math.max(1, Math.floor((search.limit * 0.8) / Math.max(1, sorted.length)))
  const samples = sorted.map((item) => {
    const result = run(room, item.shape, item.prefer, search, perItem)
    examined += result.examined
    return result
  })
  const choices = samples.map((result) => result.candidates)
  function visit(index: number, placed: Rect[]): boolean {
    if (index === sorted.length) return true
    const item = sorted[index]
    for (const candidate of choices[index]) {
      if (examined >= search.limit) return false
      examined++
      const parts = worldParts(item.shape, candidate.pose)
      if (parts.some((p) => placed.some((q) => overlap(p, q)))) continue
      poses[item.id] = candidate.pose
      if (visit(index + 1, [...placed, ...parts])) return true
      delete poses[item.id]
    }
    return false
  }
  if (visit(0, [])) return { kind: 'proposal', poses, examined }
  const evidence = Object.freeze(
    samples.map((sample, index): JointItemEvidence =>
      Object.freeze({
        id: sorted[index].id,
        candidateCount: sample.candidates.length,
        truncated: sample.truncated,
        status: sample.candidates.length ? 'mutually-unconfirmed' : 'no-sampled-candidate',
        ...(sample.candidates[0] ? { firstPose: Object.freeze({ ...sample.candidates[0].pose }) } : {}),
      }),
    ),
  )
  return {
    kind: 'unknown',
    reason: 'bounded search did not find a complete placement',
    examined,
    evidence,
  }
}
