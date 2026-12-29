import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import source from '../../examples/habitat/co-built-home.world.json'
import type { HabitatView } from '../../src/composer/habitat'
import { PluginRegistry } from '../../src/plugins/registry'
import { desk } from '../../src/spatial/desk'
import { homeSchema } from './config'
import plugin from './index'

test('a home follows the live declaration and releases only its own scenery', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const scene = registry.worlds.get('co-built-home')!
  const console = registry.widgets.get('home-console')!
  const config = homeSchema.parse(source.objects[0].config)
  const view = {
    spec: { widgets: [{ type: console.id, id: 'home_console', config }] },
    guide: { pose: source.world.character.pose },
    projection: { room: { w: 6.4, enclosure: { height: 3.45 } } },
  } as unknown as HabitatView
  const root = new THREE.Group()
  const group = new THREE.Group(),
    room = new THREE.Group(),
    table = new THREE.Group()
  const garden = new THREE.Group(),
    balance = new THREE.Group()
  group.add(room, table, garden, balance)
  const lighting = {
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    fill: new THREE.DirectionalLight(),
    lamp: new THREE.PointLight(),
    sky: new THREE.Color(),
    fog: new THREE.Fog(0, 1, 10),
  }
  const home = scene.mount({
    root,
    desk,
    view,
    signal: new AbortController().signal,
    request() {},
    lighting,
    furnish() {
      return { group, room, table, garden, balance }
    },
  })
  const lamp = lighting.lamp.intensity,
    sun = lighting.sun.intensity
  assert.equal(console.bindings!.night(config), 0)
  assert.equal(
    homeSchema.safeParse({ ...config, cartridges: [...config.cartridges, ...config.cartridges] })
      .success,
    false,
  )
  assert.equal(
    homeSchema.safeParse({ ...config, userAvatar: { ...config.userAvatar, id: config.aiCompanion.id } })
      .success,
    false,
  )
  config.anchors.window_hook[0] += 0.25
  config.time = 'night'
  config.style = 'glamour'
  home.sync!(view)
  assert.deepEqual(root.getObjectByName('window-hook')!.position.toArray(), config.anchors.window_hook)
  assert.equal(console.bindings!.night(config), 1)
  assert.ok(lighting.sun.intensity < sun && lighting.lamp.intensity > lamp)
  const released = new Set<THREE.BufferGeometry>()
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      const geometry = object.geometry
      released.add(geometry)
      geometry.addEventListener('dispose', () => released.delete(geometry))
    }
  })
  assert.ok(released.size)
  home.dispose()
  home.dispose()
  assert.equal(root.children.length, 0)
  assert.equal(group.children.length, 4)
  assert.equal(released.size, 0)
})

test('the reading chair releases every geometry, material and texture once', async () => {
  const { mountReadingChair } = await import('./reading-chair')
  const root = new THREE.Group()
  const release = mountReadingChair(root)
  const chair = root.getObjectByName('reading-chair')!
  assert.deepEqual(chair.position.toArray(), [0.82, 0, 1.45])
  const owned = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>()
  let triangles = 0
  chair.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    owned.add(node.geometry)
    triangles += (node.geometry.index ?? node.geometry.attributes.position).count / 3
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      owned.add(material)
      for (const entry of Object.values(material)) if (entry instanceof THREE.Texture) owned.add(entry)
    }
  })
  assert.ok(triangles > 0 && triangles < 10_000)
  assert.ok(owned.size)
  for (const resource of owned)
    resource.addEventListener('dispose', () => assert.ok(owned.delete(resource)))
  release()
  release()
  assert.equal(root.children.length, 0)
  assert.equal(owned.size, 0)
})
