import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { builtinLensDefinitions } from '../src/plugins/builtin-lenses'
import { lightMeter, resolveLens } from '../src/spatial/light-meter'
import { createRoomLens } from '../src/spatial/room-lens'

test('world finishes reach the existing resolve and clean disables them', () => {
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
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(100, 100),
    readRenderTargetPixelsAsync: () => new Promise(() => {}),
    toneMappingExposure: 1,
  } as unknown as THREE.WebGLRenderer
  const room = createRoomLens(renderer, new THREE.PerspectiveCamera(), () => {})!
  const scene = new THREE.Scene()
  for (const [id, expected] of [
    ['cinema', 1],
    ['film', 2],
    ['natural', 3],
    ['clean', 0],
    ['handheld-real', 0],
  ] as const) {
    const lens = builtinLensDefinitions.find((item) => item.id === id)!
    assert.equal(room.meter.setCamera(id, lens), true)
    room.render(scene, 0, true)
    assert.equal(shader?.uniforms.finish.value, expected)
    assert.equal(shader?.uniforms.cameraMode.value, lens.mode)
  }
  assert.match(shader!.fragmentShader, /finish<\.5 && !deepFocus/)
  assert.match(shader!.fragmentShader, /#include <tonemapping_fragment>/)
  assert.match(shader!.fragmentShader, /gl_FragCoord\.xy/)
  assert.equal(resolveLens('missing').id, 'clean')
  assert.throws(
    () =>
      resolveLens('bad', { id: 'bad', title: 'Bad', mode: 2, barrel: 0, finish: 'invalid' as never }),
    /Invalid lens optics/,
  )
  room.dispose()
})

test('changing only a plugin finish resets the optical resolve', () => {
  const renderer = {
    setRenderTarget() {},
    render() {},
    readRenderTargetPixelsAsync: () => new Promise(() => {}),
  } as unknown as THREE.WebGLRenderer
  // The meter is independently usable by plugin-defined lenses.
  const lens = { id: 'custom', title: 'Custom', mode: 2 as const, barrel: 0 }
  const meter = lightMeter(renderer, new THREE.Texture(), () => {})
  assert.equal(meter.setCamera('custom', { ...lens, finish: 'cinema' }), true)
  assert.equal(meter.setCamera('custom', { ...lens, finish: 'natural' }), true)
  assert.equal(meter.optics.finish, 'natural')
  assert.equal(meter.setCamera('custom', { ...lens, finish: 'natural' }), false)
  meter.dispose()
})
