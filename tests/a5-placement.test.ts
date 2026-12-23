import test from 'node:test'
import assert from 'node:assert/strict'
import { assessShape, type Pose } from '../src/spatial/footprint'
import { defaultSearch, jointPlacement, searchPoses, verifyPlacement } from '../src/spatial/placement'
import type { Room } from '../src/spatial/floor'
const room: Room = {
  w: 4,
  d: 4,
  obstacles: [],
  route: [
    { x: 0, z: 2 },
    { x: 4, z: 2 },
  ],
  clearance: 1,
}
const shape = { w: 1, d: 1 }
const search = { ...defaultSearch, axis: 'z' as const, extra: 0.1, error: 0.01, limit: 1000 }
test('axis movement finds exact route adjacency and refuses blocked origin', () => {
  const origin = { x: 1, z: 2, yaw: 0 },
    result = searchPoses(room, shape, origin, search)
  assert.ok(result.candidates.length)
  assert.notDeepEqual(result.candidates[0].pose, origin)
  assert.ok(Math.abs(result.candidates[0].travel - 1.11) < 1e-8)
  assert.ok(result.candidates.every((c) => verifyPlacement(room, shape, c.pose, search).ok))
  assert.ok(result.examined <= search.limit)
})
test('touching and uncertainty are distinguished', () => {
  const pose = { x: 0.5, z: 1, yaw: 0 }
  assert.equal(verifyPlacement(room, shape, pose, { extra: 0, error: 0 }).ok, true)
  assert.equal(verifyPlacement(room, shape, pose, { extra: 0, error: 0.01 }).ok, false)
  assert.equal(
    verifyPlacement({ ...room, obstacles: [{ x: 1.5, z: 1, w: 1, d: 1, yaw: 0 }] }, shape, pose, {
      extra: 0,
      error: 0,
    }).ok,
    true,
  )
  assert.equal(
    verifyPlacement({ ...room, obstacles: [{ x: 1.49, z: 1, w: 1, d: 1, yaw: 0 }] }, shape, pose, {
      extra: 0,
      error: 0,
    }).ok,
    false,
  )
})
test('asymmetric overhang and 64 parts respect room and obstacles', () => {
  const overhang = { w: 1, d: 1, parts: [{ x: 1, z: 0, w: 1, d: 1, yaw: 0 }] }
  assert.equal(
    verifyPlacement({ ...room, route: [] }, overhang, { x: 3, z: 1, yaw: 0 }, { extra: 0, error: 0 })
      .ok,
    false,
  )
  const many = {
    w: 1,
    d: 1,
    parts: Array.from({ length: 64 }, () => ({ x: 0, z: 0, w: 1, d: 1, yaw: 0 })),
  }
  assert.equal(
    verifyPlacement({ ...room, route: [] }, many, { x: 1, z: 1, yaw: 0 }, { extra: 0, error: 0 }).ok,
    true,
  )
})
test('joint placement reports unknown for one slot, deterministic for permutations', () => {
  const narrow: Room = { w: 1, d: 1, obstacles: [], route: [], clearance: 0 }
  const a = { id: 'a', shape, prefer: { x: 0.5, z: 0.5, yaw: 0 } },
    b = { ...a, id: 'b' }
  const s = { ...defaultSearch, limit: 1000, radius: 1, step: 0.1, quarterTurn: false, error: 0 }
  assert.equal(jointPlacement(narrow, [a, b], s).kind, 'unknown')
  const wide = { ...narrow, w: 2 }
  assert.deepEqual(jointPlacement(wide, [a, b], s), jointPlacement(wide, [b, a], s))
  assert.equal(jointPlacement(wide, [a, b], s).kind, 'proposal')
})
test('seeded arbitrary routes and rotated parts independently agree', () => {
  let seed = 481516
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32
  for (let i = 0; i < 80; i++) {
    const r: Room = {
      w: 5,
      d: 5,
      obstacles: [],
      route: [
        { x: rand() * 5, z: rand() * 5 },
        { x: rand() * 5, z: rand() * 5 },
      ],
      clearance: rand(),
    }
    const pose: Pose = { x: rand() * 5, z: rand() * 5, yaw: rand() * 6 }
    const piece = { w: 0.3 + rand(), d: 0.3 + rand() }
    const a = assessShape(r, piece, pose),
      b = verifyPlacement(r, piece, pose, { extra: 0, error: 0 })
    assert.equal(b.ok, a.fits)
    assert.ok(Math.abs(b.margin - (a.gap - r.clearance / 2)) < 1e-7)
  }
})

test('tiny grid step stays bounded and reports truncation', () => {
  const s = { ...search, step: 0.000001, radius: 3 }
  const result = searchPoses(room, shape, { x: 1, z: 2, yaw: 0 }, s)
  assert.ok(result.examined <= s.limit)
  assert.equal(result.truncated, true)
  assert.throws(() => searchPoses(room, shape, { x: 1, z: 2, yaw: 0 }, { ...s, limit: 999 }))
  assert.throws(() =>
    jointPlacement(
      room,
      [
        { id: 'a', shape, prefer: { x: 1, z: 1, yaw: 0 } },
        { id: 'a', shape, prefer: { x: 2, z: 1, yaw: 0 } },
      ],
      search,
    ),
  )
})
