import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { exportForgeGLB } from '../plugins/forge-sculta/export'
import { createLibrary, schema } from '../plugins/forge-sculta/artifact'
import { importGlb } from '../src/spatial/glb'

const read = async (path: string) =>
  new Uint8Array(await readFile(new URL('../public' + path, import.meta.url)))
for (const [design, count] of [
  ['espresso-pot', 14],
  ['mini-pavilion', 89],
] as const) {
  test(`${design} preserves geometry, names and binary; edits are isolated`, async () => {
    const original = await read(`/plugins/forge-sculta/${design}.glb`)
    const asset = await createLibrary(read).model(design)
    assert.equal(asset.parts.length, count)
    const config = schema.parse({ design, turn: 5, position: [0.2, 0.2] })
    assert.deepEqual(new Uint8Array(await exportForgeGLB(config, read)), original)
    const name = asset.parts[0].name
    const changed = await exportForgeGLB(
      {
        ...config,
        partEdits: [{ part: name, tint: 'copper', matter: 'brushed_steel', roughness: 0.3 }],
      },
      read,
    )
    const restored = await importGlb(new Uint8Array(changed), { identityMode: 'file-only' })
    assert.deepEqual(
      restored.parts.map((p) => p.name),
      asset.parts.map((p) => p.name),
    )
    for (let i = 0; i < count; i++)
      for (let j = 0; j < asset.parts[i].primitives.length; j++) {
        const a = asset.parts[i].primitives[j],
          b = restored.parts[i].primitives[j]
        assert.deepEqual(b.positions, a.positions)
        assert.deepEqual(b.normals, a.normals)
        assert.deepEqual(b.indices, a.indices)
        if (i > 0) assert.deepEqual(b.material, a.material)
      }
    assert.notDeepEqual(restored.parts[0].primitives[0].material, asset.parts[0].primitives[0].material)
    assert.equal(restored.parts[0].primitives[0].material?.roughnessFactor, 0.3)
    assert.equal(restored.parts[0].primitives[0].material?.metallicFactor, 0.8)
    const bin = (data: Uint8Array) =>
      data.subarray(
        20 + new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(12, true),
      )
    assert.deepEqual(bin(new Uint8Array(changed)), bin(original))
    await assert.rejects(
      exportForgeGLB({ ...config, partEdits: [{ part: 'not-a-part', tint: 'copper' }] }, read),
      /未知部件/,
    )
    await assert.rejects(
      exportForgeGLB(config, async (path) => {
        const data = await read(path)
        if (path.endsWith('.glb')) data[data.length - 1] ^= 1
        return data
      }),
      /摘要|GLB/,
    )
  })
}

test('verified packed Sculta design exports without scene pose', async () => {
  const recorded = JSON.parse(
    new TextDecoder().decode(await read('/plugins/forge-sculta/apple-spindle.json')),
  )
  const config = schema.parse({ design: recorded.design, turn: 7, position: [0.2, -0.2] })
  const source = await createLibrary(read).model(config.design)
  const data = new Uint8Array(await exportForgeGLB(config, read))
  const result = await importGlb(data, { identityMode: 'file-only' })
  assert.equal(result.digest, source.digest)
  assert.deepEqual(
    result.parts.map((p) => p.name),
    source.parts.map((p) => p.name),
  )
})
