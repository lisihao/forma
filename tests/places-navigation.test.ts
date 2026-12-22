import test from 'node:test'
import assert from 'node:assert/strict'
import { pathTo, walk, walkable, type MapArea, type XZ } from '../src/places/navigation.ts'

const empty: MapArea = { bounds: { x0: 0, x1: 7.6, z0: 0, z1: 7.6 }, blocks: [] }
const near = (a: number, b: number, epsilon = 1e-5) =>
  assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`)
function pathIsClear(area: MapArea, start: XZ, path: XZ[], radius = 0.2) {
  let previous = start
  for (const end of path) {
    assert.ok(walkable(area, end, radius))
    for (let i = 1; i <= 120; i++)
      assert.ok(
        walkable(
          area,
          {
            x: previous.x + ((end.x - previous.x) * i) / 120,
            z: previous.z + ((end.z - previous.z) * i) / 120,
          },
          radius,
        ),
        JSON.stringify({ previous, end, i }),
      )
    previous = end
  }
}

test('bounds and circle radius constrain motion; wall tangency and zero radius are supported', () => {
  assert.equal(walkable(empty, { x: 0.2, z: 2 }), true)
  assert.equal(walkable(empty, { x: 0.19, z: 2 }), false)
  assert.equal(walkable(empty, { x: 0, z: 2 }, 0), true)
  const p = walk(empty, { x: 1, z: 1 }, { x: -10, z: 2 })
  near(p.x, 0.2)
  near(p.z, 3)
  assert.deepEqual(walk(empty, { x: -1, z: 1 }, { x: 1, z: 0 }), { x: -1, z: 1 })
})

test('continuous large motion cannot tunnel and slides along a rotated block', () => {
  const area: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 0.4, d: 4, yaw: Math.PI / 4 }] }
  const start = { x: 1, z: 3.8 },
    end = walk(area, start, { x: 5, z: 0 })
  assert.ok(end.x < 5.9)
  assert.ok(Math.abs(end.z - start.z) > 0.2, 'remaining motion should slide along the wall')
  assert.ok(walkable(area, end))
  // Yaw follows x=cos(x)+sin(z), z=-sin(x)+cos(z).
  const rotation: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 3, d: 0.4, yaw: Math.PI / 4 }] }
  assert.equal(walkable(rotation, { x: 4.6, z: 3.0 }, 0.05), false)
  assert.equal(walkable(rotation, { x: 4.6, z: 4.6 }, 0.05), true)
  const axis: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 0.2, d: 7.6 }] }
  const stopped = walk(axis, { x: 1, z: 3 }, { x: 6, z: 0 })
  assert.ok(stopped.x <= 3.5 + 1e-5)
  assert.ok(walkable(axis, stopped))
})

test('exactly tangent motion remains free, including zero-radius movement', () => {
  const area: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 1, d: 2 }] }
  const p = walk(area, { x: 3.1, z: 1 }, { x: 0, z: 5 })
  near(p.x, 3.1)
  near(p.z, 6)
  const q = walk(area, { x: 3.3, z: 1 }, { x: 0, z: 5 }, 0)
  near(q.x, 3.3)
  near(q.z, 6)
})

test('a diagonal route rounds an obstacle and every smoothed segment remains traversable', () => {
  const area: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 1.5, d: 3, yaw: 0.45 }] }
  const start = { x: 1, z: 3.8 },
    goal = { x: 6.6, z: 3.8 },
    path = pathTo(area, start, goal)
  assert.ok(path.length >= 2)
  near(path.at(-1)!.x, goal.x)
  near(path.at(-1)!.z, goal.z)
  pathIsClear(area, start, path)
  assert.ok(path.length < 12, 'visible waypoints should be smoothed')
})

test('blocked goals approach the object from the reachable side; sealed rooms remain unreachable', () => {
  const table: MapArea = { ...empty, blocks: [{ x: 4, z: 4, w: 1.6, d: 1.2 }] }
  const start = { x: 1, z: 4 },
    path = pathTo(table, start, { x: 4, z: 4 })
  assert.ok(path.length > 0)
  const end = path.at(-1)!
  assert.ok(Math.hypot(end.x - 4, end.z - 4) < 0.83, JSON.stringify(end))
  pathIsClear(table, start, path)
  const wall: MapArea = { ...empty, blocks: [{ x: 3.8, z: 3.8, w: 0.3, d: 7.6 }] }
  assert.deepEqual(pathTo(wall, { x: 1, z: 3 }, { x: 6, z: 3 }), [])
  const clamped = pathTo(empty, { x: 1, z: 1 }, { x: 30, z: 1 })
  near(clamped.at(-1)!.x, 7.4)
})

test('rejects non-finite inputs and invalid geometry before doing work', () => {
  assert.throws(() => walkable(empty, { x: NaN, z: 0 }))
  assert.throws(() => walk(empty, { x: 1, z: 1 }, { x: Infinity, z: 1 }))
  assert.throws(() => pathTo(empty, { x: 1, z: 1 }, { x: 1, z: NaN }))
  assert.throws(() => walkable(empty, { x: 1, z: 1 }, -1))
  assert.throws(() => walkable({ ...empty, blocks: [{ x: 2, z: 2, w: -1, d: 1 }] }, { x: 1, z: 1 }))
  assert.throws(() =>
    pathTo({ ...empty, bounds: { x0: 1, x1: 0, z0: 0, z1: 1 } }, { x: 0, z: 0 }, { x: 1, z: 1 }),
  )
})

test('representative seven metre rooms return repeated routes within a bounded time', () => {
  const area: MapArea = {
    ...empty,
    blocks: [
      { x: 3, z: 3.5, w: 1.4, d: 1.8, yaw: 0.3 },
      { x: 5.5, z: 5, w: 1, d: 1 },
    ],
  }
  const t = performance.now()
  for (let i = 0; i < 8; i++) assert.ok(pathTo(area, { x: 1, z: 3 }, { x: 6.7, z: 3 }).length > 0)
  const elapsed = performance.now() - t
  assert.ok(elapsed < 3000, `8 routes took ${elapsed.toFixed(1)} ms`)
})
