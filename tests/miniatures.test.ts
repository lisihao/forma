import { test } from 'node:test'
import assert from 'node:assert/strict'
import { miniature, quantityModel } from '../src/composer/miniatures'
import { Color } from 'three'
const styles = ['tower', 'vessel', 'stack', 'grove', 'exhibit'] as const

test('all styles and detail levels are bounded, valid, reproducible, and materially batched', () => {
  for (const style of styles)
    for (const detail of ['low', 'high'] as const)
      for (const height of [0.45, 1.7, 3.8]) {
        const mesh = miniature(style, height, 0x497f84, 42, detail),
          again = miniature(style, height, 0x497f84, 42, detail)
        assert.deepEqual(mesh, again)
        assert.ok(mesh.length >= 3 && mesh.length <= 20, `${style} ${mesh.length}`)
        let low = Infinity,
          high = -Infinity,
          triangles = 0
        for (const p of mesh) {
          assert.equal(p.positions.length, p.normals.length)
          assert.equal(p.indices.length % 3, 0)
          triangles += p.indices.length / 3
          for (const index of p.indices) assert.ok(index < p.positions.length / 3)
          for (let i = 0; i < p.positions.length; i += 3) {
            const [x, y, z] = p.positions.slice(i, i + 3)
            assert.ok([x, y, z].every(Number.isFinite))
            assert.ok(Math.abs(x) <= 0.72 && Math.abs(z) <= 0.72)
            low = Math.min(low, y)
            high = Math.max(high, y)
            const n = Math.hypot(p.normals[i], p.normals[i + 1], p.normals[i + 2])
            assert.ok(Math.abs(n - 1) < 1e-5)
          }
        }
        assert.ok(Math.abs(low) < 1e-6)
        assert.ok(Math.abs(high - height) < 1e-6)
        assert.ok(
          triangles <= (detail === 'low' ? 1600 : 15000),
          `${style} ${detail}: ${triangles} triangles`,
        )
      }
})

test('seed and color change the model and invalid parameters are rejected', () => {
  for (const style of styles)
    assert.notDeepEqual(miniature(style, 1, 0x629a8c, 1), miniature(style, 1, 0x629a8c, 2))
  assert.notDeepEqual(miniature('vessel', 1, 0x629a8c, 1), miniature('vessel', 1, 0xaa4733, 1))
  for (const height of [0, 0.449, 3.81, NaN, Infinity])
    assert.throws(() => miniature('tower', height, 0, 0), /Height/)
  for (const color of [-1, 0x1000000, NaN, 2.5])
    assert.throws(() => miniature('tower', 1, color, 0), /color/)
  for (const seed of [-1, 2 ** 32, NaN, 1.5])
    assert.throws(() => miniature('tower', 1, 0, seed), /seed/)
  assert.throws(() => miniature('bad' as 'tower', 1, 0, 0), /style/)
  assert.throws(() => miniature('tower', 1, 0, 0, 'bad' as 'high'), /detail/)
})

test('four consecutive demo seeds generate distinct tower silhouettes in both detail levels', () => {
  for (const detail of ['low', 'high'] as const) {
    const variants = Array.from({ length: 4 }, (_, i) =>
      miniature('tower', 1.8, 0x427e88, 3109 + i * 7949, detail),
    )
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++)
        assert.notDeepEqual(
          variants[i].map((p) => p.positions),
          variants[j].map((p) => p.positions),
        )
    for (const m of variants) {
      assert.ok(m.length <= 20, `materials ${m.length}`)
      assert.ok(m.reduce((n, p) => n + p.indices.length / 3, 0) <= (detail === 'low' ? 1600 : 15000))
    }
  }
  const pots = Array.from({ length: 3 }, (_, i) => miniature('vessel', 1, 0x92b0a4, 3109 + i * 7949))
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++)
      assert.notDeepEqual(
        pots[i].map((p) => p.positions),
        pots[j].map((p) => p.positions),
      )
})

test('quantity models show each parcel and stay grounded and bounded for every count', () => {
  const color = 0x528092
  for (const variant of ['carton', 'crate', 'unit'] as const)
    for (const detail of ['low', 'high'] as const) {
      let lastHeight = 0
      for (let count = 0; count <= 24; count++) {
        const mesh = quantityModel(count, color, 1, variant, detail)
        assert.deepEqual(mesh, quantityModel(count, color, 1, variant, detail))
        assert.ok(mesh.length <= 20)
        const shade = new Color(color)
          .lerp(
            new Color(variant === 'carton' ? 0xc49a61 : variant === 'crate' ? 0x99734f : 0xc1c0ac),
            variant === 'carton' ? 0.75 : variant === 'crate' ? 0.8 : 0.4,
          )
          .getHex()
        const body = mesh.find((p) => p.color === shade)
        assert.equal(body?.indices.length ?? 0, count * 36, `${variant} ${count}`)
        let minY = Infinity,
          maxY = -Infinity
        for (const p of mesh)
          for (let i = 0; i < p.positions.length; i += 3) {
            const [x, y, z] = p.positions.slice(i, i + 3)
            assert.ok([x, y, z].every(Number.isFinite))
            assert.ok(Math.abs(x) <= 0.72 && Math.abs(z) <= 0.72)
            minY = Math.min(minY, y)
            maxY = Math.max(maxY, y)
          }
        assert.equal(minY, 0)
        assert.ok(maxY <= 3.8 && maxY >= lastHeight)
        lastHeight = maxY
        assert.ok(
          mesh.reduce((n, p) => n + p.indices.length / 3, 0) <= (detail === 'low' ? 1600 : 15000),
        )
      }
    }
  for (const count of [-1, 25, 1.5, NaN, Infinity])
    assert.throws(() => quantityModel(count, 0, 0, 'carton'), /Count/)
  assert.throws(() => quantityModel(1, -1, 0, 'carton'), /color/)
  assert.throws(() => quantityModel(1, 0, -1, 'carton'), /seed/)
  assert.throws(() => quantityModel(1, 0, 0, 'bad' as 'carton'), /variant/)
  assert.throws(() => quantityModel(1, 0, 0, 'carton', 'bad' as 'low'), /detail/)
})
