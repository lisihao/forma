import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import type { HabitatView } from '../../src/composer/habitat'
import plugin, { keepsakeSchema } from './index'

test('keepsakes mount, respond to the projected light, replace and release resources', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const widget = registry.widgets.get('keepsake')!
  const root = new THREE.Group(),
    controller = new AbortController()
  const instance = widget.mount({
    root,
    id: 'table',
    title: 'test',
    desk: { x: 2, z: 3, top: 1 },
    signal: controller.signal,
    request() {},
    dispatch() {},
  })
  const view = { environment: { lampGlow: 0 }, spec: {} } as HabitatView
  const star = keepsakeSchema.parse({ shape: 'star', position: [0.2, -0.1] })
  instance.update({ config: star, view })
  const group = root.getObjectByName('keepsake-sculpture')!
  assert.deepEqual(group.position.toArray(), [2.2, 1, 2.9])
  const light = root.getObjectByName('keepsake-light') as THREE.PointLight
  assert.equal(light.intensity, 0)
  view.environment.lampGlow = 1
  instance.update({ config: star, view })
  assert.ok(light.intensity > 0)
  let released = 0
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.addEventListener('dispose', () => released++)
  })
  instance.update({ config: keepsakeSchema.parse({ shape: 'moon', tubes: 4 }), view })
  assert.ok(released > 0)
  assert.ok(root.getObjectByName('keepsake-crescent'))
  controller.abort()
  instance.dispose()
  assert.equal(root.children.length, 0)
})

test('window hook attaches the loop to the home anchor and other ids remain desk-relative', async () => {
  const source = (await import('../../examples/habitat/co-built-home.world.json')).default
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const widget = registry.widgets.get('keepsake')!
  const root = new THREE.Group()
  const controller = new AbortController()
  const view = {
    environment: { lampGlow: 1 },
    spec: { widgets: source.objects },
  } as unknown as HabitatView
  const instance = widget.mount({
    root,
    id: 'window_hook',
    title: 'test',
    desk: { x: 0, z: 0, top: 1 },
    signal: controller.signal,
    request() {},
    dispatch() {},
  })
  instance.update({ config: keepsakeSchema.parse({ shape: 'moon', anchor: 'loop' }), view })
  root.updateMatrixWorld(true)
  const loop = root.getObjectByName('keepsake-loop')!
  const worldPosition = loop.getWorldPosition(new THREE.Vector3())
  assert.ok(worldPosition.distanceTo(new THREE.Vector3(3.78, 2.04, 0.32)) < 1e-9)
  // The translucent glow is a visual effect, not part of the object's dimensions.
  const halo = root.getObjectByName('keepsake-halo')!
  halo.removeFromParent()
  const bounds = new THREE.Box3().setFromObject(root)
  const size = bounds.getSize(new THREE.Vector3())
  assert.ok(size.x >= 0.35 && size.x <= 0.46, `width ${size.x}`)
  assert.ok(size.y >= 0.55 && size.y <= 0.75, `height ${size.y}`)
  root.getObjectByName('keepsake-sculpture')!.add(halo)
  instance.dispose()
})

test('all public point and tube counts keep their suspension and light diagnostics', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const widget = registry.widgets.get('keepsake')!
  const root = new THREE.Group()
  const controller = new AbortController()
  const instance = widget.mount({
    root,
    id: 'table',
    title: 'test',
    desk: { x: 0, z: 0, top: 0 },
    signal: controller.signal,
    request() {},
    dispatch() {},
  })
  const view = { environment: { lampGlow: 0.75 }, spec: {} } as HabitatView
  for (const shape of ['star', 'moon'] as const) {
    const counts = shape === 'star' ? [5, 6, 7, 8] : [3, 4, 5, 6, 7]
    for (const count of counts) {
      const config = keepsakeSchema.parse({
        shape,
        ...(shape === 'star' ? { points: count } : { tubes: count }),
      })
      instance.update({ config, view })
      const matches = (name: string) => {
        const found: THREE.Object3D[] = []
        root.traverse((o) => {
          if (o.name === name) found.push(o)
        })
        return found
      }
      assert.equal(matches('suspension-cord').length, 1)
      if (shape === 'star') {
        assert.equal(matches('star-top-link').length, 2)
        assert.equal(matches('star-core-stem').length, 1)
        assert.equal(matches('star-tassel-link').length, 2)
      } else {
        assert.equal(matches('moon-top-link').length, 1)
        assert.equal(matches('moon-beam-link').length, 1)
        assert.equal(matches('chime-cord').length, count)
        assert.equal(matches('chime-tube').length, count)
      }
      const diagnostic = instance.diagnostics!() as {
        shape: string
        glow: number
        lit: boolean
        lightIntensity: number
        topAttach: number[]
      }
      assert.equal(diagnostic.shape, shape)
      assert.equal(diagnostic.glow, 0.75)
      assert.equal(diagnostic.lit, true)
      assert.ok(diagnostic.lightIntensity > 0)
      assert.deepEqual(diagnostic.topAttach, [0, 0.665, 0])
    }
  }
  assert.equal(keepsakeSchema.safeParse({ shape: 'star', points: 4 }).success, false)
  assert.equal(keepsakeSchema.safeParse({ shape: 'moon', tubes: 8 }).success, false)
  instance.dispose()
})
