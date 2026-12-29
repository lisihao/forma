import test from 'node:test'
import assert from 'node:assert/strict'
import { PluginRuntime } from '../../src/plugins/runtime'
import plugin from './index'
import { schedulerBinary, schedulerDigest, shelfBinary, shelfDigest } from './solvers'
import type { ComputeRequest } from '../../src/world-capabilities/contract'

test('S0 compute runs both reviewed modules, aborts on disable and restarts cleanly', async () => {
  const registry = new PluginRuntime()
  assert.equal(registry.install(plugin), true)
  const request: ComputeRequest = {
    binary: schedulerBinary,
    digest: schedulerDigest,
    allowedEffects: ['show-summary'],
    budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 200 },
    input: [4, 8, 8, 0, 3, 4, 2, 0, 2, 4, 5, 1, 3, 2, 4, 2, 2, 4, 1],
  }
  const run = () => registry.compute.run('wasm-local', request)
  const result = await run()
  assert.equal(result.status, 'ok')
  assert.equal(result.data.values[0], 5)
  assert.deepEqual(result.effects, [{ type: 'show-summary' }])
  const pending = run()
  assert.equal(registry.disable(plugin.id), true)
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(registry.compute.get('wasm-local'), undefined)
  await assert.rejects(run(), /Unavailable/)
  assert.equal(registry.enable(plugin.id), true)
  const second = await registry.compute.run('wasm-local', {
    ...request,
    binary: shelfBinary,
    digest: shelfDigest,
    input: [4, 9, 68, 1, 2, 2, 5, 3, 1, 6, 4],
  })
  assert.equal(second.status, 'ok')
  assert.equal(second.data.values[0], 10)
  registry.dispose()
  assert.deepEqual(registry.compute.list(), [])
  assert.deepEqual(registry.errors, [])
})
