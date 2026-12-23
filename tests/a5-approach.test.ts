import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFurniture } from '../src/spatial/furniture-page'
import { assemble } from '../src/spatial/upholstery'
import { findSeat, standingSpot, walk } from '../src/spatial/approach'
import type { Actor } from '../src/spatial/interior'
import type { Room } from '../src/spatial/floor'
const items = readFurniture(
  readFileSync('examples/products.html', 'utf8'),
  'https://catalog.example.org/products/catalog',
).items
const room: Room = {
  w: 7,
  d: 7,
  obstacles: [],
  route: [
    { x: 0, z: 2 },
    { x: 7, z: 2 },
  ],
  clearance: 1,
}
const actor = (i: number, yaw: number): Actor => ({
  owner: i + 1,
  alert: false,
  pose: { x: 3.5, z: 3.5, yaw },
  model: assemble(items[i]),
})
for (const i of [0, 1])
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
    test(`catalog ${i} seat yaw ${yaw}`, () => {
      const a = actor(i, yaw),
        c = Math.cos(yaw),
        s = Math.sin(yaw)
      const from = { x: 3.5 + 2.5 * s, z: 3.5 - 2.5 * c }
      const seat = findSeat(room, [a], from, a.owner)
      assert.ok(seat)
      assert.equal(seat.yaw, yaw)
      assert.deepEqual(seat.approach[0], from)
      assert.deepEqual(seat.approach.at(-1), seat.front)
      assert.equal(a.model.pieces[seat.piece].role, 'seat')
      const delta = { x: seat.surface.x - seat.front.x, z: seat.surface.z - seat.front.z }
      assert.ok(Math.hypot(delta.x, delta.z) >= 0.44 && Math.hypot(delta.x, delta.z) < 0.75)
      assert.ok(Math.abs(delta.x * c + delta.z * s) < 1e-8)
      assert.ok(seat.surface.y > 0.28 && seat.surface.y < 0.68)
    })
test('routes around rotated obstacle and may use the marked route', () => {
  const r = { ...room, obstacles: [{ x: 3.5, z: 3.5, w: 1.5, d: 1, yaw: 0.4 }] }
  const start = { x: 1, z: 3.5 },
    end = { x: 6, z: 3.5 },
    p = walk(r, [], start, end)
  assert.equal(p.kind, 'path')
  if (p.kind === 'path') {
    assert.ok(p.points.length > 2)
    assert.deepEqual(p.points[0], start)
    assert.deepEqual(p.points.at(-1), end)
    for (let i = 1; i < p.points.length; i++) {
      const segment = walk(r, [], p.points[i - 1], p.points[i])
      assert.equal(segment.kind, 'path')
      if (segment.kind === 'path') assert.equal(segment.points.length, 2)
    }
  }
  assert.equal(walk(room, [], { x: 1, z: 2 }, { x: 6, z: 2 }).kind, 'path')
})
test('unreachable wall, blocked start, and invalid input do not produce paths', () => {
  const r = { ...room, obstacles: [{ x: 3.5, z: 3.5, w: 0.5, d: 7, yaw: 0 }] }
  assert.equal(walk(r, [], { x: 1, z: 3 }, { x: 6, z: 3 }).kind, 'unknown')
  assert.equal(walk(r, [], { x: 3.5, z: 3 }, { x: 6, z: 3 }).kind, 'unknown')
  assert.throws(() => walk(room, [], { x: NaN, z: 0 }, { x: 1, z: 1 }))
  assert.throws(() => walk(room, [], { x: 1, z: 1 }, { x: 2, z: 2 }, -1))
})
test('no remaining seats and ground seat are rejected', () => {
  const a = actor(0, 0),
    from = { x: 3.5, z: 1 }
  a.model = { ...a.model, pieces: a.model.pieces.filter((p) => p.role !== 'seat') }
  assert.equal(findSeat(room, [a], from, a.owner), undefined)
  const b = actor(0, 0)
  b.model = {
    ...b.model,
    pieces: b.model.pieces.map((p) => (p.role === 'seat' ? { ...p, y: 0.08 } : p)),
  }
  assert.equal(findSeat(room, [b], from, b.owner), undefined)
})
test('actor and overhanging cushion obstruct, nearby standing point remains safe', () => {
  const a = actor(0, 0),
    seat = a.model.pieces.find((p) => p.role === 'seat')!
  a.model = {
    ...a.model,
    pieces: [...a.model.pieces, { ...seat, role: 'pillow', x: 2, z: -1.5, w: 0.7, d: 0.7, y: 0.4 }],
  }
  const near = { x: 5.5, z: 2 },
    spot = standingSpot(room, [a], near)
  assert.ok(spot)
  assert.notDeepEqual(spot, near)
  assert.equal(walk(room, [a], near, { x: 6, z: 1 }).kind, 'unknown')
})
test('blocked sofa frontage cannot be reached', () => {
  const a = actor(0, 0),
    r = { ...room, obstacles: [{ x: 3.5, z: 2, w: 5, d: 0.5, yaw: 0 }] }
  // Surround the seat behind an impenetrable divider.
  const divider = { ...r, obstacles: [{ x: 3.5, z: 2, w: 7, d: 0.5, yaw: 0 }] }
  assert.equal(findSeat(divider, [a], { x: 3.5, z: 1 }, a.owner), undefined)
})

test('pillows occupying seat fronts prevent sitting', () => {
  const a = actor(0, 0)
  const pillows = a.model.pieces
    .filter((p) => p.role === 'seat')
    .map((p) => ({ ...p, role: 'pillow' as const, y: p.y + 0.3, h: 0.4, d: p.d }))
  a.model = { ...a.model, pieces: [...a.model.pieces, ...pillows] }
  assert.equal(findSeat(room, [a], { x: 3.5, z: 1 }, a.owner), undefined)
})
test('tilted and rotated cushion surface follows its real top plane', () => {
  const a = actor(0, 0)
  a.model = {
    ...a.model,
    pieces: a.model.pieces.map((p) =>
      p.role === 'seat' ? { ...p, yaw: 0.12, tilt: 0.06, roll: 0.03 } : p,
    ),
  }
  const seat = findSeat(room, [a], { x: 3.5, z: 1 }, a.owner)
  assert.ok(seat)
  const p = a.model.pieces[seat.piece],
    x = seat.surface.x - a.pose.x - p.x,
    z = seat.surface.z - a.pose.z - p.z
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw),
    ct = Math.cos(p.tilt),
    st = Math.sin(p.tilt),
    cr = Math.cos(p.roll),
    sr = Math.sin(p.roll)
  const ux = c * cr,
    uz = s * cr,
    vx = -c * sr * ct - s * st,
    vz = -s * sr * ct + c * st,
    wx = c * sr * st - s * ct,
    wz = s * sr * st + c * ct
  const dy = seat.surface.y - p.y
  const along = ux * x + sr * dy + uz * z,
    depth = wx * x - cr * st * dy + wz * z,
    height = vx * x + cr * ct * dy + vz * z
  const puff = Math.min(p.puff, Math.min(p.w, p.h, p.d) * 0.33)
  const expected =
    p.h / 2 - puff * (1 - (1 - (along / (p.w / 2)) ** 2) * (1 - (depth / (p.d / 2)) ** 2))
  assert.ok(Math.abs(expected - height) < 1e-9)
})
