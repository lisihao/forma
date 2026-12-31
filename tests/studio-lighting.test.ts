import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { studioRadiance } from '../src/spatial/studio-radiance'
import { floorContact } from '../src/spatial/studio-ground'
import { assemblySchema, compileAssembly, type AssemblyPiece } from '../src/composer/assembly'
import { machinedBox } from '../plugins/widget-assembly/render'
import { createKernel, wasmPath } from '../plugins/material-matsynth/kernel'
import { surfaceDetail } from '../plugins/material-matsynth/surface-detail'

test('the two studio samplers encode the same high-dynamic-range field with different axes', () => {
  const width = 128,
    height = width / 2
  const gl = studioRadiance(width, 'three'),
    raw = studioRadiance(width, 'radiance')
  let high = 0,
    low = Infinity
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = 4 * (width * y + x),
        b = 4 * (width * (height - y - 1) + ((x + width / 4) % width))
      for (let c = 0; c < 3; c++) {
        const value = gl[a + c]
        assert.ok(Math.abs(value - raw[b + c]) < 0.0001)
        high = Math.max(high, value)
        low = Math.min(low, value)
      }
    }
  assert.ok(high > 5 && low >= 0 && high / low > 50)
})

test('machined edges keep the flat-face samples, envelopes and sharp opt-out', () => {
  const piece: AssemblyPiece = {
    at: [0, 0, 0],
    rotate: [0, 0, 0],
    size: [4, 0.1, 3],
    shape: 'box',
    finish: 'concrete',
    radius: 0,
  }
  const config = assemblySchema.parse({
    scale: 1,
    design: {
      parameters: [],
      steps: [{ id: 'a', title: 'Slab', pieces: [{ ...piece, bevel: 0.004 }] }],
    },
  })
  const input = compileAssembly(config).steps[0].pieces[0]
  assert.equal(input.bevel, 0.004)
  for (const bevel of [0, 0.004, undefined]) {
    const geo = machinedBox({ ...piece, bevel })
    geo.computeBoundingBox()
    const size = geo.boundingBox!.getSize(new THREE.Vector3())
    assert.ok(size.distanceTo(new THREE.Vector3(...piece.size)) < 1e-6)
    const normals = geo.getAttribute('normal'),
      n = new THREE.Vector3()
    let softened = 0
    for (let i = 0; i < normals.count; i++) {
      n.fromBufferAttribute(normals, i)
      assert.ok(Math.abs(1 - n.length()) < 1e-5)
      if (n.y > 0 && n.y < 0.995) softened++
    }
    assert.equal(softened > 0, bevel !== 0)
    geo.dispose()
  }
})

test('the ground response follows two feet and excludes the air gap and clear surfaces', () => {
  const scene = new THREE.Group()
  const geometry = new THREE.BoxGeometry(0.2, 0.15, 0.21),
    m = new THREE.MeshBasicMaterial()
  for (const x of [-0.47, 0, 0.47]) {
    const foot = new THREE.Mesh(geometry, m)
    foot.position.set(x, 0.075, 0)
    foot.castShadow = x !== 0
    scene.add(foot)
  }
  const shadow = floorContact(scene, new THREE.Vector3(), 2, 128)
  const data = shadow.image.data as Uint8Array
  assert.ok(data[64 * 128 + 34] < 60 && data[64 * 128 + 94] < 60)
  assert.ok(data[64 * 128 + 64] > 240)
  scene.position.y += 0.6
  const raised = floorContact(scene, new THREE.Vector3(), 2, 128)
  assert.ok((raised.image.data as Uint8Array)[64 * 128 + 34] > 240)
  shadow.dispose()
  raised.dispose()
  geometry.dispose()
  m.dispose()
})

test('Matsynth studio maps differentiate tooling, stone and pores without altering the source', async () => {
  const kernel = await createKernel(readFileSync('public' + wasmPath))
  for (const material of ['concrete', 'brushed_steel', 'oak', 'stone', 'drywall'] as const) {
    const source = { material, size: 64, seed: 33 }
    const raw = { ...source, ...kernel(source), ms: 0 }
    const before = raw.surface.slice()
    const result = surfaceDetail(raw)
    assert.equal(result, surfaceDetail(raw))
    assert.deepEqual(raw.surface, before)
    assert.notDeepEqual(raw.normal, result.normal)
    assert.ok(new Set(result.surface.filter((_, i) => i % 2 === 1)).size > 20)
  }
})
