// This is the only runtime import of RaySynapse. No renderer, crowd or transform writes.
import { createMap, type Obstacle as Handle } from 'raysynapse/navigation'
import type { NavigationProvider, Obstacle, Point, Route } from '../../src/navigation/types'

const length = (points: readonly Point[]) =>
  points
    .slice(1)
    .reduce(
      (n, [x, y, z], i) => n + Math.hypot(x - points[i][0], y - points[i][1], z - points[i][2]),
      0,
    )

const refused = (): Route => ({ reachable: false, waypoints: [], lengthM: 0 })
const distanceXZ = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[2] - b[2])
export const create: NavigationProvider['create'] = async (floor, body, signal) => {
  signal.throwIfAborted()
  if (
    !Number.isFinite(body.radius) ||
    body.radius <= 0 ||
    !Number.isFinite(body.height) ||
    body.height <= 0
  )
    throw Error('角色半径与高度必须为正数。')
  const cell = Math.min(0.04, body.radius / 4)
  // One cell of extra clearance accounts for voxelization around convex corners.
  const map = await createMap({
    body: { ...body, radius: body.radius + cell, step: 0.15, slope: 0.55 },
    cell,
    rise: 0.02,
    smallest: 0,
  })
  const solids = new Map<string, { handle: Handle; key: string }>()
  let disposed = false,
    revision = 0
  let obstacles: readonly Obstacle[] = []
  function dispose() {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort', dispose)
    solids.clear()
    obstacles = []
    map.dispose()
  }
  try {
    signal.throwIfAborted()
    map.add(floor)
    map.finish()
    signal.addEventListener('abort', dispose, { once: true })
  } catch (e) {
    dispose()
    throw e
  }
  const reach = { side: cell, up: 0.16, down: 0.16 }
  const plane = floor.positions.every((v, i) => i % 3 !== 1 || v === floor.positions[1])
    ? floor.positions[1]
    : undefined
  function setObstacles(boxes: readonly Obstacle[]) {
    if (disposed) throw Error('导航网格已释放。')
    const keep = new Set<string>()
    for (const b of boxes) {
      if (
        !b.id ||
        keep.has(b.id) ||
        !b.center.every(Number.isFinite) ||
        !b.size.every((v) => Number.isFinite(v) && v > 0) ||
        !Number.isFinite(b.yaw ?? 0)
      )
        throw Error('障碍物需要唯一标识、有效位置与正尺寸。')
      keep.add(b.id)
    }
    let changed = false
    for (const [id, old] of solids)
      if (!keep.has(id)) {
        map.remove(old.handle)
        solids.delete(id)
        changed = true
      }
    for (const { id, center, size, yaw = 0 } of boxes) {
      const key = [...center, ...size, yaw].join(',')
      const old = solids.get(id)
      if (old?.key === key) continue
      if (old) map.remove(old.handle)
      const handle = map.block(
        { box: size },
        { position: center, rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] },
      )
      solids.set(id, { key, handle })
      changed = true
    }
    if (changed) {
      map.finish()
      revision++
      obstacles = structuredClone(boxes)
    }
  }
  // A handoff from a workbench may begin inside the navigation margin
  // but outside the solid. Walk out along a separating normal, never snap
  // the actor, pass through a wall or project an unreachable destination.
  function exitMargin(from: Point): Point | undefined {
    const side = body.radius + cell * 3
    if (plane === undefined || Math.abs(from[1] - plane) > 0.002) return
    const spot = map.nearest(from, { ...reach, side })
    if (!spot || distanceXZ(from, spot.at) > side || distanceXZ(from, spot.at) <= 0.002) return
    const to: Point = [spot.at[0], plane, spot.at[2]]
    let leaving = false
    for (const {
      center: [x, y, z],
      size: [w, h, d],
      yaw = 0,
    } of obstacles) {
      if (y - h / 2 >= plane + body.height || y + h / 2 <= plane) continue
      const c = Math.cos(yaw),
        s = Math.sin(yaw)
      const local = ([u, , v]: Point) => [(u - x) * c - (v - z) * s, (u - x) * s + (v - z) * c]
      const [a, b] = local(from),
        [e, f] = local(to)
      const dx = a - Math.max(-w / 2, Math.min(w / 2, a)),
        dz = b - Math.max(-d / 2, Math.min(d / 2, b))
      if (Math.hypot(dx, dz) > side) continue
      if (dx * (e - a) + dz * (f - b) <= 0) return
      leaving = true
    }
    if (leaving) return to
  }
  function isPathValid(points: readonly Point[]) {
    if (disposed || points.length < 2) return false
    for (let i = 0; i < points.length; i++) {
      const p = points[i],
        a = map.nearest(p, reach)
      if (!a || distanceXZ(p, a.at) > 0.002) {
        const exit = i === 0 ? exitMargin(p) : undefined
        if (!exit || distanceXZ(exit, points[1]) > 0.002) return false
        continue
      }
      const b = points[i + 1]
      if (b) {
        const hit = map.line(a, b)
        if (hit.wall && distanceXZ(hit.at, b) > 0.002) return false
      }
    }
    return true
  }
  return {
    get disposed() {
      return disposed
    },
    get revision() {
      return revision
    },
    setObstacles,
    isPathValid,
    dispose,
    path(from, to) {
      if (disposed) return refused()
      // Recast also yields intermediate tile portals on open, flat ground.
      // A verified clear segment is the shortest path and needs no such turn.
      if (plane !== undefined && isPathValid([from, to]))
        return { reachable: true, waypoints: [from, to], lengthM: length([from, to]) }
      const exit = exitMargin(from)
      const route = map.path(exit ?? from, to, {}, reach)
      // 'ends' is a partial path to a wall, never a successful arrival.
      if (route.is !== 'complete') return refused()
      const points: Point[] = [from.slice() as Point]
      if (exit) points.push(exit)
      for (const c of route.corners.slice(1, -1)) {
        if (distanceXZ(points.at(-1)!, c.at) > 0.001) points.push([c.at[0], plane ?? c.at[1], c.at[2]])
      }
      points.push(to.slice() as Point)
      if (!isPathValid(points)) return refused()
      return { reachable: true, waypoints: points, lengthM: length(points) }
    },
  }
}
