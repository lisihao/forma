import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import plugin from '../plugins/actor-vrm/index'
import { inspectGlb, loadStaticGlb } from '../plugins/actor-vrm/static-glb'
import { PluginRegistry } from '../src/plugins/registry'

function triangle(extra: Record<string, unknown> = {}) {
  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0])
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: positions.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 3, 0] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    ...extra,
  }
  const encoded = new TextEncoder().encode(JSON.stringify(doc))
  const length = Math.ceil(encoded.length / 4) * 4
  const bytes = new Uint8Array(12 + 8 + length + 8 + positions.byteLength)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, bytes.length, true)
  view.setUint32(12, length, true)
  view.setUint32(16, 0x4e4f534a, true)
  bytes.fill(32, 20, 20 + length)
  bytes.set(encoded, 20)
  view.setUint32(20 + length, positions.byteLength, true)
  view.setUint32(24 + length, 0x004e4942, true)
  bytes.set(new Uint8Array(positions.buffer), 28 + length)
  return bytes.buffer
}

test('self-contained GLB is normalized and disposed', async () => {
  const model = await loadStaticGlb(triangle())
  const box = new THREE.Box3().setFromObject(model.scene)
  assert.ok(Math.abs(box.min.y) < 1e-6)
  assert.ok(Math.abs(box.max.y - 1.7) < 1e-6)
  assert.ok(Math.abs(model.portraitBounds().max.y - 1.7) < 1e-6)
  const mesh = model.scene.getObjectByProperty('isMesh', true) as THREE.Mesh
  let disposed = false
  mesh.geometry.addEventListener('dispose', () => {
    disposed = true
  })
  model.dispose()
  assert.equal(disposed, true)
})

test('GLB rejects external resources, invalid chunks, cycles and excessive accessors', () => {
  assert.throws(() => inspectGlb(triangle({ images: [{ uri: 'https://example.test/a.png' }] })))
  assert.throws(() => inspectGlb(triangle({ nodes: [{ children: [0] }] })))
  assert.throws(() => inspectGlb(triangle({ accessors: [{ count: 100001 }] })))
  const invalid = triangle()
  new DataView(invalid).setUint32(8, 1, true)
  assert.throws(() => inspectGlb(invalid))
})

test('VRM bytes renamed GLB load as static geometry', async () => {
  const data = readFileSync('public/plugins/actor-vrm/atelier.vrm')
  const model = await loadStaticGlb(Uint8Array.from(data).buffer)
  assert.ok(model.scene.getObjectByProperty('isMesh', true))
  model.dispose()
})

test('plugin validates and mounts GLB and ignores late cancelled load', async () => {
  const registry = new PluginRegistry()
  registry.install(plugin)
  const extension = registry.actors.list().find((entry) => entry.id === 'vrm')!
  const file = new File([triangle()], 'triangle.glb')
  await extension.file!.validate(file, new AbortController().signal)
  assert.equal(extension.file!.accept, '.vrm')
  const root = new THREE.Group()
  let ready!: () => void
  const loaded = new Promise<void>((resolve) => {
    ready = resolve
  })
  const errors: string[] = []
  const mount = (input: File, target: THREE.Group) =>
    registry.actors.mount('vrm', (actor, signal) =>
      actor.mount({
        file: input,
        root: target,
        signal,
        camera: new THREE.PerspectiveCamera(),
        daylight: { center: new THREE.Vector3(), radius: 1 },
        desk: { x: 0, z: 0, top: 0 },
        assets: {} as never,
        request: ready,
        error: (message) => errors.push(message),
      }),
    )!
  const actor = mount(file, root)
  await loaded
  assert.deepEqual(
    actor.call('diagnostics', (a) => a.diagnostics?.()),
    { ready: true, format: 'glb' },
  )
  assert.equal(
    actor.call('canManipulate', (a) => a.canManipulate?.()),
    false,
  )
  assert.equal(root.children.length, 1)
  actor.dispose()
  assert.equal(root.children.length, 0)
  let unblock!: (bytes: ArrayBuffer) => void
  const delayed = new File([triangle()], 'delayed.glb')
  delayed.arrayBuffer = () =>
    new Promise((resolve) => {
      unblock = resolve
    })
  const other = new THREE.Group(),
    cancelled = mount(delayed, other)
  while (!unblock) await new Promise((resolve) => setTimeout(resolve, 0))
  cancelled.dispose()
  unblock(triangle())
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(other.children.length, 0)
  assert.deepEqual(errors, [])
  registry.dispose()
})
