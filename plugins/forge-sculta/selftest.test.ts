import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import { readHabitat } from '../../src/composer/habitat'
import { openHabitat } from '../../src/composer/habitat-session'
import example from '../../examples/habitat/forged-desk.json'
import type { GlbAsset } from '../../src/spatial/glb'
import { createLibrary, resources, samples, schema } from './artifact'
import plugin, { mountObject } from './index'

const file = async (path: string) => readFile(new URL('../../public' + path, import.meta.url))
const read = createLibrary(file)
test('S0 installs a review tool and reserves its data-only declarations across hot disable', () => {
  const registry = new PluginRegistry()
  assert.ok(registry.install(plugin))
  assert.deepEqual(registry.resources(), resources)
  assert.ok(registry.widgets.get('forge')?.editor)
  const codec = registry.widgetCodec('forge')!
  assert.deepEqual(codec.schema.parse({}), schema.parse({ design: 'espresso-pot' }))
  for (const config of [
    { design: 'http://example.test/a.glb' },
    { design: 'file:///tmp/work' },
    { turn: 8 },
    { run: 'code' },
    { position: [Infinity, 0] },
  ])
    assert.equal(codec.schema.safeParse(config).success, false)
  assert.ok(registry.disable(plugin.id))
  assert.equal(registry.widgets.get('forge'), undefined)
  assert.ok(registry.widgetCodec('forge')?.schema.safeParse({}).success)
  assert.ok(registry.enable(plugin.id))
  registry.dispose()
  assert.deepEqual(registry.resources(), [])
  assert.deepEqual(registry.errors, [])
})

test('both reviewed assemblies match their GLB, source and quad without starting the authoring tool', async () => {
  for (const id of samples) {
    const { receipt, asset, image } = await read.inspect(id)
    assert.ok(receipt.watertight && receipt.lint.clean && !receipt.lint.boolean_approximate)
    assert.equal(
      receipt.source,
      await readFile(new URL('../../examples/sculta/' + id + '.sculta', import.meta.url), 'utf8'),
    )
    assert.deepEqual(asset.parts.map((p) => p.name).sort(), [...receipt.parts].sort())
    assert.ok(
      asset.parts.length > 1 &&
        receipt.triangles > 100 &&
        receipt.compileMs !== undefined &&
        receipt.compileMs > 0,
    )
    assert.match(image, /^data:image\/png;base64,/)
  }
  for (const extension of ['.glb', '.quad.png', '.json']) {
    const damaged = createLibrary(async (path) => {
      const bytes = await file(path)
      if (path.endsWith(extension)) {
        if (extension === '.json')
          return new TextEncoder().encode(bytes.toString().replace('knob_r', 'invalid'))
        bytes[bytes.length - 1] ^= 1
      }
      return bytes
    })
    await assert.rejects(damaged.inspect('espresso-pot'))
  }
})

test('late A → B → A completions, abort and disposal cannot revive a mesh or a shadow', async () => {
  const root = new THREE.Group()
  const owner = new AbortController()
  const jobs: Array<(value: GlbAsset) => void> = []
  let geometry = 0
  const instance = mountObject(
    {
      root,
      signal: owner.signal,
      id: 'forge',
      title: 'Test',
      desk: { x: 0, z: 0, top: 0 },
      dispatch() {},
      request() {},
      geometryChanged() {
        geometry++
      },
    },
    { model: () => new Promise<GlbAsset>((resolve) => jobs.push(resolve)) },
  )
  const view = readHabitat(openHabitat(example).session.current)
  const update = (design: string, turn = 0) =>
    instance.update({ view, config: schema.parse({ design, turn }) })
  const a = await read.model('espresso-pot'),
    b = await read.model('mini-pavilion')
  update('espresso-pot')
  update('mini-pavilion')
  update('espresso-pot')
  jobs[1](b)
  jobs[0](a)
  await Promise.resolve()
  assert.equal(root.children.length, 0)
  assert.equal(geometry, 0)
  jobs[2](a)
  await Promise.resolve()
  assert.equal(root.children.length, 1)
  assert.equal(geometry, 1)
  assert.equal(
    instance.pick!(new THREE.Raycaster(new THREE.Vector3(-0.08, 0.16, 2), new THREE.Vector3(0, 0, -1))),
    'turn',
  )
  update('espresso-pot', 1)
  update('espresso-pot', 1)
  assert.equal(root.children[0].rotation.y, Math.PI / 4)
  assert.equal(geometry, 2)
  update('mini-pavilion')
  owner.abort()
  jobs[3](b)
  await Promise.resolve()
  instance.dispose()
  assert.equal(root.children.length, 0)
  assert.equal(geometry, 2)
})

test('a failed mount recovers only after rechecking the same approved design', async () => {
  const root = new THREE.Group(),
    owner = new AbortController()
  let reads = 0,
    errors = 0
  const library = createLibrary(async (path) => {
    if (path.endsWith('.glb') && ++reads === 1) throw Error('interrupted read')
    return file(path)
  })
  const instance = mountObject(
    {
      root,
      signal: owner.signal,
      id: 'forge',
      title: 'Test',
      desk: { x: 0, z: 0, top: 0 },
      dispatch() {},
      request() {},
      error() {
        errors++
      },
    },
    library,
  )
  const view = readHabitat(openHabitat(example).session.current)
  const state = { view, config: schema.parse({}) }
  instance.update(state)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(errors, 1)
  instance.update(state)
  assert.equal(reads, 1)
  library.reviewed(await library.inspect('mini-pavilion'))
  assert.equal(root.children.length, 0)
  const valid = await library.inspect('espresso-pot')
  library.reviewed(valid)
  assert.equal(root.children.length, 1)
  owner.abort()
  library.reviewed(valid)
  assert.equal(root.children.length, 0)
})
