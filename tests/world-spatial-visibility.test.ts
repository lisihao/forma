import assert from 'node:assert/strict'
import test from 'node:test'
import { intersects, segmentHit } from '../src/world-spatial/geometry'
import { visibility } from '../src/world-spatial/visibility'
import type { Box, Obstacle } from '../src/world-spatial/schema'

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)
const box = (center: Box['center'], bounds: Box['bounds'], yaw?: number): Box => ({
  center,
  bounds,
  yaw,
})
const obstacle = (
  id: string,
  center: Box['center'],
  bounds: Box['bounds'],
  yaw?: number,
): Obstacle => ({
  ...box(center, bounds, yaw),
  id,
  kind: 'fixture',
})

test('slab intersections give true 3D points and segment fractions', () => {
  const ray = { from: [0, 0, 0] as const, to: [4, 0, 0] as const }
  const hit = segmentHit(
    { from: [...ray.from], to: [...ray.to] },
    obstacle('screen', [2, 0, 0], [1, 2, 2]),
  )!
  assert.equal(hit.id, 'screen')
  assert.deepEqual(hit.hitPoint, [1.5, 0, 0])
  assert.equal(hit.t, 0.375)
  assert.equal(
    segmentHit({ from: [0, 2, 0], to: [4, 2, 0] }, obstacle('screen', [2, 0, 0], [1, 2, 2])),
    undefined,
  )
  assert.equal(
    segmentHit({ from: [0, 0, 0], to: [1.5, 0, 0] }, obstacle('screen', [2, 0, 0], [1, 2, 2])),
    undefined,
  )
  assert.equal(
    segmentHit({ from: [1.5, 0, 0], to: [0, 0, 0] }, obstacle('screen', [2, 0, 0], [1, 2, 2])),
    undefined,
  )
  assert.equal(
    segmentHit({ from: [2, 0, 0], to: [2, 0, 0] }, obstacle('screen', [2, 0, 0], [1, 2, 2])),
    undefined,
  )
  assert.equal(
    segmentHit({ from: [2, 0, 0], to: [4, 0, 0] }, obstacle('screen', [2, 0, 0], [1, 2, 2]))?.t,
    0,
  )
})

test('rotated boxes use their actual orientation for both ray and occupancy overlap', () => {
  const rotated = obstacle('rotated', [0, 0, 0], [2, 2, 0.2], Math.PI / 2)
  const hit = segmentHit({ from: [-2, 0, 0], to: [2, 0, 0] }, rotated)!
  near(hit.hitPoint[0], -0.1)
  near(hit.t, 0.475)
  const corner = visibility([], [-2, 0, 0], rotated).samples[1].ray.to
  near(corner[0], -0.1)
  near(corner[2], 1)
  assert.equal(intersects(rotated, box([0, 0, 0.9], [0.1, 1, 0.1])), true)
  assert.equal(intersects(rotated, box([0.5, 0, 0], [0.1, 1, 0.1])), false)
  assert.equal(intersects(box([0, 0, 0], [1, 1, 1]), box([1, 0, 0], [1, 1, 1])), false)
  assert.equal(intersects(box([0, 0, 0], [1, 1, 1]), box([0, 1, 0], [1, 1, 1])), false)
  assert.equal(intersects(box([0, 0, 0], [1, 1, 1]), box([0.999, 0, 0], [1, 1, 1])), true)
})

test('visibility distinguishes full, partial and hidden, with independent ray evidence', () => {
  const target = {
    id: 'target',
    center: [4, 0, 0] as [number, number, number],
    bounds: [2, 2, 2] as [number, number, number],
  }
  const eye: [number, number, number] = [0, 0, 0]
  const clear = visibility([], eye, target)
  assert.equal(clear.state, 'visible')
  assert.equal(clear.ratio, 1)
  assert.equal(clear.samples.length, 9)
  assert.equal(clear.distanceMeters, 4)
  const partial = visibility([obstacle('post', [2, 0, 0], [0.2, 0.5, 0.5])], eye, target)
  assert.equal(partial.state, 'partial')
  assert.equal(partial.visible, true)
  assert.equal(partial.ratio, 8 / 9)
  assert.equal(partial.blockedBy[0].id, 'post')
  near(partial.blockedBy[0].t, 0.475)
  const hidden = visibility([obstacle('wall', [2, 0, 0], [0.2, 10, 10])], eye, target)
  assert.equal(hidden.state, 'hidden')
  assert.equal(hidden.ratio, 0)
  assert.equal(hidden.visible, false)
  assert.equal(
    hidden.samples.every((sample) => sample.blockedBy[0].id === 'wall'),
    true,
  )
  assert.equal(visibility([obstacle('target', [2, 0, 0], [1, 10, 10])], eye, target).state, 'visible')
  assert.equal(
    visibility([obstacle('post', [2, 0, 0], [0.2, 0.5, 0.5])], eye, target, 'center').state,
    'hidden',
  )
})

test('nearest blockers sort by distance then stable ID, inputs are validated', () => {
  const obstacles = [
    obstacle('z', [2, 0, 0], [1, 1, 1]),
    obstacle('b', [1, 0, 0], [1, 1, 1]),
    obstacle('a', [1, 0, 0], [1, 1, 1]),
  ]
  const target = {
    center: [4, 0, 0] as [number, number, number],
    bounds: [1, 1, 1] as [number, number, number],
  }
  const result = visibility(obstacles, [0, 0, 0], target, 'center')
  assert.deepEqual(
    result.blockedBy.map((h) => h.id),
    ['a', 'b', 'z'],
  )
  assert.throws(() => visibility(obstacles, [NaN, 0, 0], target))
  assert.throws(() => visibility(obstacles, [0, 0, 0], { ...target, bounds: [0, 1, 1] }))
  assert.throws(() =>
    segmentHit({ from: [0, 0, 0], to: [1, 1, 1] }, obstacle('bad', [0, 0, 0], [1, 1, 1], Infinity)),
  )
})
