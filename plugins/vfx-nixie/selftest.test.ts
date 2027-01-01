import test from 'node:test'
import assert from 'node:assert/strict'
import { PluginRuntime } from '../../src/plugins/runtime'
import nixie from './index'
import { solar } from '../../src/showcase/contracts'

test('the optical tool accepts only a bounded declarative stamp', async () => {
  const rt = new PluginRuntime()
  assert.ok(rt.install(nixie))
  const log: unknown[] = []
  const h = {
    allows: () => true,
    effect: (_id: string, input: unknown) => {
      log.push(input)
    },
  }
  await rt.invokeTool('vfx-nixie.cast', {}, h)
  assert.deepEqual(log, [solar])
  await assert.rejects(rt.invokeTool('vfx-nixie.replay', { ...solar, x: 0, z: 1, radius: 100 }, h))
  assert.equal(log.length, 1)
  rt.disable(nixie.id)
  assert.deepEqual(rt.aiManifest(), [])
  rt.dispose()
})
