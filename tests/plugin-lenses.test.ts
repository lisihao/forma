import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { builtinLenses } from '../src/plugins/builtin-lenses'
import type { LensExtension } from '../src/plugins/types'
import { PluginRegistry } from '../src/plugins/registry'
import { createRoomLens } from '../src/spatial/room-lens'
import { displayScale, lensScale } from '../src/spatial/camera-profile'

test('registered lens parameters reach the optical resolve and disable falls back', () => {
  const registry = new PluginRegistry()
  for (const plugin of builtinLenses) assert.equal(registry.install(plugin), true)
  assert.deepEqual(
    registry.lenses.list().map((lens) => lens.id),
    ['clean', 'handheld-real', 'cinema', 'film', 'natural'],
  )
  const custom: LensExtension = { id: 'test-optic', title: 'Test', mode: 2, barrel: 0.08 }
  assert.equal(
    registry.install({
      id: 'test-plugin',
      apiVersion: 1,
      version: '0.1.0',
      title: 'Test',
      description: 'Test optic',
      register(host) {
        const entry = host.lenses.register(custom)
        return () => entry.dispose()
      },
    }),
    true,
  )
  let shader: THREE.ShaderMaterial | undefined
  const renderer = {
    extensions: { has: () => true },
    getContext: () => ({
      RENDERBUFFER: 0,
      RGBA16F: 1,
      SAMPLES: 2,
      getInternalformatParameter: () => [0],
    }),
    setRenderTarget() {},
    render(mesh: THREE.Mesh) {
      const material = mesh.material as THREE.ShaderMaterial
      if (material?.uniforms?.cameraMode) shader = material
    },
    getDrawingBufferSize(size: THREE.Vector2) {
      return size.set(100, 100)
    },
    readRenderTargetPixelsAsync: () => new Promise(() => {}),
    toneMappingExposure: 1,
  } as unknown as THREE.WebGLRenderer
  const camera = new THREE.PerspectiveCamera()
  const room = createRoomLens(renderer, camera, () => {})!
  room.meter.setCamera(custom.id, registry.lenses.get(custom.id))
  room.render(new THREE.Scene(), 0, true)
  assert.equal(shader?.uniforms.cameraMode.value, 2)
  assert.equal(shader?.uniforms.distortion.value, 0.08)
  assert.notEqual(room.meter.status().state, 'off')
  const scale = displayScale(0.9, 0.4, custom.barrel)
  assert.ok(Math.abs(scale * lensScale(0.9 * scale, 0.4 * scale, custom.barrel) - 1) < 0.0001)
  assert.equal(registry.disable('test-plugin'), true)
  assert.equal(registry.lenses.get(custom.id), undefined)
  room.meter.setCamera(custom.id, registry.lenses.get(custom.id))
  room.render(new THREE.Scene(), 0, false)
  assert.equal(shader?.uniforms.cameraMode.value, 0)
  assert.equal(room.meter.status().state, 'off')
  room.dispose()
  registry.dispose()
  assert.equal(registry.lenses.list().length, 0)
})
