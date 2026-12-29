import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'
import { sceneEntitySchema, stance, type WorldSnapshot } from '../world-query/schema'
import { compareIds, intersects, validateBounds, validatePoint } from './geometry'
import type { Obstacle, PlacementSlot, Point, SpatialScene, SpatialTarget } from './schema'
import { visibility } from './visibility'

// Project only spatial facts. In particular, do not deserialize appearance or executable capabilities.
const spatialFacts = z.object({
  actor: stance.strip(),
  entities: z
    .array(
      sceneEntitySchema
        .pick({
          id: true,
          kind: true,
          position: true,
          bounds: true,
          relations: true,
          tags: true,
          capabilities: true,
        })
        .strip(),
    )
    .max(4096),
})

/** Generic convention: a surface anchor is on top, an object on it is anchored at its
 * base, and a hanging object's position is its centre. Layouts refine special pivots. */
export function snapshotObstacles(snapshot: WorldSnapshot): Obstacle[] {
  assertPlainData(snapshot)
  const { entities } = spatialFacts.parse(snapshot)
  const ids = new Set(entities.map((e) => e.id))
  if (ids.size !== entities.length) throw Error('Duplicate spatial entity')
  return entities.map(({ id, kind, position: [x, y, z], bounds, relations, tags, capabilities }) => {
    const supports = relations.filter(
      (r): r is NonNullable<Obstacle['support']> => r.kind === 'on' || r.kind === 'hangingAt',
    )
    const link = supports[0]
    if (supports.length > 1 || (link && (link.targetId === id || !ids.has(link.targetId))))
      throw Error('Invalid spatial support for ' + id)
    const offset = kind === 'surface' ? -bounds[1] / 2 : link?.kind === 'on' ? bounds[1] / 2 : 0
    const obstacle: Obstacle = { id, kind, center: [x, y + offset, z], bounds }
    if (link) obstacle.support = link
    // A support relation alone does not make a fixed fixture portable.
    if (tags.includes('movable') || capabilities.includes('move_to_surface')) obstacle.movable = true
    return obstacle
  })
}

export type Occupancy = {
  target: SpatialTarget
  clearance: Point
  fits: boolean
  occupiedBy: string[]
  fixedBlockers: string[]
  support: 'missing' | 'outside' | 'supported'
  available: boolean
}

/** Check the physical support as well as the declared envelope (a slot can go stale). */
function supported(body: Obstacle, slot: PlacementSlot, bounds: Point) {
  const [x, y, z] = slot.anchor
  const [cx, cy, cz] = body.center
  const [w, h, d] = body.bounds
  const c = Math.cos(body.yaw ?? 0),
    s = Math.sin(body.yaw ?? 0)
  const dx = Math.abs((x - cx) * c - (z - cz) * s),
    dz = Math.abs((x - cx) * s + (z - cz) * c)
  const eps = 1e-10
  if (slot.relation === 'hangingAt')
    return dx <= w / 2 + eps && dz <= d / 2 + eps && Math.abs(y - cy) <= h / 2 + eps
  const halfX = (Math.abs(c) * bounds[0] + Math.abs(s) * bounds[2]) / 2
  const halfZ = (Math.abs(s) * bounds[0] + Math.abs(c) * bounds[2]) / 2
  return Math.abs(y - cy - h / 2) <= eps && dx + halfX <= w / 2 + eps && dz + halfZ <= d / 2 + eps
}

/** Recompute per proposed footprint. Sharing a tabletop alone does not occupy every slot. */
export function queryOccupancy(
  obstacles: readonly Obstacle[],
  slot: PlacementSlot,
  itemBounds: Point,
): Occupancy {
  validateBounds(itemBounds)
  validateBounds(slot.clearance)
  validatePoint(slot.anchor)
  if (!slot.id || !slot.supportId || !['on', 'hangingAt'].includes(slot.relation))
    throw Error('Invalid placement slot')
  const [x, y, z] = slot.anchor
  const hanging = slot.relation === 'hangingAt'
  const target: SpatialTarget = {
    center: [x, y + ((hanging ? -1 : 1) * itemBounds[1]) / 2, z],
    bounds: [...itemBounds],
  }
  const fits = itemBounds.every((size, i) => size <= slot.clearance[i] + 1e-10)
  const occupiedBy: string[] = []
  const fixedBlockers: string[] = []
  let support: Occupancy['support'] = 'missing'
  for (const body of obstacles) {
    if (body.id === slot.supportId) {
      support = supported(body, slot, itemBounds) ? 'supported' : 'outside'
      continue
    }
    const sameHook =
      hanging && body.support?.kind === 'hangingAt' && body.support.targetId === slot.supportId
    if (sameHook || intersects(body, target)) {
      if (body.movable) occupiedBy.push(body.id)
      else fixedBlockers.push(body.id)
    }
  }
  return {
    target,
    clearance: [...slot.clearance],
    fits,
    occupiedBy: occupiedBy.sort(compareIds),
    fixedBlockers: fixedBlockers.sort(compareIds),
    support,
    available: support === 'supported' && fits && !occupiedBy.length && !fixedBlockers.length,
  }
}

/** Live occupancy and sight to each proposed volume, with every occupant still in place. */
export function querySlotMatrix(scene: SpatialScene, itemBounds: Point) {
  const { obstacles } = scene
  if (!obstacles) throw Error('missing-geometry')
  const byId = (a: { id: string }, b: { id: string }) => compareIds(a.id, b.id)
  const stations = [...scene.stations].sort(byId)
  return [...scene.slots].sort(byId).map((slot) => {
    const occupancy = queryOccupancy(obstacles, slot, itemBounds)
    const sight = stations.map(({ id, eye }) => {
      const { ratio, samples } = visibility(obstacles, eye, occupancy.target)
      const hits = samples.flatMap((s) => s.blockedBy.map((h) => h.id))
      return { stationId: id, ratio, blockedBy: [...new Set(hits)].sort(compareIds) }
    })
    return { slotId: slot.id, occupancy, sight }
  })
}
