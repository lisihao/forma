import type { FloorBlock, SetDesign } from './solid'

export type MapArea = Pick<SetDesign, 'blocks' | 'bounds'>
export type XZ = { x: number; z: number }
type Block = { x: number; z: number; hx: number; hz: number; c: number; s: number }
type Map = { blocks: Block[]; x0: number; x1: number; z0: number; z1: number; radius: number }
type Hit = { t: number; x: number; z: number }
const EPS = 1e-9
const finite = (v: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100000
function point(p: XZ) {
  if (!p || !finite(p.x) || !finite(p.z)) throw new Error('Invalid navigation point')
}
function prepare(area: MapArea, radius: number): Map {
  if (
    !area ||
    !area.bounds ||
    !Array.isArray(area.blocks) ||
    area.blocks.length > 256 ||
    !finite(radius) ||
    radius < 0 ||
    radius > 10
  )
    throw new Error('Invalid navigation area or radius')
  const { x0, x1, z0, z1 } = area.bounds
  if (![x0, x1, z0, z1].every(finite) || x1 <= x0 || z1 <= z0 || x1 - x0 > 1000 || z1 - z0 > 1000)
    throw new Error('Invalid navigation bounds')
  const blocks = area.blocks.map((b: FloorBlock) => {
    if (!b || ![b.x, b.z, b.w, b.d, b.yaw ?? 0].every(finite) || b.w <= 0 || b.d <= 0)
      throw new Error('Invalid navigation block')
    const yaw = b.yaw ?? 0
    return { x: b.x, z: b.z, hx: b.w / 2, hz: b.d / 2, c: Math.cos(yaw), s: Math.sin(yaw) }
  })
  return { blocks, x0: x0 + radius, x1: x1 - radius, z0: z0 + radius, z1: z1 - radius, radius }
}
function local(b: Block, p: XZ): XZ {
  const x = p.x - b.x,
    z = p.z - b.z
  return { x: b.c * x - b.s * z, z: b.s * x + b.c * z }
}
function free(m: Map, p: XZ): boolean {
  if (p.x < m.x0 - EPS || p.x > m.x1 + EPS || p.z < m.z0 - EPS || p.z > m.z1 + EPS) return false
  for (const b of m.blocks) {
    const q = local(b, p),
      dx = Math.abs(q.x) - b.hx,
      dz = Math.abs(q.z) - b.hz
    if (dx < -EPS && dz < -EPS) return false
    if (m.radius > 0 && Math.hypot(Math.max(0, dx), Math.max(0, dz)) < m.radius - EPS) return false
  }
  return true
}
export function walkable(area: MapArea, p: XZ, radius = 0.2): boolean {
  point(p)
  return free(prepare(area, radius), p)
}

/** Earliest entering intersection with an axis-aligned rectangle. */
function boxHit(p: XZ, v: XZ, x0: number, x1: number, z0: number, z1: number): Hit | undefined {
  let enter = -Infinity,
    exit = Infinity,
    nx = 0,
    nz = 0
  for (const [pos, delta, lo, hi, axis] of [
    [p.x, v.x, x0, x1, 0],
    [p.z, v.z, z0, z1, 1],
  ] as const) {
    // A path parallel to and exactly on a face only touches the rectangle.
    if (Math.abs(delta) < EPS) {
      if (pos <= lo + EPS || pos >= hi - EPS) return
      continue
    }
    let a = (lo - pos) / delta,
      b = (hi - pos) / delta,
      normal = -1
    if (a > b) {
      ;[a, b] = [b, a]
      normal = 1
    }
    if (a > enter) {
      enter = a
      nx = axis === 0 ? normal : 0
      nz = axis === 1 ? normal : 0
    }
    exit = Math.min(exit, b)
    if (enter > exit + EPS) return
  }
  if (enter < -EPS || enter > 1 + EPS || exit < 0 || nx * v.x + nz * v.z >= -EPS) return
  return { t: Math.max(0, enter), x: nx, z: nz }
}
function circleHit(p: XZ, v: XZ, x: number, z: number, r: number): Hit | undefined {
  if (r === 0) return
  const dx = p.x - x,
    dz = p.z - z,
    a = v.x * v.x + v.z * v.z,
    b = dx * v.x + dz * v.z,
    c = dx * dx + dz * dz - r * r
  if (a < EPS) return
  const disc = b * b - a * c
  if (disc < 0) return
  const t = (-b - Math.sqrt(disc)) / a
  if (t < -EPS || t > 1 + EPS) return
  const nx = (dx + v.x * t) / r,
    nz = (dz + v.z * t) / r
  if (nx * v.x + nz * v.z >= -EPS) return
  return { t: Math.max(0, t), x: nx, z: nz }
}
function firstHit(m: Map, p: XZ, v: XZ): Hit | undefined {
  let best: Hit | undefined
  const add = (hit: Hit | undefined) => {
    if (hit && (!best || hit.t < best.t)) best = hit
  }
  if (v.x < -EPS && p.x + v.x < m.x0) add({ t: Math.max(0, (m.x0 - p.x) / v.x), x: 1, z: 0 })
  if (v.x > EPS && p.x + v.x > m.x1) add({ t: Math.max(0, (m.x1 - p.x) / v.x), x: -1, z: 0 })
  if (v.z < -EPS && p.z + v.z < m.z0) add({ t: Math.max(0, (m.z0 - p.z) / v.z), x: 0, z: 1 })
  if (v.z > EPS && p.z + v.z > m.z1) add({ t: Math.max(0, (m.z1 - p.z) / v.z), x: 0, z: -1 })
  for (const b of m.blocks) {
    const q = local(b, p),
      dv = { x: b.c * v.x - b.s * v.z, z: b.s * v.x + b.c * v.z },
      r = m.radius
    const candidates = [
      boxHit(q, dv, -b.hx - r, b.hx + r, -b.hz, b.hz),
      boxHit(q, dv, -b.hx, b.hx, -b.hz - r, b.hz + r),
    ]
    if (r > 0)
      for (const x of [-b.hx, b.hx])
        for (const z of [-b.hz, b.hz]) candidates.push(circleHit(q, dv, x, z, r))
    for (const h of candidates)
      if (h) add({ t: h.t, x: b.c * h.x + b.s * h.z, z: -b.s * h.x + b.c * h.z })
  }
  return best
}
function clear(m: Map, a: XZ, b: XZ): boolean {
  if (!free(m, a) || !free(m, b)) return false
  return !firstHit(m, a, { x: b.x - a.x, z: b.z - a.z })
}
export function walk(area: MapArea, p: XZ, delta: XZ, radius = 0.2): XZ {
  point(p)
  point(delta)
  const m = prepare(area, radius)
  if (!free(m, p)) return { ...p }
  let at = { ...p },
    v = { ...delta }
  for (let i = 0; i < 4 && Math.hypot(v.x, v.z) > EPS; i++) {
    const h = firstHit(m, at, v)
    if (!h) {
      at = { x: at.x + v.x, z: at.z + v.z }
      break
    }
    const t = Math.max(0, h.t - 1e-7 / Math.max(1, Math.hypot(v.x, v.z)))
    at = { x: at.x + v.x * t, z: at.z + v.z * t }
    const left = { x: v.x * (1 - h.t), z: v.z * (1 - h.t) },
      dot = left.x * h.x + left.z * h.z
    v = { x: left.x - Math.min(0, dot) * h.x, z: left.z - Math.min(0, dot) * h.z }
  }
  return at
}

type Node = { id: number; f: number }
class Heap {
  private a: Node[] = []
  push(n: Node) {
    let i = this.a.length
    this.a.push(n)
    while (i) {
      const p = (i - 1) >> 1
      if (this.a[p].f <= n.f) break
      this.a[i] = this.a[p]
      i = p
    }
    this.a[i] = n
  }
  pop(): Node | undefined {
    const a = this.a
    if (!a.length) return
    const top = a[0],
      end = a.pop()!
    if (a.length) {
      let i = 0
      while (i * 2 + 1 < a.length) {
        let c = i * 2 + 1
        if (c + 1 < a.length && a[c + 1].f < a[c].f) c++
        if (a[c].f >= end.f) break
        a[i] = a[c]
        i = c
      }
      a[i] = end
    }
    return top
  }
}
/** Bounded grid search with continuous collision checks; returned points omit the start. */
export function pathTo(area: MapArea, p: XZ, goal: XZ, radius = 0.2): XZ[] {
  point(p)
  point(goal)
  const m = prepare(area, radius)
  if (!free(m, p) || m.x0 > m.x1 || m.z0 > m.z1) return []
  const target = {
    x: Math.max(m.x0, Math.min(m.x1, goal.x)),
    z: Math.max(m.z0, Math.min(m.z1, goal.z)),
  }
  const targetFree = free(m, target)
  if (targetFree && clear(m, p, target))
    return Math.hypot(target.x - p.x, target.z - p.z) < EPS ? [] : [target]
  const step = Math.max(0.15, (m.x1 - m.x0) / 110, (m.z1 - m.z0) / 110)
  const nx = Math.ceil((m.x1 - m.x0) / step) + 1,
    nz = Math.ceil((m.z1 - m.z0) / step) + 1,
    total = nx * nz
  const pos = (id: number): XZ => ({
    x: Math.min(m.x1, m.x0 + (id % nx) * step),
    z: Math.min(m.z1, m.z0 + Math.floor(id / nx) * step),
  })
  const dist = new Float64Array(total)
  dist.fill(Infinity)
  const prev = new Int32Array(total)
  prev.fill(-1)
  const visited = new Uint8Array(total),
    valid = new Int8Array(total)
  const pass = (id: number) => {
    if (!valid[id]) valid[id] = free(m, pos(id)) ? 1 : -1
    return valid[id] === 1
  }
  const heap = new Heap(),
    heuristic = (q: XZ) => (targetFree ? Math.hypot(q.x - target.x, q.z - target.z) : 0)
  const sx = Math.round((p.x - m.x0) / step),
    sz = Math.round((p.z - m.z0) / step)
  for (let z = Math.max(0, sz - 2); z <= Math.min(nz - 1, sz + 2); z++)
    for (let x = Math.max(0, sx - 2); x <= Math.min(nx - 1, sx + 2); x++) {
      const id = z * nx + x,
        q = pos(id)
      if (pass(id) && clear(m, p, q)) {
        dist[id] = Math.hypot(q.x - p.x, q.z - p.z)
        heap.push({ id, f: dist[id] + heuristic(q) })
      }
    }
  let end = -1,
    best = Infinity
  while (true) {
    const node = heap.pop()
    if (!node) break
    const id = node.id
    if (visited[id]) continue
    visited[id] = 1
    const q = pos(id),
      distance = Math.hypot(q.x - target.x, q.z - target.z)
    if (!targetFree && distance < best) {
      best = distance
      end = id
    }
    if (targetFree && distance <= step * 2 && clear(m, q, target)) {
      end = id
      break
    }
    const x = id % nx,
      z = Math.floor(id / nx)
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue
        const xx = x + dx,
          zz = z + dz
        if (xx < 0 || xx >= nx || zz < 0 || zz >= nz) continue
        const next = zz * nx + xx
        if (visited[next] || !pass(next)) continue
        const to = pos(next),
          cost = dist[id] + Math.hypot(to.x - q.x, to.z - q.z)
        if (cost + EPS < dist[next] && clear(m, q, to)) {
          dist[next] = cost
          prev[next] = id
          heap.push({ id: next, f: cost + heuristic(to) })
        }
      }
  }
  if (end < 0) return []
  const raw: XZ[] = []
  for (let i = end; i >= 0; i = prev[i]) raw.push(pos(i))
  raw.reverse()
  if (targetFree) raw.push(target)
  else {
    // Approach an obstructed target from the reachable side without entering it.
    const from = raw.at(-1)!,
      v = { x: target.x - from.x, z: target.z - from.z }
    const hit = firstHit(m, from, v)
    if (hit && hit.t > 0) {
      const t = Math.max(0, hit.t - 1e-7)
      raw.push({ x: from.x + v.x * t, z: from.z + v.z * t })
    }
  }
  const result: XZ[] = []
  let from = p,
    index = 0
  while (index < raw.length) {
    let last = raw.length - 1
    while (last > index && !clear(m, from, raw[last])) last--
    const q = raw[last]
    if (Math.hypot(q.x - from.x, q.z - from.z) > EPS) result.push(q)
    from = q
    index = last + 1
  }
  return result
}
