import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorldAssetLoader, modelAsset } from '../src/studio/world-assets'
import { solids } from '../src/spatial/space-contract'

const sofa = '/objects/forma-sofa-pbr.glb'
test('world assets cache in-flight and completed imports and reject unapproved paths', async () => {
  const bytes = new Uint8Array(await readFile(new URL('../public' + sofa, import.meta.url)))
  const calls: string[] = []
  const loader = createWorldAssetLoader(async (path) => {
    calls.push(path)
    return bytes
  })
  const [one, two] = await Promise.all([loader.object(sofa), loader.object(sofa)])
  assert.strictEqual(one, two)
  assert.strictEqual(await loader.object(sofa), one)
  assert.ok(one.parts.length > 1)
  assert.ok(one.parts.some((p) => p.primitives.some((v) => v.material?.baseColorTexture)))
  await assert.rejects(loader.object('/objects/other.glb'), /不支持/)
  await assert.rejects(loader.character('/guide/other.fgm'), /不支持/)
  assert.deepEqual(calls, [sofa])
})

test('failed loads can be retried without caching the error', async () => {
  const bytes = new Uint8Array(await readFile(new URL('../public' + sofa, import.meta.url)))
  let count = 0
  const loader = createWorldAssetLoader(async () => {
    if (++count === 1) throw Error('unavailable')
    return bytes
  })
  await assert.rejects(loader.object(sofa), /unavailable/)
  assert.ok((await loader.object(sofa)).parts.length > 1)
  assert.equal(count, 2)
})

test('untextured model preserves each part geometry, position, and color', () => {
  const model = solids([
    { role: 'base', x: 1, y: 1, z: 0, w: 2, h: 1, d: 1, color: 0x123456 },
    { role: 'leg', x: -1, y: 0.5, z: 0, w: 0.2, h: 1, d: 0.2, color: 0x987654 },
  ])
  const asset = modelAsset(model)
  assert.equal(asset.parts.length, 2)
  assert.equal(asset.parts[0].primitives[0].color, 0x123456)
  assert.equal(asset.parts[1].primitives[0].color, 0x987654)
  const vertices = asset.parts[0].primitives[0].positions
  const xs = Array.from(vertices).filter((_, i) => i % 3 === 0)
  assert.ok(Math.abs(Math.min(...xs)) < 1e-5)
  assert.ok(Math.abs(Math.max(...xs) - 2) < 1e-5)
})
