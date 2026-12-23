import { corners, type Point, type Rect, type Room } from './floor'
import type { Pose } from './footprint'
import type { Piece } from './upholstery'

/** Coordinates and dimensions are metres; angles are radians. A negative host is
 * world space. y always denotes the absolute centre height. Projected footprints
 * use yaw-aligned bounding rectangles (an arbitrary rotated box can project as a
 * hexagon). Settling is a centre-hit, box-top approximation, not a physics solver.
 * For ground stacking, supply a Body with id -1, identity pose and world-space
 * pieces; callers must exclude the currently dragged ground copy from that body.
 */
export type PartRef = { item: number; index: number }
export type PartPose = {
  host: number
  x: number
  y: number
  z: number
  yaw: number
  tilt: number
  roll: number
}
export type Body = { id: number; pose: Pose; pieces: readonly Piece[] }

type Axes = { u: [number, number, number]; v: [number, number, number]; w: [number, number, number] }
function validPose(p: Pose): boolean {
  return !!p && [p.x, p.z, p.yaw].every(Number.isFinite)
}
function validPiece(p: Piece): boolean {
  return (
    !!p &&
    [p.x, p.y, p.z, p.w, p.h, p.d, p.yaw, p.tilt, p.roll].every(Number.isFinite) &&
    p.w > 0 &&
    p.h > 0 &&
    p.d > 0
  )
}
function axes(p: Piece): Axes {
  // renderer/src/interior/solid.rs: right, up, front, then roll and tilt.
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw),
    ct = Math.cos(p.tilt),
    st = Math.sin(p.tilt),
    cr = Math.cos(p.roll),
    sr = Math.sin(p.roll)
  return {
    u: [c * cr, sr, s * cr],
    v: [-c * sr * ct - s * st, cr * ct, -s * sr * ct + c * st],
    w: [c * sr * st - s * ct, -cr * st, s * sr * st + c * ct],
  }
}
function halfHeight(p: Piece): number {
  const a = axes(p)
  return (Math.abs(a.u[1]) * p.w + Math.abs(a.v[1]) * p.h + Math.abs(a.w[1]) * p.d) / 2
}
export function worldPiece(p: Piece, host: Pose): Piece {
  if (!validPiece(p) || !validPose(host)) throw new Error('无效的部件或家具位置')
  const c = Math.cos(host.yaw),
    s = Math.sin(host.yaw)
  return { ...p, x: host.x + p.x * c - p.z * s, z: host.z + p.x * s + p.z * c, yaw: host.yaw + p.yaw }
}
export function localPiece(p: Piece, host: Pose): Piece {
  if (!validPiece(p) || !validPose(host)) throw new Error('无效的部件或家具位置')
  const c = Math.cos(host.yaw),
    s = Math.sin(host.yaw),
    x = p.x - host.x,
    z = p.z - host.z
  return { ...p, x: x * c + z * s, z: -x * s + z * c, yaw: p.yaw - host.yaw }
}
export function resolvePart(
  original: Piece,
  placement: PartPose,
  bodies: readonly Body[],
): Piece | undefined {
  if (
    !validPiece(original) ||
    !placement ||
    !Number.isInteger(placement.host) ||
    ![placement.x, placement.y, placement.z, placement.yaw, placement.tilt, placement.roll].every(
      Number.isFinite,
    ) ||
    !Array.isArray(bodies)
  )
    return undefined
  const p = {
    ...original,
    x: placement.x,
    y: placement.y,
    z: placement.z,
    yaw: placement.yaw,
    tilt: placement.tilt,
    roll: placement.roll,
  }
  if (placement.host < 0) return p
  const host = bodies.find((b) => b.id === placement.host)
  if (!host || !validPose(host.pose)) return undefined
  return worldPiece(p, host.pose)
}
export function partRect(world: Piece): Rect {
  if (!validPiece(world)) throw new Error('无效的部件几何')
  const cr = Math.cos(world.roll),
    sr = Math.sin(world.roll),
    ct = Math.cos(world.tilt),
    st = Math.sin(world.tilt)
  return {
    x: world.x,
    z: world.z,
    yaw: world.yaw,
    w: Math.abs(cr) * world.w + Math.abs(sr * ct) * world.h + Math.abs(sr * st) * world.d,
    d: Math.abs(st) * world.h + Math.abs(ct) * world.d,
  }
}
function projectionContains(p: Piece, point: Point): boolean {
  const a = axes(p),
    pts: Point[] = []
  for (const x of [-p.w / 2, p.w / 2])
    for (const y of [-p.h / 2, p.h / 2])
      for (const z of [-p.d / 2, p.d / 2])
        pts.push({
          x: p.x + x * a.u[0] + y * a.v[0] + z * a.w[0],
          z: p.z + x * a.u[2] + y * a.v[2] + z * a.w[2],
        })
  pts.sort((a, b) => a.x - b.x || a.z - b.z)
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
  const lower: Point[] = [],
    upper: Point[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12)
      lower.pop()
    lower.push(p)
  }
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12)
      upper.pop()
    upper.push(p)
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)]
  return hull.length >= 3 && hull.every((p, i) => cross(p, hull[(i + 1) % hull.length], point) >= -1e-9)
}
function roleOf(p: Piece): string | undefined {
  return (p as Piece & { role?: string }).role
}
function supports(p: Piece): boolean {
  const role = roleOf(p)
  if (role === 'seat' || role === 'base' || role === 'platform') return true
  if (role === 'back' || role === 'pillow' || role === 'bolster' || role === 'headrest') {
    const r = partRect(p)
    return halfHeight(p) * 2 <= Math.min(r.w, r.d) * 0.7
  }
  return false
}
export function settlePart(args: {
  room: Room
  bodies: readonly Body[]
  ref: PartRef
  target: Point
  yaw: number
  flat: boolean | 'auto'
  host?: number
}): PartPose {
  if (
    !args ||
    !args.room ||
    !Number.isFinite(args.room.w) ||
    !Number.isFinite(args.room.d) ||
    args.room.w <= 0 ||
    args.room.d <= 0 ||
    !Array.isArray(args.bodies) ||
    !args.ref ||
    !Number.isInteger(args.ref.item) ||
    !Number.isInteger(args.ref.index) ||
    args.ref.index < 0 ||
    !args.target ||
    ![args.target.x, args.target.z, args.yaw].every(Number.isFinite) ||
    (typeof args.flat !== 'boolean' && args.flat !== 'auto') ||
    (args.host !== undefined && !Number.isInteger(args.host))
  )
    throw new Error('无效的部件放置参数')
  const source = args.bodies.find((b) => b.id === args.ref.item)
  const original = source?.pieces[args.ref.index]
  if (!source || !original || !validPiece(original) || !validPose(source.pose))
    throw new Error('找不到有效的部件')
  const role = roleOf(original)
  if (!['seat', 'back', 'pillow', 'bolster', 'headrest', 'module'].includes(role ?? ''))
    throw new Error('该部件不能单独移动')
  const tilt =
    args.flat === true && role !== 'seat' && role !== 'module'
      ? Math.PI / 2
      : role === 'seat'
        ? 0
        : original.tilt
  const part = { ...original, x: args.target.x, z: args.target.z, yaw: args.yaw, tilt, roll: 0 }
  // Clamp the projected bounding box to the room, or centre an oversized axis.
  const p = partRect(part),
    cs = corners({ ...p, x: 0, z: 0 })
  const rx = Math.max(...cs.map((v) => Math.abs(v.x))),
    rz = Math.max(...cs.map((v) => Math.abs(v.z)))
  const clamp = (v: number, r: number, extent: number) =>
    2 * r > extent ? extent / 2 : Math.max(r, Math.min(extent - r, v))
  part.x = clamp(part.x, rx, args.room.w)
  part.z = clamp(part.z, rz, args.room.d)
  type Surface = { body: Body; top: number }
  const surfaces: Surface[] = []
  for (const body of args.bodies) {
    if (!body || !Number.isInteger(body.id) || !validPose(body.pose) || !Array.isArray(body.pieces))
      throw new Error('无效的家具部件')
    for (let i = 0; i < body.pieces.length; i++) {
      if (body.id === args.ref.item && i === args.ref.index) continue
      const raw = body.pieces[i]
      if (!validPiece(raw)) throw new Error('无效的家具部件')
      if (raw.y < 0 || !supports(raw)) continue
      const world = body.id < 0 ? raw : worldPiece(raw, body.pose)
      if (projectionContains(world, part)) {
        const top = world.y + halfHeight(world)
        if (top >= 0) surfaces.push({ body, top })
      }
    }
  }
  // Ground host chooses ground stacking; a named host is preferred when under the target.
  let eligible = surfaces
  if (args.host !== undefined) {
    const preferred = surfaces.filter((s) => (args.host! < 0 ? s.body.id < 0 : s.body.id === args.host))
    if (preferred.length) eligible = preferred
    else if (args.host < 0) eligible = []
  }
  eligible.sort((a, b) => b.top - a.top || a.body.id - b.body.id)
  const support = eligible[0],
    host = support?.body.id ?? -1
  // A loose vertical pad has no backrest on the floor. Recompute its actual
  // footprint and height lying down. Explicit orientations remain available.
  if (
    args.flat === 'auto' &&
    !support &&
    role !== 'seat' &&
    role !== 'module' &&
    original.h > original.d
  )
    return settlePart({ ...args, host: -1, flat: true })
  part.y = (support?.top ?? 0) + halfHeight(part)
  const local = host < 0 ? part : localPiece(part, support!.body.pose)
  return { host, x: local.x, y: part.y, z: local.z, yaw: local.yaw, tilt: part.tilt, roll: part.roll }
}
