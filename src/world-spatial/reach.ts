import { compareIds, distanceMeters, validatePoint } from './geometry'
import type { ReachBudget, SpatialScene, SpatialTarget, VisibilityResult } from './schema'
import { visibility } from './visibility'

export type Route = {
  stationId: string
  path: string[]
  hops: number
  pathLengthMeters: number
}
export type Discovery = Route & { visibility: VisibilityResult }
export type ReachResult = {
  stepRule: 'graph-hops'
  fromStation: string
  maxSteps: number
  maxDistanceMeters?: number
  reachable: Route[]
  discoverableFrom: Discovery | null
  discoveryFrontier: Discovery[]
  reason?:
    'missing-path-data' | 'unknown-station' | 'missing-geometry' | 'no-clear-sight' | 'over-budget'
}

const comparePaths = (a: string[], b: string[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareIds(a[i], b[i])
    if (order) return order
  }
  return a.length - b.length
}
const compareRoutes = (a: Route, b: Route) =>
  a.hops - b.hops || a.pathLengthMeters - b.pathLengthMeters || comparePaths(a.path, b.path)
const dominates = (a: Route, b: Route) =>
  a.hops <= b.hops &&
  a.pathLengthMeters <= b.pathLengthMeters &&
  (a.hops < b.hops || a.pathLengthMeters < b.pathLengthMeters || comparePaths(a.path, b.path) <= 0)

/** Walk only declared undirected graph edges. Distances measure station positions in metres. */
export function queryReach(
  scene: SpatialScene,
  budget: ReachBudget,
  target?: SpatialTarget,
): ReachResult {
  const maxSteps = budget.maxSteps ?? 3
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 0)
    throw new RangeError('maxSteps must be a nonnegative safe integer')
  if (
    budget.maxDistanceMeters !== undefined &&
    (!Number.isFinite(budget.maxDistanceMeters) || budget.maxDistanceMeters < 0)
  )
    throw new RangeError('maxDistanceMeters must be finite and nonnegative')
  if (typeof budget.fromStation !== 'string' || !budget.fromStation)
    throw new TypeError('fromStation must be a nonempty string')
  const result: ReachResult = {
    stepRule: 'graph-hops',
    fromStation: budget.fromStation,
    maxSteps,
    ...(budget.maxDistanceMeters !== undefined && { maxDistanceMeters: budget.maxDistanceMeters }),
    reachable: [],
    discoverableFrom: null,
    discoveryFrontier: [],
  }
  if (
    !Array.isArray(scene.stations) ||
    !scene.stations.length ||
    !Array.isArray(scene.edges) ||
    !scene.edges.length
  ) {
    result.reason = 'missing-path-data'
    return result
  }
  const stations = new Map<string, (typeof scene.stations)[number]>()
  for (const station of scene.stations) {
    if (typeof station.id !== 'string' || !station.id || stations.has(station.id))
      throw new TypeError('station IDs must be nonempty and unique')
    validatePoint(station.position)
    validatePoint(station.eye)
    stations.set(station.id, station)
  }
  const adjacent = new Map([...stations.keys()].map((id) => [id, new Set<string>()]))
  for (const edge of scene.edges) {
    if (
      !Array.isArray(edge) ||
      edge.length !== 2 ||
      typeof edge[0] !== 'string' ||
      typeof edge[1] !== 'string' ||
      edge[0] === edge[1] ||
      !stations.has(edge[0]) ||
      !stations.has(edge[1])
    ) {
      result.reason = 'missing-path-data'
      return result
    }
    adjacent.get(edge[0])!.add(edge[1])
    adjacent.get(edge[1])!.add(edge[0])
  }
  if (!stations.has(budget.fromStation)) {
    result.reason = 'unknown-station'
    return result
  }

  // A station can have several useful labels: fewer hops can cost more metres.
  // Remove a label only if another is no worse on both independent budgets.
  const labels = new Map([...stations.keys()].map((id) => [id, [] as Route[]]))
  const start: Route = {
    stationId: budget.fromStation,
    path: [budget.fromStation],
    hops: 0,
    pathLengthMeters: 0,
  }
  labels.get(start.stationId)!.push(start)
  const queue = [start]
  for (let next = 0; next < queue.length; next++) {
    const route = queue[next]
    if (!labels.get(route.stationId)!.includes(route)) continue
    const from = stations.get(route.stationId)!
    for (const id of [...adjacent.get(route.stationId)!].sort(compareIds)) {
      if (route.path.includes(id)) continue
      const candidate: Route = {
        stationId: id,
        path: [...route.path, id],
        hops: route.hops + 1,
        pathLengthMeters:
          route.pathLengthMeters + distanceMeters(from.position, stations.get(id)!.position),
      }
      const current = labels.get(id)!
      if (current.some((other) => dominates(other, candidate))) continue
      labels.set(id, [...current.filter((other) => !dominates(candidate, other)), candidate])
      queue.push(candidate)
    }
  }
  const within = (route: Route) =>
    route.hops <= maxSteps &&
    (budget.maxDistanceMeters === undefined || route.pathLengthMeters <= budget.maxDistanceMeters)
  result.reachable = [...labels.values()]
    .flatMap((routes) => routes.filter(within).sort(compareRoutes).slice(0, 1))
    .sort(compareRoutes)
  if (!target) return result
  if (!Array.isArray(scene.obstacles)) {
    result.reason = 'missing-geometry'
    return result
  }
  const discoveries: Discovery[] = []
  for (const [stationId, routes] of labels) {
    if (!routes.length) continue
    const evidence = visibility(scene.obstacles, stations.get(stationId)!.eye, target, 'corners')
    if (evidence.ratio === 1)
      discoveries.push(...routes.map((route) => ({ ...route, visibility: evidence })))
  }
  discoveries.sort(compareRoutes)
  result.discoverableFrom = discoveries.find(within) ?? null
  result.discoveryFrontier = discoveries.filter(
    (candidate, index) =>
      !discoveries.some((other, otherIndex) => otherIndex !== index && dominates(other, candidate)),
  )
  if (!discoveries.length) result.reason = 'no-clear-sight'
  else if (!result.discoverableFrom) result.reason = 'over-budget'
  return result
}
