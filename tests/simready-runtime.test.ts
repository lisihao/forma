import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import test from 'node:test'
import * as THREE from 'three'
import island from '../examples/habitat/island-beacon.world.json'
import { AssetHub } from '../src/assets-hub/store'
import { simreadyStore } from '../src/assets-hub/simready'
import { modelKey, readSimreadyModel, type GlbConfig } from '../src/assets-hub/simready-glb'
import { decodeSimready, mountSimready } from '../src/assets-hub/simready-widget'
import { assembleAssets, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { readHabitat, type HabitatView } from '../src/composer/habitat'
import type { WidgetContext } from '../src/plugins/types'
import { habitatPlayerPaths, packageHabitat } from '../src/composer/portable'
import { syntheticGlb } from './simready-fixture'

const uri = 'asset://nvidia-simready/appliance_kettle_electric_a01@1'
const bytes = syntheticGlb()
const sha256 = createHash('sha256').update(bytes).digest('hex')
const pin = { source: uri, sha256, bytes: bytes.length }
const cached = {
  bytes: new Uint8Array(bytes),
  sha256,
  size: [0.2, 0.3, 0.4] as [number, number, number],
}
const runtime =
  '<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"></head>' +
  '<script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>'
const global = (name: string, value: unknown) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  return () =>
    previous
      ? Object.defineProperty(globalThis, name, previous)
      : Reflect.deleteProperty(globalThis, name)
}
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

test('offline model reading validates provenance, bytes and self-contained GLB', async () => {
  let network = 0
  const restores = [
    global('location', { protocol: 'file:' }),
    global('fetch', () => {
      network++
      throw Error('network')
    }),
  ]
  try {
    await assert.rejects(readSimreadyModel(uri), /未找到/)
    const loaded = await readSimreadyModel(uri, pin, async () => cached)
    assert.deepEqual(Buffer.from(loaded.bytes), bytes)
    assert.deepEqual(loaded.size, cached.size)
    await assert.rejects(
      readSimreadyModel(uri, pin, async () => ({ ...cached, bytes: new Uint8Array([1, 2, 3]) })),
      /校验回执/,
    )
    await assert.rejects(
      readSimreadyModel(uri, { ...pin, bytes: pin.bytes + 1 }, async () => cached),
      /校验回执/,
    )
    const bad = syntheticGlb({ images: [{ uri: 'https://example.test/private.png' }] })
    const digest = createHash('sha256').update(bad).digest('hex')
    await assert.rejects(
      readSimreadyModel(uri, undefined, async () => ({ bytes: bad, sha256: digest })),
    )
    assert.equal(network, 0)
  } finally {
    restores.reverse().forEach((undo) => undo())
  }
})

test('assembly deduplicates reads and offline package retains only declared resources', async () => {
  let reads = 0,
    network = 0
  const store = simreadyStore(async () => {
    network++
    throw Error('network')
  })
  const hub = new AssetHub([
    {
      ...store,
      readSimready: async (slug) => {
        reads++
        assert.equal(slug, 'appliance_kettle_electric_a01')
        return cached
      },
    },
  ])
  const ir = parseWorldIR({
    ...island,
    laws: [],
    objects: [
      { kind: 'asset', asset: uri, id: 'one', position: [-0.2, 0], size: [0.3, 0.4, 0.5] },
      { kind: 'asset', asset: uri, id: 'two', position: [0.2, 0] },
    ],
  })
  const result = await assembleAssets(ir, hub)
  assert.equal(reads, 1)
  assert.equal(result.receipt.ai, null)
  assert.deepEqual(
    result.spec.widgets?.map((w) => w.size),
    [[0.3, 0.4, 0.5], cached.size],
  )
  assert.deepEqual(
    result.spec.widgets?.map((w) => w.type),
    ['simready-glb', 'simready-glb'],
  )
  const forged = structuredClone(result.spec)
  forged.widgets![0].asset = 'asset://nvidia-simready/dishware_mug_a01@1'
  assert.throws(() => openHabitat(forged), /SimReady/)
  assert.throws(
    () =>
      parseWorldIR({
        ...ir,
        objects: [
          { kind: 'widget', id: 'raw', type: 'simready-glb', config: { ...pin, position: [0, 0] } },
        ],
      }),
    /SimReady/,
  )
  const { session, skin } = openHabitat(result.spec)
  const snapshot = saveHabitat(session, skin, { worldIR: ir })
  const key = modelKey(pin)
  const resources = Object.fromEntries(
    habitatPlayerPaths(runtime, result.spec.character.actor).map((p) => [p, new Uint8Array([1])]),
  )
  resources[key] = new Uint8Array(bytes)
  resources['private-byte-sentinel'] = new TextEncoder().encode('private-byte-sentinel')
  const html = packageHabitat(snapshot, runtime, resources)
  const archive = JSON.parse(html.match(/id="portable">([^<]+)</)![1])
  const embedded = html.match(/id="forma-world-resources">([^<]+)</)![1]
  const files = JSON.parse(embedded)
  assert.deepEqual(
    Object.keys(files).filter((k) => k.startsWith('asset://')),
    [key],
  )
  assert.equal(files[key], bytes.toString('base64'))
  assert.ok(!html.includes('private-byte-sentinel'))
  const restores = [
    global('location', { protocol: 'file:' }),
    global('document', {
      getElementById: (id: string) =>
        id === 'forma-world-resources' ? { textContent: embedded } : null,
    }),
    global('fetch', () => {
      network++
      throw Error('network')
    }),
  ]
  try {
    const opened = openHabitat(archive)
    assert.deepEqual(readHabitat(opened.session.current).spec.widgets, result.spec.widgets)
    assert.deepEqual(Buffer.from((await readSimreadyModel(uri, pin)).bytes), bytes)
    const rebuilt = await recompileWorld(
      ir,
      readHabitat(opened.session.current).spec,
      undefined,
      new AssetHub([]),
    )
    assert.deepEqual(rebuilt.spec.widgets, result.spec.widgets)
    assert.equal(network, 0)
  } finally {
    restores.reverse().forEach((undo) => undo())
  }
})

test('transformed solid is grounded, sized, shadowed, pickable and released once', async () => {
  const model = await decodeSimready(Uint8Array.from(bytes).buffer)
  assert.deepEqual(model.extent.toArray(), [2, 4, 1])
  const root = new THREE.Group()
  const controller = new AbortController()
  const ctx: WidgetContext = {
    id: 'one',
    title: 'one',
    root,
    signal: controller.signal,
    desk: { x: 1, z: 2, top: 3 },
    request() {},
    dispatch() {},
    geometryChanged() {},
  }
  const widget = mountSimready(ctx, async () => model)
  const config: GlbConfig = { ...pin, position: [0.1, 0.2] }
  const view = { spec: { widgets: [{ id: 'one', size: [0.3, 0.4, 0.5] }] } } as unknown as HabitatView
  widget.update({ config, view })
  await flush()
  const box = new THREE.Box3().setFromObject(root, true)
  assert.ok(Math.abs(box.min.y - 3) < 1e-6)
  assert.ok(box.getSize(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.3, 0.4, 0.5)) < 1e-6)
  assert.ok(box.getCenter(new THREE.Vector3()).distanceTo(new THREE.Vector3(1.1, 3.2, 2.2)) < 1e-6)
  const mesh = root.getObjectByProperty('isMesh', true) as THREE.Mesh
  assert.equal(mesh.castShadow, true)
  assert.equal(mesh.receiveShadow, true)
  const ray = new THREE.Raycaster(new THREE.Vector3(1.1, 3.2, 4), new THREE.Vector3(0, 0, -1))
  assert.equal(widget.pick!(ray), 'inspect')
  let disposals = 0
  mesh.geometry.addEventListener('dispose', () => disposals++)
  widget.dispose()
  widget.dispose()
  assert.equal(disposals, 1)
  assert.equal(root.children.length, 0)
})

test('a disposed asynchronous load disposes its own late result', async () => {
  const root = new THREE.Group(),
    signal = new AbortController().signal
  let finish!: (value: Awaited<ReturnType<typeof decodeSimready>>) => void
  const pending = new Promise<Awaited<ReturnType<typeof decodeSimready>>>((resolve) => {
    finish = resolve
  })
  const widget = mountSimready(
    {
      id: 'one',
      title: 'one',
      root,
      signal,
      desk: { x: 0, z: 0, top: 0 },
      request() {},
      dispatch() {},
    },
    () => pending,
  )
  widget.update({
    config: { ...pin, position: [0, 0] },
    view: { spec: { widgets: [] } } as unknown as HabitatView,
  })
  widget.dispose()
  const model = await decodeSimready(Uint8Array.from(bytes).buffer)
  const mesh = model.root.getObjectByProperty('isMesh', true) as THREE.Mesh
  let disposals = 0
  mesh.geometry.addEventListener('dispose', () => disposals++)
  finish(model)
  await flush()
  assert.equal(disposals, 1)
  assert.equal(root.children.length, 0)
})

test('a superseded asynchronous load cannot replace the newer model', async () => {
  const root = new THREE.Group(),
    signal = new AbortController().signal
  const resolvers: Array<(model: Awaited<ReturnType<typeof decodeSimready>>) => void> = []
  const widget = mountSimready(
    {
      id: 'one',
      title: 'one',
      root,
      signal,
      desk: { x: 0, z: 0, top: 0 },
      request() {},
      dispatch() {},
    },
    () => new Promise((resolve) => resolvers.push(resolve)),
  )
  const update = (config: GlbConfig) =>
    widget.update({ config, view: { spec: { widgets: [] } } as unknown as HabitatView })
  update({ ...pin, position: [0, 0] })
  update({ ...pin, sha256: '0'.repeat(64), position: [0, 0] })
  const old = await decodeSimready(Uint8Array.from(bytes).buffer)
  const newer = await decodeSimready(Uint8Array.from(bytes).buffer)
  const mesh = old.root.getObjectByProperty('isMesh', true) as THREE.Mesh
  let disposals = 0
  mesh.geometry.addEventListener('dispose', () => disposals++)
  resolvers[1](newer)
  await flush()
  resolvers[0](old)
  await flush()
  assert.equal(disposals, 1)
  assert.deepEqual(root.children, [newer.root])
  widget.dispose()
})

test(
  'Chrome installs a synthetic GLB, restores it from IndexedDB and reopens a disconnected export',
  { skip: !process.env.FORMA_GPU_TEST, timeout: 240_000 },
  async () => {
    assert.ok(process.env.FORMA_URL, 'FORMA_URL must identify the running Forma server')
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['tools/simready-home-check.mjs', '--ci'],
      { timeout: 225_000 },
    )
    assert.match(stdout, /synthetic/)
  },
)
