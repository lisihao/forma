import assert from 'node:assert/strict'
import test from 'node:test'
import type { Point, SpatialScene } from '../src/world-spatial/schema'
import { queryReach } from '../src/world-spatial/reach'

const station = (id: string, position: Point) => ({
  id,
  position,
  eye: [position[0], position[1] + 1, position[2]] as Point,
})

test('uses a shorter route in metres when a shorter-hop route exceeds the distance budget', () => {
  const scene: SpatialScene = {
    stations: [
      station('a', [0, 0, 0]),
      station('high', [1, 0, 10]),
      station('b', [2, 0, 0]),
      station('low1', [0.6, 0, 0]),
      station('low2', [1.4, 0, 0]),
    ],
    edges: [
      ['a', 'high'],
      ['high', 'b'],
      ['a', 'low1'],
      ['low1', 'low2'],
      ['low2', 'b'],
    ],
    obstacles: [],
    slots: [],
  }
  const shortestHops = queryReach(scene, { fromStation: 'a' }).reachable.find(
    (route) => route.stationId === 'b',
  )!
  assert.deepEqual(shortestHops.path, ['a', 'high', 'b'])
  assert.equal(shortestHops.hops, 2)
  assert.ok(shortestHops.pathLengthMeters > 20)
  const shortDistance = queryReach(scene, { fromStation: 'a', maxSteps: 3, maxDistanceMeters: 3 })
  const b = shortDistance.reachable.find((route) => route.stationId === 'b')!
  assert.deepEqual(b.path, ['a', 'low1', 'low2', 'b'])
  assert.equal(b.hops, 3)
  assert.equal(b.pathLengthMeters, 2)
  assert.equal(shortDistance.stepRule, 'graph-hops')
  assert.equal(shortDistance.maxDistanceMeters, 3)
  assert.equal(
    queryReach(scene, { fromStation: 'a', maxSteps: 2, maxDistanceMeters: 3 }).reachable.some(
      (route) => route.stationId === 'b',
    ),
    false,
  )
})

test('returns the first clear sight, exact route and frontier beyond the hop budget', () => {
  const scene: SpatialScene = {
    stations: [station('start', [0, 0, 0]), station('near', [1, 0, 0]), station('far', [3, 0, 0])],
    edges: [
      ['start', 'near'],
      ['near', 'far'],
    ],
    obstacles: [{ id: 'wall', kind: 'wall', center: [2, 1, 0], bounds: [0.4, 2, 2] }],
    slots: [],
  }
  const target = { center: [4, 1, 0] as Point, bounds: [0.2, 0.2, 0.2] as Point }
  const short = queryReach(scene, { fromStation: 'start', maxSteps: 1 }, target)
  assert.equal(short.discoverableFrom, null)
  assert.equal(short.reason, 'over-budget')
  assert.equal(short.discoveryFrontier.length, 1)
  assert.deepEqual(short.discoveryFrontier[0].path, ['start', 'near', 'far'])
  assert.equal(short.discoveryFrontier[0].pathLengthMeters, 3)
  const reached = queryReach(scene, { fromStation: 'start', maxSteps: 2, maxDistanceMeters: 3 }, target)
  assert.equal(reached.discoverableFrom?.stationId, 'far')
  assert.equal(reached.discoverableFrom?.hops, 2)
  assert.equal(reached.discoverableFrom?.visibility.ratio, 1)
  assert.equal(reached.discoverableFrom?.visibility.blockedBy.length, 0)
  assert.equal(reached.reason, undefined)
})

test('returns clear missing-data reasons and rejects invalid budgets and station definitions', () => {
  const scene: SpatialScene = {
    stations: [station('a', [0, 0, 0]), station('b', [1, 0, 0])],
    edges: [['a', 'b']],
    obstacles: [],
    slots: [],
  }
  assert.equal(
    queryReach({ ...scene, edges: undefined }, { fromStation: 'a' }).reason,
    'missing-path-data',
  )
  assert.equal(queryReach({ ...scene, edges: [] }, { fromStation: 'a' }).reason, 'missing-path-data')
  assert.equal(
    queryReach({ ...scene, edges: [['a', 'missing']] }, { fromStation: 'a' }).reason,
    'missing-path-data',
  )
  assert.equal(queryReach(scene, { fromStation: 'missing' }).reason, 'unknown-station')
  const target = { center: [3, 1, 0] as Point, bounds: [0.1, 0.1, 0.1] as Point }
  const noGeometry = queryReach({ ...scene, obstacles: undefined }, { fromStation: 'a' }, target)
  assert.equal(noGeometry.reason, 'missing-geometry')
  assert.equal(noGeometry.reachable.length, 2)
  for (const maxSteps of [-1, 1.5, Infinity, NaN])
    assert.throws(() => queryReach(scene, { fromStation: 'a', maxSteps }))
  for (const maxDistanceMeters of [-1, Infinity, NaN])
    assert.throws(() => queryReach(scene, { fromStation: 'a', maxDistanceMeters }))
  assert.throws(() =>
    queryReach({ ...scene, stations: [scene.stations[0], scene.stations[0]] }, { fromStation: 'a' }),
  )
})

test('edge and station declaration order cannot change equal route choices', () => {
  const scene: SpatialScene = {
    stations: [
      station('s', [0, 0, 0]),
      station('x', [1, 0, 1]),
      station('y', [1, 0, -1]),
      station('end', [2, 0, 0]),
    ],
    edges: [
      ['s', 'x'],
      ['x', 'end'],
      ['s', 'y'],
      ['y', 'end'],
    ],
    obstacles: [],
    slots: [],
  }
  const first = queryReach(scene, { fromStation: 's' })
  const reversed = queryReach(
    { ...scene, stations: [...scene.stations].reverse(), edges: [...scene.edges!].reverse() },
    { fromStation: 's' },
  )
  assert.deepEqual(first, reversed)
  assert.deepEqual(first.reachable.find((r) => r.stationId === 'end')?.path, ['s', 'x', 'end'])
})

test('discovery keeps both hop and distance trade-offs when only the destination has sight', () => {
  const scene: SpatialScene = {
    stations: [
      station('a', [0, 0, 0]),
      station('high', [1, 0, 10]),
      { ...station('b', [2, 0, 0]), eye: [3, 1, 0] as Point },
      station('low1', [0.6, 0, 0]),
      station('low2', [1.4, 0, 0]),
    ].map((s) => (s.id === 'b' ? s : { ...s, eye: [0, 1, 0] as Point })),
    edges: [
      ['a', 'high'],
      ['high', 'b'],
      ['a', 'low1'],
      ['low1', 'low2'],
      ['low2', 'b'],
    ],
    obstacles: [{ id: 'wall', kind: 'wall', center: [2, 1, 0], bounds: [0.4, 2, 2] }],
    slots: [],
  }
  const target = { center: [4, 1, 0] as Point, bounds: [0.2, 0.2, 0.2] as Point }
  const result = queryReach(scene, { fromStation: 'a', maxSteps: 1, maxDistanceMeters: 1 }, target)
  assert.equal(result.reason, 'over-budget')
  assert.deepEqual(
    result.discoveryFrontier.map((route) => route.hops),
    [2, 3],
  )
  assert.ok(result.discoveryFrontier[0].pathLengthMeters > 20)
  assert.equal(result.discoveryFrontier[1].pathLengthMeters, 2)
  const reached = queryReach(scene, { fromStation: 'a', maxSteps: 3, maxDistanceMeters: 2 }, target)
  assert.deepEqual(reached.discoverableFrom?.path, ['a', 'low1', 'low2', 'b'])
})

test('a target visible at the origin needs zero hops and blocked sight remains explicit', () => {
  const scene: SpatialScene = {
    stations: [station('a', [0, 0, 0]), station('b', [0, 0, 1])],
    edges: [['a', 'b']],
    obstacles: [],
    slots: [],
  }
  const target = { center: [4, 1, 0] as Point, bounds: [0.2, 0.2, 0.2] as Point }
  const result = queryReach(scene, { fromStation: 'a', maxSteps: 0, maxDistanceMeters: 0 }, target)
  assert.deepEqual(result.discoverableFrom?.path, ['a'])
  assert.equal(result.discoverableFrom?.pathLengthMeters, 0)
  const blocked = queryReach(
    { ...scene, obstacles: [{ id: 'wall', kind: 'wall', center: [2, 1, 0], bounds: [0.4, 3, 10] }] },
    { fromStation: 'a' },
    target,
  )
  assert.equal(blocked.reason, 'no-clear-sight')
  assert.equal(blocked.discoverableFrom, null)
  assert.deepEqual(blocked.discoveryFrontier, [])
})
