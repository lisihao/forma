import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createKernel, materials, parameters, wasmPath } from '../plugins/material-matsynth/kernel'

const bytes = new Uint8Array(readFileSync('public' + wasmPath))
const synth = await createKernel(bytes)
test('Matsynth ABI follows the pinned solid order and has no network or runtime imports', () => {
  const source = readFileSync('third_party/matsynth/src/solid.rs', 'utf8')
  const names = Array.from(source.matchAll(/^    \w+ = "([a-z_]+)",$/gm), (x) => x[1])
  assert.equal(names.length, 27)
  assert.deepEqual(names, materials)
  const module = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const { synthesize } = new WebAssembly.Instance(module).exports
  assert.equal(typeof synthesize, 'function')
  if (typeof synthesize !== 'function') throw Error('synthesize missing')
  for (const args of [
    [27, 16, 0],
    [0, 0, 0],
    [0, 4097, 0],
    [-1, 16, 0],
  ])
    assert.equal(synthesize(...args), 0)
  const recipe = { material: 'pine', size: 16, seed: 3 }
  for (const bad of [
    { size: 0 },
    { size: 4097 },
    { size: 1.5 },
    { seed: NaN },
    { seed: 2 ** 53 },
    { material: 'x' },
  ])
    assert.throws(() => parameters({ ...recipe, ...bad }), RangeError)
})

test('All solids bake non-empty, stable maps, including non-power-of-two sizes', () => {
  for (const material of materials) {
    const recipe = { material, size: 61, seed: -5 }
    const first = synth(recipe)
    const saved = first.albedo.slice()
    const next = synth({ ...recipe, seed: 0 })
    assert.equal(first.surface.length, 61 * 61 * 2)
    assert.ok(first.albedo.some((v, i) => i % 4 !== 3 && v > 0))
    assert.ok(first.normal.every((v, i) => i % 4 !== 2 || v >= 128))
    assert.ok(first.surface.some((v, i) => i % 2 === 1 && v > 0))
    assert.deepEqual(first.albedo, saved)
    assert.deepEqual(first, synth(recipe))
    assert.notDeepEqual(first, next, material)
  }
})

test('OpenGL normals follow wrapped height gradients along both axes', () => {
  const size = 257
  const { normal, surface } = synth({ material: 'linen', size, seed: 42 })
  let steep = 0
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const height = (x: number, y: number) =>
        surface[2 * (((y + size) % size) * size + ((x + size) % size))]
      const dx = height(x - 1, y) - height(x + 1, y)
      const dy = height(x, y + 1) - height(x, y - 1)
      const i = (y * size + x) * 4
      if (Math.abs(dx) > 5 && Math.abs(dy) > 5) {
        assert.equal(Math.sign(normal[i] - 127.5), Math.sign(dx))
        assert.equal(Math.sign(normal[i + 1] - 127.5), Math.sign(dy))
        steep++
      }
    }
  assert.ok(steep > 5000)
})
