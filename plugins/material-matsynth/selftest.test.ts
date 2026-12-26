import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { PluginRegistry } from '../../src/plugins/registry'
import type { WidgetState } from '../../src/plugins/types'
import { materialPlugin } from './index'
import { createKernel, sourcePath, wasmPath } from './kernel'
import { bindFinish } from './finish'
import { MaterialLibrary } from './library'
import type { Bake, Finish } from './worker'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const kernel = await createKernel(
  new Uint8Array(readFileSync(new URL('../../public' + wasmPath, import.meta.url))),
)
const bake: Bake = async (names, settings) =>
  names.map((material) => ({
    ...settings,
    material,
    ms: 0,
    ...kernel({ material, ...settings }),
  }))

test('S0 mounts a genuine sample and restores borrowed surfaces on disable and abort', async () => {
  const registry = new PluginRegistry()
  const library = new MaterialLibrary(bake)
  const plugin = materialPlugin(library)
  assert.ok(registry.install(plugin))
  library.configure({ seed: 9, size: 67 })
  const widget = registry.widgets.get('matsynth-swatch')!
  assert.deepEqual(registry.resources(), [wasmPath, sourcePath])
  assert.ok(!widget.schema.safeParse({ material: 'not-a-solid' }).success)
  const config = widget.schema.parse({ material: 'leather' })
  const root = new THREE.Group()
  const mounted = registry.widgets.mount(widget.id, (w, signal) =>
    w.mount({
      root,
      signal,
      request() {},
      desk: { x: 3, z: 3, top: 0.8 },
      id: 'sample',
      title: w.title,
      dispatch() {},
    }),
  )!
  mounted.call('update', (w) => w.update({ config } as WidgetState))
  const sample = root.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  const original = new THREE.Texture()
  const target = new THREE.MeshStandardMaterial({ map: original, roughness: 0.44 })
  target.normalScale.set(0.5, -0.5)
  let originalDisposals = 0
  original.addEventListener('dispose', () => originalDisposals++)
  const ctx = new AbortController()
  const remove = bindFinish(
    { signal: ctx.signal, request() {} },
    target,
    'leather',
    { relief: 2 },
    library,
  )
  await tick()
  assert.equal(library.diagnostics().materials.length, 1)
  assert.ok(sample.material.map instanceof THREE.DataTexture)
  assert.equal(sample.material.map.image.width, 67)
  assert.equal(target.map?.colorSpace, THREE.SRGBColorSpace)
  assert.equal(target.normalMap?.colorSpace, THREE.NoColorSpace)
  assert.equal(target.roughnessMap?.format, THREE.RGFormat)
  assert.deepEqual(target.normalScale.toArray(), [2, 2])
  assert.ok(target.map instanceof THREE.DataTexture)
  assert.equal(target.map, sample.material.map)
  assert.equal(target.normalMap, sample.material.normalMap)
  assert.equal(target.roughnessMap, sample.material.roughnessMap)
  const released: string[] = []
  for (const map of [target.map!, target.normalMap!, target.roughnessMap!])
    map.addEventListener('dispose', () => released.push(map.name))
  assert.ok(registry.disable(plugin.id))
  assert.equal(root.children.length, 0)
  assert.equal(library.diagnostics().phase, 'disabled')
  assert.deepEqual(library.diagnostics().materials, [])
  assert.equal(target.map, original)
  assert.equal(target.normalMap, null)
  assert.equal(target.roughness, 0.44)
  assert.deepEqual(target.normalScale.toArray(), [0.5, -0.5])
  assert.equal(released.length, 3)
  assert.ok(registry.enable(plugin.id))
  await tick()
  assert.notEqual(target.map, original)
  ctx.abort()
  remove()
  assert.equal(target.map, original)
  assert.equal(originalDisposals, 0)
  assert.equal(library.diagnostics().phase, 'idle')
  assert.deepEqual(registry.errors, [])
  registry.dispose()
  original.dispose()
  target.dispose()
})

test('one batch per revision, late completions and late errors cannot replace current maps', async () => {
  const calls: { signal: AbortSignal; complete(): Promise<void>; fail(): void }[] = []
  const library = new MaterialLibrary(
    (names, settings, signal) =>
      new Promise<Finish[]>((resolve, reject) => {
        calls.push({
          signal,
          async complete() {
            resolve(await bake(names, settings, signal))
          },
          fail: () => reject(Error('stale')),
        })
      }),
  )
  const seen: number[] = []
  const observe = (tile: Finish) => {
    seen.push(tile.seed)
    return () => seen.push(-tile.seed)
  }
  const off = library.enable()
  library.configure({ seed: 1, size: 24 })
  const a = library.bind('linen', observe)
  const b = library.bind('linen', observe)
  await tick()
  library.configure({ seed: 2, size: 24 })
  await tick()
  library.configure({ seed: 3, size: 24 })
  await tick()
  assert.equal(calls.length, 3)
  assert.equal(calls[0].signal.aborted, true)
  await calls[2].complete()
  await tick()
  calls[1].fail()
  await calls[0].complete()
  await tick()
  assert.deepEqual(seen, [3, 3])
  assert.equal(library.diagnostics().phase, 'ready')
  library.configure({ seed: 4, size: 24 })
  await tick()
  off()
  await calls[3].complete()
  await tick()
  assert.deepEqual(seen, [3, 3, -3, -3])
  assert.equal(library.diagnostics().phase, 'disabled')
  a()
  b()
})

test('a failed replacement reverts all maps and a fresh request recovers', async () => {
  let attempt = 0
  const library = new MaterialLibrary(async (...args) => {
    if (++attempt === 2) throw Error('broken tile')
    return bake(...args)
  })
  const disable = library.enable()
  const settings = { seed: 2, size: 21 }
  library.configure(settings)
  const target = new THREE.MeshStandardMaterial()
  const unbind = bindFinish(
    { signal: new AbortController().signal, request() {} },
    target,
    'linen',
    {},
    library,
  )
  await tick()
  assert.ok(target.normalMap)
  library.configure({ ...settings, seed: 3 })
  await tick()
  assert.equal(library.diagnostics().error, 'broken tile')
  assert.equal(target.normalMap, null)
  library.configure(settings)
  await tick()
  assert.equal(library.diagnostics().phase, 'ready')
  assert.ok(target.normalMap)
  unbind()
  disable()
  target.dispose()
})

test('two consumers share one GPU set until the last lease, then restore the borrowed materials', async () => {
  const library = new MaterialLibrary(bake)
  const disable = library.enable()
  library.configure({ size: 32, seed: 42 })
  const a = new THREE.MeshStandardMaterial()
  const b = new THREE.MeshStandardMaterial()
  const ctx = { signal: new AbortController().signal, request() {} }
  const left = bindFinish(ctx, a, 'brushed_steel', {}, library)
  const right = bindFinish(ctx, b, 'brushed_steel', {}, library)
  await tick()
  assert.ok(a.map && a.map === b.map)
  let disposed = 0
  for (const texture of [a.map, a.normalMap!, a.roughnessMap!])
    texture.addEventListener('dispose', () => disposed++)
  left()
  assert.equal(disposed, 0)
  assert.equal(a.map, null)
  assert.ok(b.map)
  right()
  right()
  assert.equal(disposed, 3)
  assert.equal(b.map, null)
  disable()
  a.dispose()
  b.dispose()
})
