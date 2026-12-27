import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import { evaluateEnvironment } from '../../src/spatial/environment'
import type { HabitatView } from '../../src/composer/habitat'
import plugin from './index'

test('coastal valley registers, lights the beacon, and releases owned resources on uninstall', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const world = registry.worlds.get('coastal-valley')!
  assert.equal(world.scale, 'world')
  const root = new THREE.Group()
  const group = new THREE.Group(),
    room = new THREE.Group(),
    table = new THREE.Group()
  const garden = new THREE.Group(),
    balance = new THREE.Group()
  group.add(room, table, garden, balance)
  let requests = 0
  const handle = registry.worlds.mount('coastal-valley', (definition, signal) =>
    definition.mount({
      root,
      signal,
      desk: { x: 3.2, z: 2.62, top: 0.82 },
      view: {} as HabitatView,
      request() {
        requests++
      },
      furnish() {
        return { group, room, table, garden, balance }
      },
      lighting: {
        sun: new THREE.DirectionalLight(),
        hemi: new THREE.HemisphereLight(),
        fill: new THREE.DirectionalLight(),
        lamp: new THREE.PointLight(),
        sky: new THREE.Color(),
        fog: new THREE.Fog(0, 1, 10),
      },
    }),
  )!
  assert.equal(room.visible, false)
  assert.equal(garden.visible, false)
  assert.equal(table.visible, true)
  assert.ok(root.getObjectByName('deck-and-path'))
  assert.ok(root.getObjectByName('sunlit-ripples'))
  const beacon = root.getObjectByName('lighthouse-glow')!
  root.updateMatrixWorld(true)
  const ray = new THREE.Raycaster(new THREE.Vector3(-5, 4.15, -8), new THREE.Vector3(0, 0, -1))
  assert.equal(
    handle.call('activate', (instance) => instance.activate?.(ray)),
    true,
  )
  assert.equal(beacon.visible, false)
  assert.equal(requests, 1)
  const frame = evaluateEnvironment([], {
    spent: 0,
    budget: 1,
    income: 1,
    surplus: 1,
    pending: 0,
    completed: 0,
    totalTasks: 0,
    over: 0,
  })
  handle.call('update', (instance) => instance.update({ ...frame, lampGlow: 1 }, ['lampGlow']))
  assert.equal(beacon.visible, true)
  handle.call('update', (instance) => instance.update(frame, ['lampGlow']))
  assert.equal(beacon.visible, false)
  const resources = new Map<THREE.BufferGeometry | THREE.Material | THREE.InstancedMesh, number>()
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    for (const resource of [
      object.geometry,
      ...(object instanceof THREE.InstancedMesh ? [object] : []),
      ...(Array.isArray(object.material) ? object.material : [object.material]),
    ]) {
      if (resources.has(resource)) continue
      resources.set(resource, 0)
      resource.addEventListener('dispose', () => resources.set(resource, resources.get(resource)! + 1))
    }
  })
  assert.ok(resources.size > 0)
  assert.equal(registry.uninstall('world-coastal-valley'), true)
  assert.equal(registry.worlds.get('coastal-valley'), undefined)
  assert.equal(handle.active, false)
  assert.equal(root.children.length, 0)
  assert.ok([...resources.values()].every((count) => count === 1))
  assert.equal(group.children.length, 4)
})
