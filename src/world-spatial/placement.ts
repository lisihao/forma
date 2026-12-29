import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'
import { compareIds } from './geometry'
import { queryOccupancy, type Occupancy } from './occupancy'
import { queryReach, type Discovery, type ReachResult, type Route } from './reach'
import type { PlacementQuery, Point, SpatialScene, VisibilityResult } from './schema'
import { visibility } from './visibility'

const id = z.string().min(1)
const coordinate = z.number()
const size = coordinate.positive()
const placement = z.object({
  itemBounds: z.tuple([size, size, size]),
  itemId: id.optional(),
  hiddenFrom: z.union([id, z.tuple([coordinate, coordinate, coordinate])]),
  discoverableWithin: z.object({
    fromStation: id,
    maxSteps: z.int().nonnegative().optional(),
    maxDistanceMeters: coordinate.nonnegative().optional(),
  }),
  excludeIds: z.array(id).optional(),
  requireUnoccupied: z.boolean().default(true),
})

export type RejectionReason =
  | 'no-slots'
  | 'excluded'
  | 'missing-support'
  | 'outside-support'
  | 'insufficient-clearance'
  | 'fixed-obstacle'
  | 'occupied'
  | 'unknown-eye'
  | 'visible-from-origin'
  | 'max-steps'
  | 'max-distance'
  | 'joint-budget'
  | Exclude<ReachResult['reason'], 'over-budget' | undefined>

export type Candidate = {
  id: string
  supportId: string
  anchor: Point
  occupancy: Occupancy
  hidden: VisibilityResult
  discoverableFrom: Discovery
  /** Lower lexicographic cost wins: objects to clear, graph hops, metres. */
  score: [number, number, number]
}
export type Rejection = {
  id: string
  reasons: RejectionReason[]
  occupancy?: Occupancy
  hidden?: VisibilityResult
  /** First fully clear routes before applying the two budgets. */
  routes: Route[]
}
export type Relaxation = {
  id: string
  changes: {
    maxSteps?: number
    maxDistanceMeters?: number
    removeExclusion?: string
    allowMoving?: string[]
  }
}
export type PlacementResult = {
  status: 'ok' | 'infeasible'
  candidates: Candidate[]
  rejected: Rejection[]
  reasonCounts: Partial<Record<RejectionReason, number>>
  relaxations: Relaxation[]
  budget: Pick<ReachResult, 'stepRule' | 'fromStation' | 'maxSteps' | 'maxDistanceMeters'>
}

function budgetFailures(reach: ReachResult): RejectionReason[] {
  if (!reach.reason) return []
  if (reach.reason !== 'over-budget') return [reach.reason]
  const reasons: RejectionReason[] = []
  if (reach.discoveryFrontier.every((r) => r.hops > reach.maxSteps)) reasons.push('max-steps')
  const limit = reach.maxDistanceMeters
  if (limit !== undefined && reach.discoveryFrontier.every((r) => r.pathLengthMeters > limit))
    reasons.push('max-distance')
  // Different paths may satisfy each cap separately, yet none can satisfy both.
  return reasons.length ? reasons : ['joint-budget']
}

/** Minimize changed constraints first, then discard larger caps for the same kind of change.
 * Never suggest moving a wall, omitting a sight test or inventing a missing path. */
function minimalChanges(rejected: Rejection[], budget: PlacementResult['budget']): Relaxation[] {
  const options: Relaxation[] = []
  for (const { id, reasons, routes, occupancy } of rejected) {
    if (
      !reasons.every((r) =>
        ['max-steps', 'max-distance', 'joint-budget', 'excluded', 'occupied'].includes(r),
      )
    )
      continue
    for (const route of routes) {
      const changes: Relaxation['changes'] = {}
      if (reasons.includes('excluded')) changes.removeExclusion = id
      if (reasons.includes('occupied')) changes.allowMoving = occupancy!.occupiedBy
      if (route.hops > budget.maxSteps) changes.maxSteps = route.hops
      if (budget.maxDistanceMeters !== undefined && route.pathLengthMeters > budget.maxDistanceMeters)
        changes.maxDistanceMeters = route.pathLengthMeters
      options.push({ id, changes })
    }
  }
  const cost = (r: Relaxation) => Object.keys(r.changes).length
  const minimum = options.reduce((n, r) => Math.min(n, cost(r)), Infinity)
  const best = options.filter((r) => cost(r) === minimum)
  return best.filter(
    ({ changes: a }) =>
      !best.some(({ changes: b }) => {
        if (
          a.removeExclusion !== b.removeExclusion ||
          a.allowMoving?.join('/') !== b.allowMoving?.join('/')
        )
          return false
        const steps = (a.maxSteps ?? 0) - (b.maxSteps ?? 0)
        const metres = (a.maxDistanceMeters ?? 0) - (b.maxDistanceMeters ?? 0)
        return steps >= 0 && metres >= 0 && (steps > 0 || metres > 0)
      }),
  )
}

export function queryPlacement(scene: SpatialScene, input: PlacementQuery): PlacementResult {
  assertPlainData(input)
  const query = placement.parse(input)
  const { hiddenFrom, itemBounds, itemId, discoverableWithin } = query
  const budget = {
    stepRule: 'graph-hops' as const,
    ...discoverableWithin,
    maxSteps: discoverableWithin.maxSteps ?? 3,
  }
  const candidates: Candidate[] = [],
    rejected: Rejection[] = []
  const reasonCounts: PlacementResult['reasonCounts'] = {}
  const eye =
    typeof hiddenFrom === 'string' ? scene.stations.find((s) => s.id === hiddenFrom)?.eye : hiddenFrom
  if (itemId && scene.obstacles && !scene.obstacles.find((o) => o.id === itemId)?.movable)
    throw Error('Missing or fixed placement item: ' + itemId)
  const obstacles = scene.obstacles?.filter((o) => o.id !== itemId)
  if (new Set(scene.slots.map((slot) => slot.id)).size !== scene.slots.length)
    throw Error('Duplicate slot ID')
  for (const slot of [...scene.slots].sort((a, b) => compareIds(a.id, b.id))) {
    const { id, supportId, anchor } = slot
    const reasons: RejectionReason[] = []
    if (query.excludeIds?.includes(id)) reasons.push('excluded')
    if (!eye) reasons.push('unknown-eye')
    if (!obstacles) {
      rejected.push({ id, reasons: [...reasons, 'missing-geometry'], routes: [] })
      continue
    }
    const occupancy = queryOccupancy(obstacles, slot, itemBounds)
    if (occupancy.support === 'missing') reasons.push('missing-support')
    if (occupancy.support === 'outside') reasons.push('outside-support')
    if (!occupancy.fits) reasons.push('insufficient-clearance')
    if (occupancy.fixedBlockers.length) reasons.push('fixed-obstacle')
    if (query.requireUnoccupied && occupancy.occupiedBy.length) reasons.push('occupied')
    // An occupant cannot both be moved out of the way and supply the hiding shadow.
    // Evaluate this hypothetical clearance even on rejection, for actionable suggestions.
    const cleared = obstacles.filter((o) => !occupancy.occupiedBy.includes(o.id))
    const hidden = eye && visibility(cleared, eye, occupancy.target)
    if (hidden?.visible) reasons.push('visible-from-origin')
    const reach = queryReach({ ...scene, obstacles: cleared }, discoverableWithin, occupancy.target)
    reasons.push(...budgetFailures(reach))
    const { discoverableFrom } = reach
    if (!reasons.length && hidden && discoverableFrom) {
      candidates.push({
        id,
        supportId,
        anchor: [...anchor],
        occupancy,
        hidden,
        discoverableFrom,
        score: [occupancy.occupiedBy.length, discoverableFrom.hops, discoverableFrom.pathLengthMeters],
      })
    } else {
      const routes = reach.discoveryFrontier.map(({ stationId, path, hops, pathLengthMeters }) => ({
        stationId,
        path,
        hops,
        pathLengthMeters,
      }))
      rejected.push({ id, reasons, occupancy, hidden, routes })
    }
  }
  candidates.sort(
    (a, b) =>
      a.score[0] - b.score[0] ||
      a.score[1] - b.score[1] ||
      a.score[2] - b.score[2] ||
      compareIds(a.id, b.id),
  )
  for (const { reasons } of rejected)
    for (const reason of reasons) reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1
  if (!scene.slots.length) reasonCounts['no-slots'] = 1
  return {
    status: candidates.length ? 'ok' : 'infeasible',
    candidates,
    rejected,
    reasonCounts,
    relaxations: candidates.length ? [] : minimalChanges(rejected, budget),
    budget,
  }
}
