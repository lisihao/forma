import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import sample from '../examples/habitat/personal-study.json'
import plugin from '../plugins/world-coastal-valley'
import { addChannel } from '../plugins/world-coastal-valley/channel'
import { coastalBoats, coastalInventory } from '../plugins/world-coastal-valley/inventory'
import { seaLevel } from '../plugins/world-coastal-valley/landscape'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { PluginRegistry } from '../src/plugins/registry'
import { queryWorld } from '../src/world-query/query'
import { createReadAccess } from '../src/world-query/read-access'
import { readSnapshot } from '../src/world-query/schema'

const view = () => readHabitat(openHabitat(structuredClone(sample)).session.current)
const graph = (current = view()) =>
  readSnapshot({
    actor: { at: 'desk', origin: [3.2, 0.82, 2.62], reach: 0 },
    entities: coastalInventory(current, seaLevel),
  })

test('world extension publishes independently valid landmark identities and relationships', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const world = registry.worlds.get('coastal-valley')
  assert.ok(world?.inventory)
  const actual = view()
  assert.deepEqual(world.inventory(actual), coastalInventory(actual, seaLevel))
  const snapshot = graph(actual)
  for (const id of [
    'coast-desk',
    'coast-player',
    'coast-brushes',
    'coast-companion',
    'coast-beacon',
    'coast-pavilion',
    'coast-boatone',
    'coast-boattwo',
  ]) {
    const rows = queryWorld(snapshot, { id })
    assert.equal(rows.length, 1, id)
    assert.match(id, /^coast-[a-z]+$/)
    assert.equal(rows[0].state.proxy, true)
    assert.deepEqual([rows[0].state.xM, rows[0].state.yM, rows[0].state.zM], rows[0].position)
    assert.deepEqual(rows[0].capabilities, [])
  }
  assert.deepEqual(
    queryWorld(snapshot, { relation: { kind: 'on', targetId: 'coast-desk' } })
      .map(({ id }) => id)
      .sort(),
    ['coast-brushes', 'coast-player'],
  )
  const access = createReadAccess(() => snapshot)
  access.grant('reviewer', 'coast-beacon', ['xM', 'zM'])
  assert.deepEqual(access.read('reviewer', 'coast-beacon', ['xM', 'zM']), {
    status: 'ok',
    values: { xM: -5, zM: -12 },
  })
  assert.deepEqual(access.read('reviewer', 'coast-beacon', ['proxy']), { status: 'unauthorized' })
  access.revoke('reviewer')
  assert.deepEqual(access.read('reviewer', 'coast-beacon', ['xM']), { status: 'unauthorized' })
  registry.dispose()
})

test('companion public position follows the view and desk proxies track authored desk placement', () => {
  const current = view()
  current.guide.pose = { ...current.guide.pose, x: 5, z: -1.2 }
  const original = graph(current)
  const companion = queryWorld(original, { id: 'coast-companion' })[0]
  assert.deepEqual(companion.position, [5, 0, -1.2])
  assert.deepEqual(Object.keys(companion.state).sort(), ['proxy', 'xM', 'yM', 'zM'])
  const before = queryWorld(original, { id: 'coast-desk' })[0]
  current.spec.board = {} as NonNullable<typeof current.spec.board>
  const withBoard = graph(current)
  const after = queryWorld(withBoard, { id: 'coast-desk' })[0]
  assert.equal(after.position[2], before.position[2] + 0.445)
  for (const id of ['coast-brushes', 'coast-player']) {
    const prev = queryWorld(original, { id })[0]
    const next = queryWorld(withBoard, { id })[0]
    assert.ok(Math.abs(next.position[2] - prev.position[2] - 0.445) < 1e-12)
  }
})

test('sail renderer and inventory share the same boat origins', () => {
  const snapshot = graph()
  const sailOrigins: THREE.Vector3[] = []
  const geometry: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const add = (shape: THREE.BufferGeometry, material: THREE.Material) => {
    geometry.push(shape)
    materials.push(material)
    return new THREE.Mesh(shape, material)
  }
  const batch = (parts: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    if (name === 'sailing-boats') {
      for (const part of parts) {
        part.computeBoundingBox()
        const center = part.boundingBox!.getCenter(new THREE.Vector3())
        if (
          coastalBoats.some(([x, z]) => Math.abs(center.x - x) < 1e-6 && Math.abs(center.z - z) < 1e-6)
        )
          sailOrigins.push(center)
      }
    }
    geometry.push(...parts)
    return add(new THREE.BufferGeometry(), material)
  }
  const dark = new THREE.MeshBasicMaterial()
  addChannel(add, batch, dark)
  for (let index = 0; index < coastalBoats.length; index++) {
    const [x, z] = coastalBoats[index]
    const id = index === 0 ? 'coast-boatone' : 'coast-boattwo'
    const projected = queryWorld(snapshot, { id })[0]
    assert.deepEqual(projected.position, [x, seaLevel, z])
    assert.ok(
      sailOrigins.some(
        (point) =>
          Math.abs(point.x - x) < 1e-6 &&
          Math.abs(point.y - seaLevel) < 0.04 &&
          Math.abs(point.z - z) < 1e-6,
      ),
    )
  }
  geometry.forEach((item) => item.dispose())
  materials.forEach((item) => item.dispose())
  dark.dispose()
})
