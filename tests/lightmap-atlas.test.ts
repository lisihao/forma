import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { bakeScene } from '../tools/lightmap/scene'
import { lightmapAtlas } from '../src/spatial/lightmap-atlas'

const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

for (const skin of ['jiangnan-study', 'modern-studio'] as const) {
  test(skin + ' baked UVs, shelf margins and shipped assets match the actual room', () => {
    const { json, atlas, hash } = bakeScene(skin)
    const meta = JSON.parse(readFileSync('public/habitat/' + skin + '.json', 'utf8'))
    assert.equal(meta.skin, skin)
    assert.equal(meta.width, 2048)
    assert.equal(meta.height, 2048)
    assert.equal(meta.charts, atlas.rects.length)
    assert.equal(meta.engine, 'CYCLES')
    assert.equal(meta.backend, 'METAL')
    assert.equal(meta.sourceSha256, hash)
    assert.equal(meta.textureSha256, digest('public/habitat/' + skin + '.ktx2'))
    assert.equal(meta.bakerSha256, digest('tools/lightmap/bake.py'))
    assert.ok(meta.diffuseBounces >= 2 && meta.contact.samples > 0 && meta.aoDistance > 0)
    assert.equal(atlas.size, 2048)
    assert.ok(atlas.height <= atlas.size)
    const coverage = new Uint8Array(atlas.size ** 2)
    for (const { x, y, w, h } of atlas.rects) {
      assert.ok(x >= 0 && y >= 0 && x + w <= atlas.size && y + h <= atlas.size)
      assert.ok(w >= atlas.margin * 2 + 3 && h >= atlas.margin * 2 + 3)
      for (let row = y; row < y + h; row++) {
        const start = atlas.size * row + x
        assert.ok(!coverage.subarray(start, start + w).some(Boolean), 'overlapping UV2 charts')
        coverage.fill(1, start, start + w)
        if (row >= y + atlas.margin && row < y + h - atlas.margin)
          coverage.fill(2, start + atlas.margin, start + w - atlas.margin)
      }
    }
    type Surface = { name: string; points: number[][]; indices: number[]; uv: number[] | null }
    const meshes: Surface[] = JSON.parse(json).meshes
    assert.deepEqual(
      meshes.filter((m) => m.uv).map((m) => m.name),
      ['floor', 'plaster', 'joinery', 'desk'],
    )
    assert.equal(meshes.filter((m) => m.name === 'balance-base' && !m.uv).length, 1)
    assert.doesNotMatch(json, /ledger|camera|tasks|income|guide|entry\//)
    for (const { points, indices, uv } of meshes) {
      assert.equal(indices.length % 3, 0)
      assert.ok(indices.every((i) => i >= 0 && i < points.length))
      if (!uv) continue
      assert.equal(uv.length, points.length * 2)
      for (let i = 0; i < uv.length; i += 2) {
        const x = Math.floor(uv[i] * atlas.size),
          y = Math.floor(uv[i + 1] * atlas.size)
        assert.equal(coverage[y * atlas.size + x], 2, 'UVs stay inside the padded chart')
      }
    }
  })
}

test('UV2 assignment preserves the colour UVs and rejects insufficient atlas space', () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  const original = mesh.geometry.attributes.uv.array.slice()
  const inputs = [{ mesh, layout: 'quads' as const, density: 32 }]
  assert.throws(() => lightmapAtlas(inputs, 32), /overflow/)
  assert.throws(() => lightmapAtlas(inputs, 0), /dimensions/)
  assert.equal(lightmapAtlas(inputs, 256).rects.length, 6)
  assert.deepEqual(mesh.geometry.attributes.uv.array, original)
  mesh.geometry.dispose()
  mesh.material.dispose()
})

for (const skin of ['courtyard', 'studio-court'] as const) {
  test(skin + ' has an independent Cycles sky, sun and contact bake with complete UV2 charts', () => {
    const { json, hash, atlas } = bakeScene(skin)
    const meta = JSON.parse(readFileSync('public/habitat/' + skin + '.json', 'utf8'))
    assert.equal(meta.sourceSha256, hash)
    assert.equal(meta.textureSha256, digest('public/habitat/' + skin + '.webp'))
    assert.equal(meta.bakerSha256, digest('tools/lightmap/bake.py'))
    assert.equal(meta.backend, 'METAL')
    assert.ok(meta.sun.samples > 0 && meta.skylight.samples > 0 && meta.contact.samples > 0)
    assert.equal(meta.width, atlas.size)
    assert.equal(meta.encodedHeight, Math.ceil(atlas.height / 64) * 64)
    assert.equal(meta.charts, atlas.rects.length)
    const { meshes } = JSON.parse(json)
    const [lit, occluder] = meshes
    assert.ok(lit.indices.length > 500 && occluder.indices.length > 500)
    assert.ok(
      lit.indices.every(
        (i: number) =>
          lit.uv[2 * i] > 0 &&
          lit.uv[2 * i] < 1 &&
          lit.uv[2 * i + 1] > 0 &&
          lit.uv[2 * i + 1] * atlas.size < meta.encodedHeight,
      ),
    )
    assert.equal(occluder.uv, null)
    assert.deepEqual(
      meshes.slice(2).map((v: { name: string }) => v.name),
      ['wood', 'leaves'],
    )
  })
}
