import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginRuntime } from '../../src/plugins/runtime'
import { setAvailability } from '../../src/compute/availability'
import { methods } from '../../src/compute/contract'
import plugin from './index'

test('only connected primitives enter the manifest. Calls require the host grant and disappear on revoke', async () => {
  const runtime = new PluginRuntime()
  assert.ok(runtime.install(plugin))
  const ids = () =>
    runtime.aiManifest({ widgets: ['assembly'] }).flatMap((g) => g.tools.map((t) => t.id))
  assert.deepEqual(ids(), [])
  const info = {
    models: ['local' as const],
    routes: { planning: 'local' as const },
    tools: ['blender' as const],
  }
  setAvailability({
    ...info,
    gpu: {
      primitives: ['trellis3', 'sam3d-body', 'sam3d-objects'],
      memoryMiB: 80000,
      simulated: false,
      expires: Date.now() + 5000,
    },
  })
  assert.deepEqual(ids().sort(), ['compute.inventory', ...methods].sort())
  assert.deepEqual(runtime.aiManifest().find((t) => t.id === 'compute')?.metadata?.routes, info.routes)
  const input = { description: '一次授权', primitive: 'trellis3' }
  const host = { allows: () => false, effect: () => assert.fail('grant required') }
  await assert.rejects(runtime.invokeTool(methods[0], input, host), /授权/)
  setAvailability(info)
  assert.deepEqual(ids(), ['compute.inventory'])
  await assert.rejects(runtime.invokeTool(methods[0], input, { ...host, allows: () => true }), /停用/)
  setAvailability()
})
