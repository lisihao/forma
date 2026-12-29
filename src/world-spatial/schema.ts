import type { Point } from '../world-query/schema'
export type { Point } from '../world-query/schema'

/** World metres, Y up. Bounds are full local width, height, depth. */
export type Box = { center: Point; bounds: Point; yaw?: number }
export type SpatialTarget = Box & { id?: string }
export type Obstacle = Box & {
  id: string
  kind: string
  /** Only movable bodies may be cleared in a hypothetical placement. */
  movable?: boolean
  support?: { kind: 'on' | 'hangingAt'; targetId: string }
}
export type Ray = { from: Point; to: Point }
export type Hit = { id: string; kind: string; hitPoint: Point; t: number }
export type SightSample = { ray: Ray; blockedBy: Hit[] }
export type VisibilityResult = SightSample & {
  visible: boolean
  state: 'visible' | 'partial' | 'hidden'
  ratio: number
  distanceMeters: number
  samples: SightSample[]
}

export type Station = { id: string; position: Point; eye: Point }
export type ReachBudget = { fromStation: string; maxSteps?: number; maxDistanceMeters?: number }
export type PlacementSlot = {
  id: string
  supportId: string
  relation: 'on' | 'hangingAt'
  /** Contact at bottom centre for "on", top centre for "hangingAt". */
  anchor: Point
  clearance: Point
}
export type SpatialScene = {
  stations: readonly Station[]
  edges?: readonly (readonly [string, string])[]
  /** Omitted means unknown. An explicit empty list declares clear space. */
  obstacles?: readonly Obstacle[]
  slots: readonly PlacementSlot[]
}
export type PlacementQuery = {
  itemBounds: Point
  hiddenFrom: string | Point
  discoverableWithin: ReachBudget
  excludeIds?: readonly string[]
  requireUnoccupied?: boolean
  /** Relocate this existing body, removing its old footprint and shadow in the preview. */
  itemId?: string
}
