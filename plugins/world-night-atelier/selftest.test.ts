import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import type { HabitatView } from '../../src/composer/habitat'
import plugin from './index'

function setup() {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const world = registry.worlds.get('night-atelier')
  assert.ok(world)
  const root = new THREE.Group()
  const group = new THREE.Group(),
    room = new THREE.Group(),
    table = new THREE.Group()
  const garden = new THREE.Group(),
    balance = new THREE.Group()
  group.add(room, table, garden, balance)
  let calls = 0
  const lighting = {
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    fill: new THREE.DirectionalLight(),
    lamp: new THREE.PointLight(),
    sky: new THREE.Color(),
    fog: new THREE.Fog(0, 1, 10),
  }
  const instance = world.mount({
    root,
    desk: { x: 3.2, z: 2.62, top: 0.82 },
    view: {} as HabitatView,
    signal: new AbortController().signal,
    request() {},
    lighting,
    furnish(options) {
      calls++
      assert.deepEqual(options, { modern: true })
      return { group, room, table, garden, balance }
    },
  })
  return { world, root, group, garden, lighting, instance, calls }
}

test('Night Atelier mounts a still, lit scene and disposes only its own resources', () => {
  const { world, root, group, garden, lighting, instance, calls } = setup()
  assert.equal(world.id, 'night-atelier')
  assert.equal(calls, 1)
  assert.equal(group.parent, null)
  assert.equal(garden.visible, false)
  assert.ok(root.getObjectByName('night-sky'))
  assert.ok(root.getObjectByName('lamp-shade'))
  assert.ok(root.getObjectByName('distant-windows'))
  assert.ok(lighting.lamp.intensity > 0)
  lighting.lamp.intensity = 0
  instance.update({
    weather: 0,
    scaleTilt: 0,
    fruitCount: 0,
    deskFog: 0,
    lampGlow: 0,
    rain: 0,
    birds: 0,
    wind: 0,
    blockNewTasks: 0,
  })
  const dim = lighting.lamp.intensity
  instance.update({
    weather: 0,
    scaleTilt: 0,
    fruitCount: 0,
    deskFog: 0,
    lampGlow: 1,
    rain: 0,
    birds: 0,
    wind: 0,
    blockNewTasks: 0,
  })
  assert.ok(lighting.lamp.intensity > dim)
  assert.ok(root.getObjectByName('lamp-lining'))
  assert.ok(root.getObjectByName('moon-halo'))
  const disposed = new Map<THREE.BufferGeometry | THREE.Material, number>()
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    for (const resource of [
      object.geometry,
      ...(Array.isArray(object.material) ? object.material : [object.material]),
    ]) {
      if (!disposed.has(resource)) {
        disposed.set(resource, 0)
        resource.addEventListener('dispose', () => disposed.set(resource, disposed.get(resource)! + 1))
      }
    }
  })
  assert.ok(disposed.size > 0)
  instance.dispose()
  instance.dispose()
  assert.equal(root.children.length, 0)
  assert.ok([...disposed.values()].every((count) => count === 1))
  assert.equal(group.children.length, 4)
})

test('desk props leave the central-right dial clearance open', () => {
  const { root, instance } = setup()
  root.updateMatrixWorld(true)
  const dial = new THREE.Vector2(3.2 + 0.32, 2.62 + 0.22)
  for (const name of [
    'lamp-foot',
    'lamp-arm',
    'lamp-shade',
    'lamp-glow',
    'sketchbook',
    'sketchbook-pages',
    'pencil-cup',
    'pencil',
  ]) {
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || object.name !== name) return
      const box = new THREE.Box3().setFromObject(object)
      const x = THREE.MathUtils.clamp(dial.x, box.min.x, box.max.x)
      const z = THREE.MathUtils.clamp(dial.y, box.min.z, box.max.z)
      assert.ok(Math.hypot(x - dial.x, z - dial.y) >= 0.31, name)
    })
  }
  instance.dispose()
})
