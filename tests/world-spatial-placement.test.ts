import assert from 'node:assert/strict'
import test from 'node:test'
import { queryOccupancy } from '../src/world-spatial/occupancy'
import { queryPlacement } from '../src/world-spatial/placement'
import type {
  Obstacle,
  PlacementQuery,
  PlacementSlot,
  Point,
  SpatialScene,
} from '../src/world-spatial/schema'

const targetBounds: Point = [0.2, 0.2, 0.2]
const table: Obstacle = { id: 'table', kind: 'surface', center: [4, 0.5, 0], bounds: [2, 1, 2] }
const slot: PlacementSlot = {
  id: 'slot',
  supportId: 'table',
  relation: 'on',
  anchor: [4, 1, 0],
  clearance: [1, 2, 1],
}
const query: PlacementQuery = {
  itemBounds: targetBounds,
  hiddenFrom: 'a',
  discoverableWithin: { fromStation: 'a' },
}
const station = (id: string, position: Point, eye: Point) => ({ id, position, eye })
const scene = (): SpatialScene => ({
  stations: [station('a', [0, 0, 0], [0, 1.1, 0]), station('b', [3, 0, 0], [3, 1.1, 0])],
  edges: [['a', 'b']],
  slots: [slot],
  obstacles: [table, { id: 'screen', kind: 'wall', center: [2, 1, 0], bounds: [0.2, 2, 2] }],
})

test('local footprints and hanging relations determine occupancy', () => {
  const cup: Obstacle = {
    id: 'cup',
    kind: 'cup',
    center: [4, 1.1, 0],
    bounds: targetBounds,
    movable: true,
    support: { kind: 'on', targetId: 'table' },
  }
  const other: Obstacle = { ...cup, id: 'other', center: [4.8, 1.1, 0] }
  assert.deepEqual(queryOccupancy([table, cup, other], slot, targetBounds).occupiedBy, ['cup'])
  assert.equal(queryOccupancy([table, other], slot, targetBounds).available, true)
  const hook: Obstacle = { id: 'hook', kind: 'hook', center: [0, 3, 0], bounds: [0.1, 0.1, 0.1] }
  const hanging: Obstacle = {
    id: 'ornament',
    kind: 'ornament',
    center: [2, 2, 0],
    bounds: targetBounds,
    movable: true,
    support: { kind: 'hangingAt', targetId: 'hook' },
  }
  const hookSlot: PlacementSlot = {
    id: 'hook-slot',
    supportId: 'hook',
    relation: 'hangingAt',
    anchor: [0, 3, 0],
    clearance: [1, 1, 1],
  }
  assert.deepEqual(queryOccupancy([hook, hanging], hookSlot, targetBounds).occupiedBy, ['ornament'])
  assert.equal(queryOccupancy([hook], hookSlot, targetBounds).available, true)
})

test('placement rejects missing or inadequate support, clearance and immovable overlaps', () => {
  const wall: Obstacle = { id: 'fixed', kind: 'fixture', center: [4, 1.1, 0], bounds: targetBounds }
  const input = scene()
  const slots: PlacementSlot[] = [
    { ...slot, id: 'missing', supportId: 'absent' },
    { ...slot, id: 'outside', anchor: [5, 1, 0] },
    { ...slot, id: 'small', clearance: [0.1, 2, 1] },
    { ...slot, id: 'blocked' },
  ]
  const result = queryPlacement({ ...input, slots, obstacles: [...input.obstacles!, wall] }, query)
  const reasons = (id: string) => result.rejected.find((row) => row.id === id)!.reasons
  assert.equal(result.status, 'infeasible')
  assert.ok(reasons('missing').includes('missing-support'))
  assert.ok(reasons('outside').includes('outside-support'))
  assert.ok(reasons('small').includes('insufficient-clearance'))
  assert.ok(reasons('blocked').includes('fixed-obstacle'))
  assert.deepEqual(result.rejected.find((row) => row.id === 'blocked')?.occupancy?.fixedBlockers, [
    'fixed',
  ])
  assert.deepEqual(result.relaxations, [])
})

test('hypothetical moving an occupant cannot use that occupant as hiding evidence', () => {
  const body: Obstacle = {
    id: 'box',
    kind: 'box',
    center: [4, 1.1, 0],
    bounds: [1, 1, 1],
    movable: true,
    support: { kind: 'on', targetId: 'table' },
  }
  const input = { ...scene(), obstacles: [table, body] }
  const result = queryPlacement(input, { ...query, requireUnoccupied: false })
  assert.equal(result.status, 'infeasible')
  assert.ok(result.rejected[0].reasons.includes('visible-from-origin'))
  assert.equal(result.rejected[0].hidden?.ratio, 1)
  assert.deepEqual(result.rejected[0].occupancy?.occupiedBy, ['box'])
})

test('placement records missing geometry and path data and rejects malformed queries', () => {
  const input = scene()
  const noGeometry = queryPlacement({ ...input, obstacles: undefined }, query)
  assert.equal(noGeometry.status, 'infeasible')
  assert.deepEqual(noGeometry.rejected[0].reasons, ['missing-geometry'])
  assert.equal(noGeometry.reasonCounts['missing-geometry'], 1)
  const noPath = queryPlacement({ ...input, edges: undefined }, query)
  assert.ok(noPath.rejected[0].reasons.includes('missing-path-data'))
  assert.equal(noPath.reasonCounts['missing-path-data'], 1)
  assert.deepEqual(noPath.relaxations, [])
  for (const itemBounds of [
    [0, 1, 1],
    [NaN, 1, 1],
    [1, Infinity, 1],
  ])
    assert.throws(() => queryPlacement(input, { ...query, itemBounds } as PlacementQuery))
  assert.throws(() =>
    queryPlacement(input, { ...query, discoverableWithin: { fromStation: 'a', maxSteps: -1 } }),
  )
  assert.throws(() => queryPlacement(input, { ...query, itemId: 'screen' }))
})

test('dual budgets propose the smallest single-constraint change for each useful route', () => {
  const input = scene()
  input.stations = [
    station('a', [0, 0, 0], [0, 1.1, 0]),
    station('high', [1, 0, 10], [0, 1.1, 0]),
    station('low1', [0.6, 0, 0], [0, 1.1, 0]),
    station('low2', [1.4, 0, 0], [0, 1.1, 0]),
    station('b', [2, 0, 0], [3, 1.1, 0]),
  ]
  input.edges = [
    ['a', 'high'],
    ['high', 'b'],
    ['a', 'low1'],
    ['low1', 'low2'],
    ['low2', 'b'],
  ]
  const result = queryPlacement(input, {
    ...query,
    discoverableWithin: {
      fromStation: 'a',
      maxSteps: 2,
      maxDistanceMeters: 2,
    },
  })
  assert.equal(result.status, 'infeasible')
  assert.deepEqual(result.rejected[0].reasons, ['joint-budget'])
  assert.deepEqual(result.relaxations, [
    { id: 'slot', changes: { maxDistanceMeters: 2 * Math.hypot(1, 10) } },
    { id: 'slot', changes: { maxSteps: 3 } },
  ])
  for (const relaxation of result.relaxations) {
    const replay = queryPlacement(input, {
      ...query,
      discoverableWithin: {
        fromStation: 'a',
        maxSteps: 2,
        maxDistanceMeters: 2,
        ...relaxation.changes,
      },
    })
    assert.equal(replay.status, 'ok')
  }
})
