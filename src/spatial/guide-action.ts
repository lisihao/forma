import { assess, type Point, type Rect, type Room } from './floor'
import { worldParts } from './footprint'
import { walk } from './approach'
import { partRect, worldPiece } from './soft-parts'
import type { Actor, Point3 } from './interior'

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return distance(p, { x: a.x + t * dx, z: a.z + t * dz })
}
function routeDistance(p: Point, route: Point[]) {
  return Math.min(
    ...route.map((a, i) => segmentDistance(p, a, route[Math.min(i + 1, route.length - 1)])),
  )
}
function edge(r: Rect, x: number, z: number): Point {
  const c = Math.cos(r.yaw),
    s = Math.sin(r.yaw)
  return { x: r.x + x * c - z * s, z: r.z + x * s + z * c }
}
/** Plan only from the specific blocked footprint. Sampling is bounded, so failure means unknown. */
export function planObstruction(
  room: Room,
  actors: Actor[],
  from: Point,
  owner: number,
  piece?: number,
) {
  const actor = actors.find((a) => a.owner === owner)
  if (!actor || !room.route.length) return undefined
  const part = piece === undefined ? undefined : actor.model.pieces[piece]
  if (piece !== undefined && (!part || !part.ground)) return undefined
  const world = part ? worldPiece(part, actor.pose) : undefined
  const rects = world ? [partRect(world)] : worldParts(actor.model.shape, actor.pose)
  const target = rects
    .map((r) => ({ r, gap: assess({ ...room, obstacles: [] }, r).gap }))
    .sort((a, b) => a.gap - b.gap)[0]
  if (!target || target.gap >= room.clearance / 2) return undefined
  const r = target.r,
    surface: Point[] = []
  for (let i = 0; i <= 20; i++) {
    const t = i / 20 - 0.5
    surface.push(
      edge(r, t * r.w, -r.d / 2),
      edge(r, t * r.w, r.d / 2),
      edge(r, -r.w / 2, t * r.d),
      edge(r, r.w / 2, t * r.d),
    )
  }
  surface.sort((a, b) => routeDistance(a, room.route) - routeDistance(b, room.route))
  const point = surface[0]
  const choices: { at: Point; path: Point[]; distance: number }[] = []
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12
    for (const d of [0.65, 0.9, 1.15]) {
      const at = { x: point.x + Math.cos(angle) * d, z: point.z + Math.sin(angle) * d }
      // The near end stays outside the footprint. A clear line is required for pointing.
      const near = { x: point.x + Math.cos(angle) * 0.025, z: point.z + Math.sin(angle) * 0.025 }
      const sight = walk(room, actors, at, near, 0.01)
      if (sight.kind !== 'path' || sight.points.length !== 2) continue
      const path = walk(room, actors, from, at)
      if (path.kind === 'path') choices.push({ at, path: path.points, distance: path.distance })
    }
  }
  choices.sort((a, b) => a.distance - b.distance)
  const best = choices[0]
  return best && { ...best, point: { ...point, y: world ? world.y : 0.35 } as Point3 }
}
