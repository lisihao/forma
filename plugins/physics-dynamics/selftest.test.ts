import assert from 'node:assert/strict'
import test from 'node:test'
import { PluginRegistry } from '../../src/plugins/registry'
import dynamics from './index'

test('an S0 dynamics instance is released on disable', () => {
  const registry = new PluginRegistry()
  assert.ok(registry.install(dynamics))
  const lease = registry.physics.mount('physics-dynamics', (extension) => {
    if (extension.tier !== 'browser-rigid') throw Error('Wrong physics tier')
    const provider = extension.create()
    provider.load({ objects: [] })
    return provider
  })
  assert.equal(
    lease?.call('observe', (p) => p.observe().sleeping),
    true,
  )
  registry.disable(dynamics.id)
  assert.equal(lease?.active, false)
  registry.dispose()
})
