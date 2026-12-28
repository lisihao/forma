import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { mount, splatPedestal } from '../plugins/actor-splat-gnm/runtime'
import type { ActorContext } from '../src/plugins/types'

const box = (bottom: number) =>
  new THREE.Box3(new THREE.Vector3(-0.35, bottom, -0.18), new THREE.Vector3(0.45, 1.7, 0.22))

test('only finite nonempty bounds strictly above 0.18 m get a support', () => {
  for (const bottom of [-0.1, 0, 0.179, 0.18, NaN, Infinity])
    assert.equal(
      splatPedestal(box(bottom), () => {}),
      undefined,
    )
  assert.equal(
    splatPedestal(new THREE.Box3(), () => {}),
    undefined,
  )
  const support = splatPedestal(box(0.180001), () => {})
  assert.ok(support)
  support.dispose()
})

test('support spans the ground and measured bottom, with deliberate material and shadow flags', () => {
  const support = splatPedestal(box(0.75), () => {})!
  const { mesh } = support
  const bounds = new THREE.Box3().setFromObject(mesh)
  assert.ok(Math.abs(bounds.min.y) < 1e-7)
  assert.ok(Math.abs(bounds.max.y - 0.75) < 1e-7)
  assert.ok(Math.abs(mesh.position.x - 0.05) < 1e-7)
  assert.ok(Math.abs(mesh.position.z - 0.02) < 1e-7)
  assert.equal(mesh.name, 'splat-pedestal')
  assert.equal(mesh.castShadow, true)
  assert.equal(mesh.receiveShadow, true)
  assert.ok(mesh.material.roughness >= 0.9)
  assert.ok(mesh.material.color.r < 0.1 && mesh.material.color.g < 0.1 && mesh.material.color.b < 0.1)
  assert.deepEqual(support.state(), { height: 0.75, visible: true })
  support.dispose()
})

test('an actual mounted actor controls and releases its support exactly once', async () => {
  const bytes = readFileSync('public/plugins/actor-splat-gnm/selfcheck.spz')
  const parent = new THREE.Group()
  const signal = new AbortController()
  const requests: { animate?: number; shadow?: boolean }[] = []
  let ready!: () => void
  let failed!: (error: Error) => void
  const loaded = new Promise<void>((resolve, reject) => {
    ready = resolve
    failed = reject
  })
  const context = {
    root: parent,
    signal: signal.signal,
    file: new File([new Uint8Array(bytes)], 'fixture.spz'),
    renderer: {},
    request: (value = {}) => {
      requests.push(value)
      if ('animate' in value) ready()
    },
    error: (value: string) => failed(Error(value)),
  } as unknown as ActorContext
  const accumulator = { splatEditsSdfTexture: { sdfTexture: new THREE.Texture() } }
  class FakeRenderer extends THREE.Group {
    static emptyOrdering = new THREE.Texture()
    display = accumulator
    current = accumulator
    accumulators = []
    dispose() {}
  }
  class FakeMesh extends THREE.Group {
    initialized = Promise.resolve()
    recolor = new THREE.Color()
    splats = { getNumSplats: () => 3600 }
    context = { lodIndices: { value: new THREE.Texture() } }
    getBoundingBox() {
      return box(0.75)
    }
    dispose() {}
  }
  const spark = {
    SparkRenderer: FakeRenderer,
    SplatMesh: FakeMesh,
    SplatAccumulator: {
      fullScreenQuad: {
        _mesh: new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()),
      },
      emptyTexture: new THREE.Texture(),
    },
    SplatFileType: { SPZ: 'spz' },
  } as unknown as typeof import('@sparkjsdev/spark')
  const actor = mount(context, '', async () => spark)
  await loaded
  assert.deepEqual(actor.pedestal?.(), { height: 0.75, visible: true })
  const mesh = parent.getObjectByName('splat-pedestal') as THREE.Mesh
  assert.ok(mesh)
  let geometries = 0,
    materials = 0
  mesh.geometry.addEventListener('dispose', () => geometries++)
  ;(mesh.material as THREE.Material).addEventListener('dispose', () => materials++)
  const initial = requests.length
  actor.setPedestal?.(true)
  assert.equal(requests.length, initial)
  actor.setPedestal?.(false)
  assert.deepEqual(actor.pedestal?.(), { height: 0.75, visible: false })
  assert.equal(mesh.visible, false)
  actor.setPedestal?.(false)
  assert.equal(requests.length, initial + 1)
  assert.deepEqual(requests.at(-1), { shadow: true })
  actor.setPedestal?.(true)
  assert.equal(mesh.visible, true)
  assert.equal(requests.length, initial + 2)
  actor.dispose()
  actor.dispose()
  actor.setPedestal?.(false)
  assert.equal(requests.length, initial + 2)
  assert.equal(actor.pedestal?.(), undefined)
  assert.equal(parent.getObjectByName('splat-pedestal'), undefined)
  assert.deepEqual({ geometries, materials }, { geometries: 1, materials: 1 })

  // Simulate a host failure after the support has been attached. The same
  // release path must clean it up before reporting the error.
  const failedRoot = new THREE.Group()
  let failureGeometry = 0,
    failureMaterial = 0
  let reportFailure!: (message: string) => void
  const failure = new Promise<string>((resolve) => {
    reportFailure = resolve
  })
  const failedActor = mount(
    {
      ...context,
      root: failedRoot,
      request() {
        const attached = failedRoot.getObjectByName('splat-pedestal') as THREE.Mesh
        assert.ok(attached)
        attached.geometry.addEventListener('dispose', () => failureGeometry++)
        ;(attached.material as THREE.Material).addEventListener('dispose', () => failureMaterial++)
        throw Error('injected host failure')
      },
      error: reportFailure,
    },
    '',
    async () => spark,
  )
  assert.match(await failure, /injected host failure/)
  assert.equal(failedActor.pedestal?.(), undefined)
  assert.equal(failedRoot.getObjectByName('splat-pedestal'), undefined)
  failedActor.dispose()
  assert.deepEqual({ failureGeometry, failureMaterial }, { failureGeometry: 1, failureMaterial: 1 })
})
