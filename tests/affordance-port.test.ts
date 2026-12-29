import assert from 'node:assert/strict'
import test from 'node:test'
import { PluginRegistry } from '../src/plugins/registry'
import type { FormaPlugin } from '../src/plugins/types'

const manifest = (id: string) => ({
  id,
  apiVersion: 1 as const,
  version: '1.0.0',
  title: id,
  description: 'Test plugin',
})
const extension = { id: 'seat', title: 'Seat', world: 'home', install() {} }

test('affordances follow plugin lifecycle and remain isolated from old ports', () => {
  const registry = new PluginRegistry()
  const plugin: FormaPlugin = {
    ...manifest('home'),
    register(host) {
      host.affordances.register(extension)
      host.lenses.register({ id: 'seat', title: 'Lens', mode: 0, barrel: 0 })
    },
  }
  assert.equal(registry.install(plugin), true)
  assert.equal(registry.affordances.get('seat')?.world, 'home')
  assert.equal(registry.lenses.get('seat')?.title, 'Lens')
  assert.deepEqual(
    registry.list()[0].extensions.map((x) => x.port),
    ['affordances', 'lenses'],
  )
  assert.equal(
    registry.install({
      ...manifest('duplicate'),
      register: (host) => {
        host.affordances.register(extension)
      },
    }),
    false,
  )
  assert.equal(registry.affordances.list().length, 1)
  assert.equal(registry.disable('home'), true)
  assert.equal(registry.affordances.get('seat'), undefined)
  assert.equal(registry.lenses.get('seat'), undefined)
  assert.equal(registry.knows('affordances', 'seat'), true)
  assert.equal(registry.enable('home'), true)
  assert.equal(registry.affordances.get('seat')?.world, 'home')
  assert.equal(registry.uninstall('home'), true)
  assert.equal(registry.knows('affordances', 'seat'), false)
  assert.equal(registry.lenses.get('seat'), undefined)
})

test('failed and invalid registrations roll back without touching other ports', () => {
  const registry = new PluginRegistry()
  assert.equal(
    registry.install({
      ...manifest('lens'),
      register(host) {
        host.lenses.register({ id: 'seat', title: 'Lens', mode: 0, barrel: 0 })
      },
    }),
    true,
  )
  assert.equal(
    registry.install({
      ...manifest('failed'),
      register(host) {
        host.affordances.register(extension)
        throw Error('failure')
      },
    }),
    false,
  )
  assert.equal(registry.affordances.get('seat'), undefined)
  assert.equal(registry.lenses.get('seat')?.title, 'Lens')
  assert.equal(
    registry.install({
      ...manifest('invalid'),
      register(host) {
        host.affordances.register({ ...extension, world: '' })
      },
    }),
    false,
  )
  assert.equal(registry.affordances.list().length, 0)
})
