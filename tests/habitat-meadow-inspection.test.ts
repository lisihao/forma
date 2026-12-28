import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createRenderInspection } from '../src/spatial/render-inspection'

function fixture() {
  const scene = new THREE.Scene()
  const background = new THREE.Color('tan')
  scene.background = background
  const sky = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  sky.name = 'coastal-sky'
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3))
  const material = new THREE.MeshBasicMaterial()
  const mesh = new THREE.Mesh(geometry, material)
  scene.add(sky, mesh)
  const camera = new THREE.PerspectiveCamera()
  let current: THREE.WebGLRenderTarget | null = null
  let onRender: (scene: THREE.Scene) => void = () => {}
  const renderer = {
    autoClear: false,
    shadowMap: { enabled: true },
    getRenderTarget: () => current,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => {
      current = target
    },
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(128, 64),
    render: (s: THREE.Scene) => onRender(s),
  }
  return {
    scene,
    background,
    sky,
    mesh,
    geometry,
    material,
    camera,
    renderer,
    inspection: createRenderInspection(renderer as unknown as THREE.WebGLRenderer),
    setRender: (fn: (scene: THREE.Scene) => void) => {
      onRender = fn
    },
  }
}

test('depth based modes use original scene and restore renderer state', () => {
  const f = fixture()
  for (const mode of ['normal', 'depth', 'ao'] as const) {
    let calls = 0
    f.setRender((scene) => {
      calls++
      if (calls === 1) {
        assert.equal(scene, f.scene)
        assert.equal(f.mesh.geometry, f.geometry)
        assert.equal(f.mesh.material, f.material)
        assert.equal(f.sky.visible, false)
        assert.ok(f.renderer.getRenderTarget()?.depthTexture)
      } else assert.notEqual(scene, f.scene)
    })
    f.inspection.render(f.scene, f.camera, mode)
    assert.equal(calls, 2)
    assert.equal(f.scene.background, f.background)
    assert.equal(f.sky.visible, true)
    assert.equal(f.renderer.autoClear, false)
    assert.equal(f.renderer.shadowMap.enabled, true)
    assert.equal(f.renderer.getRenderTarget(), null)
  }
  f.inspection.dispose()
})

test('wireframe reuses temporary geometry and restores state on errors and release', () => {
  const f = fixture()
  let temporary: THREE.BufferGeometry | undefined
  let releases = 0
  f.setRender((scene) => {
    if (scene !== f.scene) return
    assert.equal(f.material.wireframe, true)
    assert.notEqual(f.mesh.geometry, f.geometry)
    if (temporary) assert.equal(f.mesh.geometry, temporary)
    else {
      temporary = f.mesh.geometry
      temporary.addEventListener('dispose', () => releases++)
    }
  })
  f.inspection.render(f.scene, f.camera, 'wireframe')
  f.inspection.render(f.scene, f.camera, 'wireframe')
  assert.equal(releases, 0)
  assert.equal(f.mesh.geometry, f.geometry)
  assert.equal(f.material.wireframe, false)
  f.setRender(() => {
    throw new Error('draw failed')
  })
  assert.throws(() => f.inspection.render(f.scene, f.camera, 'wireframe'), /draw failed/)
  assert.equal(f.mesh.geometry, f.geometry)
  assert.equal(f.material.wireframe, false)
  assert.equal(f.sky.visible, true)
  assert.equal(f.renderer.shadowMap.enabled, true)
  f.setRender(() => {})
  f.inspection.render(f.scene, f.camera, 'depth')
  assert.equal(releases, 1)
  f.inspection.dispose()
  f.inspection.dispose()
  assert.throws(() => f.inspection.render(f.scene, f.camera, 'normal'), /disposed/)
})

test('dispose releases owned render resources exactly once', () => {
  const f = fixture()
  let target: THREE.WebGLRenderTarget | null = null
  let quad: THREE.Mesh | undefined
  let targetDisposals = 0,
    geometryDisposals = 0,
    materialDisposals = 0
  f.setRender((scene) => {
    if (scene === f.scene) target = f.renderer.getRenderTarget()
    else quad = scene.children[0] as THREE.Mesh
  })
  f.inspection.render(f.scene, f.camera, 'normal')
  assert.ok(target)
  assert.ok(quad)
  ;(target as THREE.WebGLRenderTarget).addEventListener('dispose', () => targetDisposals++)
  quad.geometry.addEventListener('dispose', () => geometryDisposals++)
  ;(quad.material as THREE.Material).addEventListener('dispose', () => materialDisposals++)
  f.inspection.dispose()
  f.inspection.dispose()
  assert.deepEqual([targetDisposals, geometryDisposals, materialDisposals], [1, 1, 1])
})
