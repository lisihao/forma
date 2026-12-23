import { test } from 'node:test'
import assert from 'node:assert/strict'
import { levelGauge } from '../src/composer/level-gauge'

test('grounded fixed frame and strictly linear liquid surface across levels and details', () => {
  for (const detail of ['low', 'high'] as const)
    for (const level of [0, 0.001, 0.1, 0.25, 0.5, 0.75, 1]) {
      const mesh = levelGauge(level, 0x16869a, 14, detail)
      assert.deepEqual(mesh, levelGauge(level, 0x16869a, 14, detail))
      assert.ok(mesh.length <= 12)
      let min = Infinity,
        max = -Infinity,
        triangles = 0
      for (const p of mesh) {
        assert.ok(Number.isInteger(p.color) && p.color >= 0 && p.color <= 0xffffff)
        assert.equal(p.positions.length, p.normals.length)
        assert.equal(p.indices.length % 3, 0)
        triangles += p.indices.length / 3
        for (const i of p.indices) assert.ok(i < p.positions.length / 3)
        for (let i = 0; i < p.positions.length; i += 3) {
          const [x, y, z] = p.positions.slice(i, i + 3)
          assert.ok([x, y, z].every(Number.isFinite))
          assert.ok(Math.abs(x) <= 0.72 && Math.abs(z) <= 0.72)
          min = Math.min(min, y)
          max = Math.max(max, y)
          const n = Math.hypot(p.normals[i], p.normals[i + 1], p.normals[i + 2])
          assert.ok(Math.abs(n - 1) < 1e-5)
        }
      }
      assert.ok(Math.abs(min) < 1e-6)
      assert.ok(Math.abs(max - 2.1) < 1e-6)
      assert.ok(triangles <= (detail === 'low' ? 1500 : 5000), `${detail}: ${triangles}`)
      const liquid = mesh.find((p) => p.geometryKey.startsWith('gauge:liquid:'))
      if (level === 0) assert.equal(liquid, undefined)
      else {
        assert.ok(liquid)
        assert.equal(liquid.color, 0x16869a)
        const ys = Array.from(liquid.positions).filter((_, i) => i % 3 === 1)
        assert.ok(Math.abs(Math.min(...ys) - 0.235) < 1e-6)
        assert.ok(Math.abs(Math.max(...ys) - (0.235 + 1.6 * level)) < 1e-6)
      }
      const frame = mesh
        .filter((p) => !p.geometryKey.startsWith('gauge:liquid:'))
        .flatMap((p) => [...p.positions])
      const baseline = levelGauge(0, 0x16869a, 14, detail).flatMap((p) => [...p.positions])
      assert.deepEqual(frame, baseline)
    }
})

test('rejects invalid data and honors requested color and seed', () => {
  for (const level of [-0.01, 1.01, NaN, Infinity])
    assert.throws(() => levelGauge(level, 0, 0), /Level/)
  for (const color of [-1, 0x1000000, 1.5, NaN]) assert.throws(() => levelGauge(0.5, color, 0), /color/)
  for (const seed of [-1, 0x100000000, 1.5, NaN]) assert.throws(() => levelGauge(0.5, 0, seed), /seed/)
  assert.throws(() => levelGauge(0.5, 0, 0, 'bad' as 'high'), /detail/)
  assert.notDeepEqual(levelGauge(0.5, 0xff0000, 1), levelGauge(0.5, 0x00ff00, 1))
  assert.notDeepEqual(levelGauge(0.5, 0xff0000, 1), levelGauge(0.5, 0xff0000, 2))
})
