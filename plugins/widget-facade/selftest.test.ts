import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import type { WidgetExtension, WidgetInstance, WidgetState } from '../../src/plugins/types'
import plugin from './index'
import { facadeSchema, slatCount, type FacadeConfig } from './model'

test('S0 registry validates, mounts, picks and releases the architectural widget', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true, JSON.stringify(registry.errors))
  const extension = registry.widgets.get('facade') as WidgetExtension<FacadeConfig>
  assert.ok(extension)
  assert.throws(() => extension.schema.parse({ width: 0 }))
  const config = facadeSchema.parse({ width: 2400, detail: false })
  assert.equal(
    extension.describe?.(config).parts?.find((part) => part.key === 'screen')?.state.count,
    slatCount(config),
  )
  const scene = new THREE.Group()
  let requests = 0
  const mounted = registry.widgets.mount<WidgetInstance<FacadeConfig>>('facade', (definition, signal) =>
    (definition as WidgetExtension<FacadeConfig>).mount({
      id: 'testbay',
      title: 'Bay',
      root: scene,
      desk: { x: 0, z: 0, top: 1 },
      signal,
      request() {
        requests++
      },
      dispatch() {},
    }),
  )
  assert.ok(mounted?.active)
  const state = (value: FacadeConfig) => ({ config: value, view: {} }) as WidgetState<FacadeConfig>
  mounted.call('update', (instance) => instance.update(state(config)))
  const root = scene.getObjectByName('facade-testbay')
  assert.ok(root)
  root.updateWorldMatrix(true, true)
  const start = root.localToWorld(new THREE.Vector3(0, 1.8, 4))
  const ray = new THREE.Raycaster(start, new THREE.Vector3(0, 0, -1))
  const hit = mounted.call('pickPart', (instance) => instance.pickPart?.(ray))
  assert.equal(hit?.name, 'glass')
  const narrow = facadeSchema.parse({ ...config, width: 1800 })
  mounted.call('update', (instance) => instance.update(state(narrow)))
  const info = mounted.call('diagnostics', (instance) => instance.diagnostics?.()) as {
    slats: number
    triangles: number
  }
  assert.equal(info.slats, slatCount(narrow))
  assert.ok(info.triangles > 0)
  assert.ok(requests > 0)
  assert.equal(registry.disable(plugin.id), true)
  assert.equal(mounted.active, false)
  assert.equal(scene.children.length, 0)
  assert.equal(registry.widgets.get('facade'), undefined)
  assert.deepEqual(registry.errors, [])
})
