import { assess, type Point, type Rect, type Room } from './floor'
import { worldParts } from './footprint'
import type { Actor, Point3 } from './interior'
import { isCushion } from './upholstery'
import { partRect, worldPiece } from './soft-parts'

export type Walk =
  { kind: 'path'; points: Point[]; distance: number } | { kind: 'unknown'; reason: string }
export type SeatTarget = {
  owner: number
  piece: number
  surface: Point3
  front: Point
  yaw: number
  approach: Point[]
}
const STEP = 0.1,
  MAX_CELLS = 200000,
  MAX_VISITS = 30000,
  EPS = 1e-8
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
function check(room: Room, actors: Actor[], radius: number) {
  if (!Number.isFinite(radius) || radius <= 0 || radius > 1)
    throw new Error('radius must be finite and in (0, 1]')
  if (!Array.isArray(actors) || actors.length > 128)
    throw new Error('actors must contain at most 128 entries')
  assess(room, { x: room.w / 2, z: room.d / 2, w: 0.01, d: 0.01, yaw: 0 })
}
function point(p: Point) {
  if (!p || ![p.x, p.z].every(Number.isFinite)) throw new Error('invalid point')
}
function obstacles(room: Room, actors: Actor[]): Rect[] {
  const result = [...room.obstacles]
  for (const actor of actors) {
    if (!actor || !actor.model || !Array.isArray(actor.model.pieces)) throw new Error('invalid actor')
    result.push(...worldParts(actor.model.shape, actor.pose))
    for (const piece of actor.model.pieces)
      if (isCushion(piece)) result.push(partRect(worldPiece(piece, actor.pose)))
  }
  return result
}
function local(p: Point, r: Rect): Point {
  const c = Math.cos(r.yaw),
    s = Math.sin(r.yaw),
    x = p.x - r.x,
    z = p.z - r.z
  return { x: x * c + z * s, z: -x * s + z * c }
}
// Conservative square expansion of rotated boxes: no corner cutting by a circular walker.
function segmentHits(a: Point, b: Point, r: Rect, radius: number): boolean {
  const p = local(a, r),
    q = local(b, r),
    hw = r.w / 2 + radius,
    hd = r.d / 2 + radius
  let lo = 0,
    hi = 1
  for (const [start, delta, half] of [
    [p.x, q.x - p.x, hw],
    [p.z, q.z - p.z, hd],
  ]) {
    if (Math.abs(delta) < 1e-14) {
      if (start <= -half || start >= half) return false
    } else {
      const u = (-half - start) / delta,
        v = (half - start) / delta
      lo = Math.max(lo, Math.min(u, v))
      hi = Math.min(hi, Math.max(u, v))
      if (lo >= hi) return false
    }
  }
  return true
}
function clear(room: Room, obs: Rect[], a: Point, b: Point, r: number): boolean {
  const inside = (p: Point) =>
    p.x >= r - EPS && p.z >= r - EPS && p.x <= room.w - r + EPS && p.z <= room.d - r + EPS
  return inside(a) && inside(b) && !obs.some((o) => segmentHits(a, b, o, r + EPS))
}
type Node = { id: number; f: number; g: number }
class Heap {
  a: Node[] = []
  push(n: Node) {
    const a = this.a
    a.push(n)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p].f <= n.f) break
      a[i] = a[p]
      i = p
    }
    a[i] = n
  }
  pop(): Node | undefined {
    const a = this.a
    if (!a.length) return
    const first = a[0],
      last = a.pop()!
    if (a.length) {
      let i = 0
      while (true) {
        let j = i * 2 + 1
        if (j >= a.length) break
        if (j + 1 < a.length && a[j + 1].f < a[j].f) j++
        if (a[j].f >= last.f) break
        a[i] = a[j]
        i = j
      }
      a[i] = last
    }
    return first
  }
}
function path(room: Room, obs: Rect[], from: Point, to: Point, radius: number): Walk {
  if (!clear(room, obs, from, from, radius))
    return { kind: 'unknown', reason: 'start is blocked or outside the room' }
  if (!clear(room, obs, to, to, radius))
    return { kind: 'unknown', reason: 'destination is blocked or outside the room' }
  if (clear(room, obs, from, to, radius))
    return { kind: 'path', points: [{ ...from }, { ...to }], distance: dist(from, to) }
  const nx = Math.floor((room.w - 2 * radius) / STEP) + 1,
    nz = Math.floor((room.d - 2 * radius) / STEP) + 1
  if (nx <= 0 || nz <= 0 || nx * nz > MAX_CELLS)
    return { kind: 'unknown', reason: 'room exceeds bounded path search' }
  const position = (id: number) => ({
    x: radius + (id % nx) * STEP,
    z: radius + Math.floor(id / nx) * STEP,
  })
  function nearby(p: Point): number[] {
    const x = Math.round((p.x - radius) / STEP),
      z = Math.round((p.z - radius) / STEP),
      ids: number[] = []
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx,
          zz = z + dz
        if (xx >= 0 && zz >= 0 && xx < nx && zz < nz) {
          const id = zz * nx + xx
          if (clear(room, obs, p, position(id), radius)) ids.push(id)
        }
      }
    return ids
  }
  const starts = nearby(from),
    ends = nearby(to),
    endSet = new Set(ends)
  if (!starts.length || !ends.length) return { kind: 'unknown', reason: 'no safe grid connection' }
  const size = nx * nz,
    g = new Float64Array(size)
  g.fill(Infinity)
  const prev = new Int32Array(size)
  prev.fill(-1)
  const heap = new Heap()
  for (const id of starts) {
    const d = dist(from, position(id))
    g[id] = d
    heap.push({ id, g: d, f: d + dist(position(id), to) })
  }
  let visits = 0,
    found = -1
  while (heap.a.length && visits++ < MAX_VISITS) {
    const n = heap.pop()!
    if (n.g !== g[n.id]) continue
    if (endSet.has(n.id)) {
      found = n.id
      break
    }
    const x = n.id % nx,
      z = Math.floor(n.id / nx),
      p = position(n.id)
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue
        const xx = x + dx,
          zz = z + dz
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue
        const id = zz * nx + xx,
          q = position(id),
          d = n.g + dist(p, q)
        if (d + EPS < g[id] && clear(room, obs, p, q, radius)) {
          g[id] = d
          prev[id] = n.id
          heap.push({ id, g: d, f: d + dist(q, to) })
        }
      }
  }
  if (found < 0) return { kind: 'unknown', reason: 'no route found within search bounds' }
  const chain: Point[] = []
  for (let id = found; id >= 0; id = prev[id]) chain.push(position(id))
  chain.reverse()
  const raw = [{ ...from }, ...chain, { ...to }],
    points: Point[] = [raw[0]]
  // Visible shortcuts are checked against the same continuous obstacle geometry.
  let i = 0
  while (i < raw.length - 1) {
    let j = raw.length - 1
    while (j > i + 1 && !clear(room, obs, raw[i], raw[j], radius)) j--
    points.push(raw[j])
    i = j
  }
  return {
    kind: 'path',
    points,
    distance: points.slice(1).reduce((sum, p, i) => sum + dist(points[i], p), 0),
  }
}
export function walk(room: Room, actors: Actor[], from: Point, to: Point, radius = 0.16): Walk {
  check(room, actors, radius)
  point(from)
  point(to)
  return path(room, obstacles(room, actors), from, to, radius)
}
export function standingSpot(
  room: Room,
  actors: Actor[],
  prefer: Point,
  radius = 0.16,
): Point | undefined {
  check(room, actors, radius)
  point(prefer)
  const obs = obstacles(room, actors)
  if (clear(room, obs, prefer, prefer, radius)) return { ...prefer }
  const options: Point[] = []
  for (let x = -30; x <= 30; x++)
    for (let z = -30; z <= 30; z++)
      if (x * x + z * z <= 900) options.push({ x: prefer.x + x * STEP, z: prefer.z + z * STEP })
  options.sort((a, b) => dist(a, prefer) - dist(b, prefer) || a.x - b.x || a.z - b.z)
  return options.find((p) => clear(room, obs, p, p, radius))
}
// Interior seat SDF depresses the top by puff and optional quilting. The
// selected point stays away from rounded edges, where the top is planar.
function seatTop(p: Actor['model']['pieces'][number], x: number, z: number): number {
  const puff = Math.max(0, Math.min(p.puff, Math.min(p.w, p.h, p.d) * 0.33))
  if (!puff) return p.h / 2
  const u = x / (p.w / 2),
    t = z / (p.d / 2),
    sat = (v: number) => Math.max(0, Math.min(1, v))
  let pad = puff * (1 - sat(1 - u * u) * sat(1 - t * t))
  if (p.stitching > 0) {
    const n = Math.min(p.stitching, 32),
      repeat = (v: number, period: number) => v - period * Math.floor(v / period + 0.5)
    const a = repeat(u, 2 / n),
      b = repeat(t, 1),
      d = a * a + b * b
    pad +=
      Math.pow(sat(1 - d * 110), 2) * 0.012 +
      sat(1 - d * 8) * 0.006 +
      Math.pow(sat(1 - Math.abs(a) * 62), 2) * 0.003 +
      Math.pow(sat(1 - Math.abs(b) * 51), 2) * 0.0024
  }
  return p.h / 2 - pad
}
function world(actor: Actor, x: number, z: number): Point {
  const c = Math.cos(actor.pose.yaw),
    s = Math.sin(actor.pose.yaw)
  return { x: actor.pose.x + x * c - z * s, z: actor.pose.z + x * s + z * c }
}
function inRect(p: Point, r: Rect, margin = 0): boolean {
  const q = local(p, r)
  return Math.abs(q.x) <= r.w / 2 + margin && Math.abs(q.z) <= r.d / 2 + margin
}
export function findSeat(
  room: Room,
  actors: Actor[],
  from: Point,
  owner: number,
  radius = 0.16,
): SeatTarget | undefined {
  check(room, actors, radius)
  point(from)
  if (!Number.isInteger(owner)) throw new Error('owner must be an integer')
  const matches = actors.filter((a) => a.owner === owner)
  if (matches.length !== 1) return undefined
  const actor = matches[0],
    obs = obstacles(room, actors)
  const sittingObs = obstacles(
    room,
    actors.filter((a) => a !== actor),
  )
  for (const piece of actor.model.pieces)
    if ((isCushion(piece) && piece.role !== 'seat') || piece.role === 'arm' || piece.role === 'frame')
      sittingObs.push(partRect(worldPiece(piece, actor.pose)))
  if (!clear(room, obs, from, from, radius)) return undefined
  const choices: { target: SeatTarget; distance: number }[] = []
  for (let index = 0; index < actor.model.pieces.length; index++) {
    const p = actor.model.pieces[index]
    if (
      p.role !== 'seat' ||
      p.w < 0.35 ||
      p.d < 0.3 ||
      Math.abs(p.yaw) > 0.2 ||
      Math.abs(p.tilt) > 0.12 ||
      Math.abs(p.roll) > 0.12
    )
      continue
    const top = p.y + (Math.cos(p.tilt) * Math.cos(p.roll) * p.h) / 2
    if (top < 0.28 || top > 0.68) continue
    const centre = world(actor, p.x, p.z)
    const supported = actor.model.pieces.some(
      (base) =>
        base.role === 'base' &&
        base.y + base.h / 2 >= p.y - p.h / 2 - 0.1 &&
        base.y + base.h / 2 <= top &&
        inRect(centre, partRect(worldPiece(base, actor.pose))),
    )
    if (!supported) continue
    const cy = Math.cos(p.yaw),
      sy = Math.sin(p.yaw),
      ct = Math.cos(p.tilt),
      st = Math.sin(p.tilt),
      cr = Math.cos(p.roll),
      sr = Math.sin(p.roll)
    const ux = cy * cr,
      uz = sy * cr,
      vx = -cy * sr * ct - sy * st,
      vz = -sy * sr * ct + cy * st,
      wx = cy * sr * st - sy * ct,
      wz = sy * sr * st + cy * ct
    const seatFront = p.z - (Math.abs(uz) * p.w) / 2 - (Math.abs(wz) * p.d) / 2 + (vz * p.h) / 2
    for (const offset of [0, -0.18, 0.18, -0.3, 0.3]) {
      if (Math.abs(offset) > p.w / 2 - 0.16) continue
      const depth = -p.d / 2 + Math.min(0.2, p.d * 0.35)
      const height = seatTop(p, offset, depth)
      const x = p.x + ux * offset + wx * depth + vx * height,
        z = p.z + uz * offset + wz * depth + vz * height
      const surface2 = world(actor, x, z),
        surfaceY = p.y + cr * ct * height + sr * offset - cr * st * depth
      if (surfaceY < 0.28 || surfaceY > 0.68) continue
      // A person's hips need space around the contact point, not merely a point hit.
      const occupied = actor.model.pieces.some(
        (q) =>
          q !== p &&
          isCushion(q) &&
          q.role !== 'seat' &&
          q.y + q.h / 2 > surfaceY + 0.04 &&
          inRect(surface2, partRect(worldPiece(q, actor.pose)), 0.14),
      )
      if (occupied) continue
      for (const separation of [0.45, 0.5, 0.55, 0.6, 0.7, 0.8]) {
        const front = world(actor, x, Math.min(z - separation, seatFront - radius - 0.025))
        if (
          !clear(room, obs, front, front, radius) ||
          !clear(room, sittingObs, front, surface2, Math.min(radius, 0.12))
        )
          continue
        const route = path(room, obs, from, front, radius)
        if (route.kind !== 'path') continue
        choices.push({
          target: {
            owner,
            piece: index,
            surface: { ...surface2, y: surfaceY },
            front,
            yaw: actor.pose.yaw,
            approach: route.points,
          },
          distance: route.distance,
        })
        break
      }
    }
  }
  choices.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.target.piece - b.target.piece ||
      a.target.front.x - b.target.front.x ||
      a.target.front.z - b.target.front.z,
  )
  return choices[0]?.target
}
