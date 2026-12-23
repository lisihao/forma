import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { config, type Lens } from '../src/places/camera'

const lens: Lens = { at: [0, 1.6, 4], yaw: 0, pitch: 0, fov: 42, sky: 'coast' }
const spot = {
  at: [0, 3, 1] as [number, number, number],
  aim: [0, 1.6, 0] as [number, number, number],
  lux: 280,
  angle: 33,
}

test('camera retains its legacy ABI and encodes virtual spots only when requested', () => {
  assert.equal(config(lens, 100, 80, false).length, 14)
  const lit = config({ ...lens, lights: { ambient: 20, spots: [spot] } }, 100, 80, false)
  assert.equal(lit.length, 24)
  assert.deepEqual(Array.from(lit.slice(14, 16)), [20, 1])
  assert.deepEqual(Array.from(lit.slice(22)), [280, 33])
  assert.equal(config({ ...lens, lights: { ambient: 20, spots: [] } }, 100, 80, false).length, 16)
})

test('virtual spots reject invalid ranges and degenerate aim', () => {
  for (const lights of [
    { ambient: -1, spots: [] },
    { ambient: 20, spots: Array(5).fill(spot) },
    { ambient: 20, spots: [{ ...spot, angle: 90 }] },
    { ambient: 20, spots: [{ ...spot, lux: NaN }] },
    { ambient: 20, spots: [{ ...spot, aim: spot.at }] },
  ])
    assert.throws(() => config({ ...lens, lights }, 100, 80, false), /灯光参数无效/)
})
