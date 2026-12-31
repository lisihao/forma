import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { brickPattern } from '../plugins/material-matsynth/brick-pattern'
import { architecturalFinish } from '../plugins/material-matsynth/architectural'
import { MaterialLibrary } from '../plugins/material-matsynth/library'
import { assemblySchema } from '../src/composer/assembly'

test('brick uses running bond and metre-scale repeats with disposable GLB-compatible texture', async () => {
  const side = 128
  const albedo = new Uint8Array(side * side * 4).fill(150)
  const source = new THREE.DataTexture(albedo, side, side, THREE.RGBAFormat)
  const pattern = brickPattern(source, 0xcc8877)
  assert.deepEqual(pattern.repeat.toArray(), [1 / 0.44, 1 / 0.15])
  const pixel = (x: number, y: number) => [
    ...(pattern.image.data as Uint8Array).slice((y * side + x) * 4, (y * side + x) * 4 + 3),
  ]
  assert.deepEqual(pixel(0, 0), [194, 184, 171])
  assert.notDeepEqual(pixel(12, 20), pixel(0, 0))
  assert.deepEqual(pixel(32, 70), [194, 184, 171])
  assert.notDeepEqual(pixel(32, 20), pixel(32, 70))
  pattern.dispose()
  assert.doesNotThrow(() =>
    assemblySchema.parse({
      scale: 1,
      design: {
        parameters: [],
        steps: [
          { id: 'walls', title: '墙', pieces: [{ size: [2, 2, 0.2], at: [0, 1, 0], finish: 'brick' }] },
        ],
      },
    }),
  )
  const ctrl = new AbortController()
  const library = new MaterialLibrary(async (names) =>
    names.map((material) => ({
      material,
      size: side,
      seed: 7,
      ms: 0,
      albedo,
      normal: new Uint8Array(side * side * 4),
      surface: new Uint8Array(side * side * 2),
    })),
  )
  library.enable()
  library.configure({ size: side, seed: 7 })
  const lease = architecturalFinish(
    { signal: ctrl.signal, request() {} },
    'brick',
    { tint: 0xcc8877 },
    library,
  )
  const preview = lease.material.map!
  assert.ok(preview instanceof THREE.DataTexture)
  assert.deepEqual(preview.repeat.toArray(), pattern.repeat.toArray())
  let previewDisposals = 0
  preview.addEventListener('dispose', () => previewDisposals++)
  await new Promise((resolve) => setImmediate(resolve))
  assert.notEqual(lease.material.map, preview)
  assert.equal(lease.material.map?.name, 'Forma running-bond brick (0.22 × 0.075 m)')
  assert.ok(lease.material.map instanceof THREE.DataTexture)
  let disposed = 0
  lease.material.map!.addEventListener('dispose', () => disposed++)
  lease.dispose()
  assert.equal(disposed, 1)
  assert.equal(previewDisposals, 1)
  ctrl.abort()
})
