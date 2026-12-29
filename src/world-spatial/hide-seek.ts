import type { WorldSnapshot } from '../world-query/schema'
import { compareIds } from './geometry'
import { createHomeScene } from './home-layout'
import { queryOccupancy } from './occupancy'
import {
  queryPlacement,
  type Candidate,
  type PlacementResult,
  type Rejection,
  type RejectionReason,
} from './placement'
import { queryReach } from './reach'
import { visibility } from './visibility'
import type { Point, SpatialScene, Station, VisibilityResult } from './schema'

export const keepsakeBounds: Point = [0.3, 0.5, 0.3]

export type HideConstraints = {
  hiddenFromSeated: boolean
  maxSteps: number
  excludeLastSpot: boolean
  lastSpotId?: string
  requireUnoccupied?: boolean
}

export const stationLabels: Record<string, string> = {
  seated: '阅读椅（坐姿）',
  chair: '阅读椅旁',
  desk_corner: '书桌转角',
  desk: '书桌前',
  chair_side: '椅侧过道',
  window_aisle: '窗边过道',
  plant: '绿植旁',
  console: '游戏机前',
  entry: '房间入口',
  window: '窗边',
  player: '唱机旁',
  shelf: '窗边矮柜前',
}

export function stationLabel(id: string): string {
  return stationLabels[id] ?? id
}

/** Parse structured hide-and-seek constraints without hardcoding hiding spots or sentences. */
export function parseHideConstraint(
  text: string,
  fallback: { hiddenFromSeated: boolean; maxSteps: number; excludeLastSpot: boolean } = {
    hiddenFromSeated: true,
    maxSteps: 3,
    excludeLastSpot: true,
  },
): { hiddenFromSeated: boolean; maxSteps: number; excludeLastSpot: boolean } {
  const s = text.replace(/\s+/g, '')
  let hiddenFromSeated = fallback.hiddenFromSeated
  let maxSteps = fallback.maxSteps
  let excludeLastSpot = fallback.excludeLastSpot
  if (/坐(?:着|在椅子?上?)?.*(?:看不见|看不到|不能看见|遮住|挡住)/.test(s)) hiddenFromSeated = true
  else if (/不用藏视线|不限视线|坐着看见也行/.test(s)) hiddenFromSeated = false
  if (/(?:不要|不能|别|不)(?:和|跟|与)?(?:重复|一样|同).*上次|不重复上次|换个(?:地方|位置)/.test(s))
    excludeLastSpot = true
  else if (/可以重复上次|不排除上次/.test(s)) excludeLastSpot = false
  const stepMatch = s.match(/([1-9一二三四五六])(?:步|段)/)
  if (stepMatch) {
    const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }
    maxSteps = map[stepMatch[1]] ?? Number(stepMatch[1])
  }
  return { hiddenFromSeated, maxSteps: Math.max(0, Math.min(6, maxSteps)), excludeLastSpot }
}

export type HidePlan = PlacementResult & {
  scene: SpatialScene & { obstacles: ReturnType<typeof createHomeScene>['obstacles'] }
  constraints: { hiddenFromSeated: boolean; maxSteps: number; excludeLastSpot: boolean }
}

export function planHideKeepsake(snapshot: WorldSnapshot, options: HideConstraints): HidePlan {
  const scene = createHomeScene(snapshot)
  const excludeIds = ['hook_slot']
  if (options.excludeLastSpot && options.lastSpotId) excludeIds.push(options.lastSpotId)
  const itemId = snapshot.entities.some((e) => e.id === 'window_keepsake')
    ? 'window_keepsake'
    : undefined
  const requireUnoccupied = options.requireUnoccupied ?? true
  const constraints = {
    hiddenFromSeated: options.hiddenFromSeated,
    maxSteps: options.maxSteps,
    excludeLastSpot: options.excludeLastSpot,
  }
  if (options.hiddenFromSeated) {
    const result = queryPlacement(scene, {
      itemId,
      itemBounds: keepsakeBounds,
      hiddenFrom: 'seated',
      discoverableWithin: { fromStation: 'seated', maxSteps: options.maxSteps },
      excludeIds,
      requireUnoccupied,
    })
    return { ...result, scene, constraints }
  }
  // When seated occlusion is disabled, skip the visible-from-origin rejection while keeping
  // occupancy, support, exclusion, and discrete hop budgets identical to R10 queryPlacement.
  const obstacles = scene.obstacles.filter((o) => o.id !== itemId)
  const eye = scene.stations.find((s) => s.id === 'seated')?.eye
  const candidates: Candidate[] = []
  const rejected: Rejection[] = []
  const reasonCounts: PlacementResult['reasonCounts'] = {}
  const budget = {
    stepRule: 'graph-hops' as const,
    fromStation: 'seated',
    maxSteps: options.maxSteps,
  }
  for (const slot of [...scene.slots].sort((a, b) => compareIds(a.id, b.id))) {
    const reasons: RejectionReason[] = []
    if (excludeIds.includes(slot.id)) reasons.push('excluded')
    if (!eye) reasons.push('unknown-eye')
    const occupancy = queryOccupancy(obstacles, slot, keepsakeBounds)
    if (occupancy.support === 'missing') reasons.push('missing-support')
    if (occupancy.support === 'outside') reasons.push('outside-support')
    if (!occupancy.fits) reasons.push('insufficient-clearance')
    if (occupancy.fixedBlockers.length) reasons.push('fixed-obstacle')
    if (requireUnoccupied && occupancy.occupiedBy.length) reasons.push('occupied')
    const cleared = obstacles.filter((o) => !occupancy.occupiedBy.includes(o.id))
    const hidden = eye ? visibility(cleared, eye, occupancy.target) : undefined
    const reach = queryReach(
      { ...scene, obstacles: cleared },
      { fromStation: 'seated', maxSteps: options.maxSteps },
      occupancy.target,
    )
    if (reach.reason === 'over-budget') reasons.push('max-steps')
    else if (reach.reason) reasons.push(reach.reason)
    if (!reasons.length && hidden && reach.discoverableFrom) {
      candidates.push({
        id: slot.id,
        supportId: slot.supportId,
        anchor: [...slot.anchor],
        occupancy,
        hidden,
        discoverableFrom: reach.discoverableFrom,
        score: [
          occupancy.occupiedBy.length,
          reach.discoverableFrom.hops,
          reach.discoverableFrom.pathLengthMeters,
        ],
      })
    } else {
      rejected.push({
        id: slot.id,
        reasons,
        occupancy,
        hidden,
        routes: reach.discoveryFrontier.map(({ stationId, path, hops, pathLengthMeters }) => ({
          stationId,
          path,
          hops,
          pathLengthMeters,
        })),
      })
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
  const relaxations = candidates.length
    ? []
    : (() => {
        const opts = rejected
          .filter((r) => r.reasons.length === 1 && r.reasons[0] === 'max-steps' && r.routes.length > 0)
          .map((r) => ({
            id: r.id,
            maxSteps: Math.min(...r.routes.map((route) => route.hops)),
          }))
          .filter((r) => r.maxSteps > options.maxSteps)
        if (!opts.length) return []
        const best = Math.min(...opts.map((r) => r.maxSteps))
        return opts
          .filter((r) => r.maxSteps === best)
          .sort((a, b) => compareIds(a.id, b.id))
          .map((r) => ({ id: r.id, changes: { maxSteps: r.maxSteps } }))
      })()
  return {
    status: candidates.length ? 'ok' : 'infeasible',
    candidates,
    rejected,
    reasonCounts,
    relaxations,
    budget,
    scene,
    constraints,
  }
}

export type StationObservation = {
  station: Station
  label: string
  visibility: VisibilityResult
  hopsFromSeated: number | null
  metersFromSeated: number | null
  neighbors: { id: string; label: string; hopsFromSeated: number | null }[]
}

export function observeKeepsakeFromStation(
  snapshot: WorldSnapshot,
  stationId: string,
  spotId: string,
): StationObservation {
  const scene = createHomeScene(snapshot)
  const slot = scene.slots.find((s) => s.id === spotId)
  if (!slot) throw Error('找不到藏匿位置：' + spotId)
  const station = scene.stations.find((s) => s.id === stationId)
  if (!station) throw Error('找不到站位：' + stationId)
  const obstacles = scene.obstacles.filter((o) => o.id !== 'window_keepsake')
  const targetCenter: Point = [
    slot.anchor[0],
    slot.relation === 'hangingAt' ? slot.anchor[1] - keepsakeBounds[1] / 2 : slot.anchor[1] + keepsakeBounds[1] / 2,
    slot.anchor[2],
  ]
  const seen = visibility(obstacles, station.eye, {
    center: targetCenter,
    bounds: keepsakeBounds,
  })
  const reach = queryReach(scene, { fromStation: 'seated', maxSteps: 12 })
  const pathByStation = new Map(reach.reachable.map((r) => [r.stationId, r]))
  const distanceOf = (id: string) => {
    const row = pathByStation.get(id)
    return row ? { hops: row.hops, meters: row.pathLengthMeters } : { hops: null, meters: null }
  }
  const own = distanceOf(stationId)
  const neighborIds = new Set<string>()
  for (const [a, b] of scene.edges ?? []) {
    if (a === stationId) neighborIds.add(b)
    else if (b === stationId) neighborIds.add(a)
  }
  const neighbors = [...neighborIds]
    .sort((a, b) => (distanceOf(a).hops ?? 99) - (distanceOf(b).hops ?? 99) || a.localeCompare(b))
    .map((id) => ({ id, label: stationLabel(id), hopsFromSeated: distanceOf(id).hops }))
  return {
    station,
    label: stationLabel(stationId),
    visibility: seen,
    hopsFromSeated: own.hops,
    metersFromSeated: own.meters,
    neighbors,
  }
}

export function occlusionSummary(result: VisibilityResult): string {
  const total = result.samples.length
  const clear = Math.round(result.ratio * total)
  if (result.state === 'hidden') {
    const blocker = result.blockedBy[0]?.id ?? '障碍物'
    const names: Record<string, string> = {
      home_console: '电视屏幕',
      console_bezel: '电视边框',
      desk_book: '书本',
      desk_cup: '茶杯',
      desk_lamp: '桌灯',
      turntable_player: '唱片机',
      corner_plant: '角落绿植',
      branch_crown: '窗边枝叶',
      window_shelf: '窗边矮柜',
      study_desk: '书桌',
    }
    return `视线 ${clear}/${total}（被${names[blocker] ?? blocker}遮挡）`
  }
  if (result.state === 'partial') return `视线 ${clear}/${total}（部分可见）`
  return `视线 ${clear}/${total}（完全可见）`
}
