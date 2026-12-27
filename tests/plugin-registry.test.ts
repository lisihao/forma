import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { createKinematic } from '../src/physics/kinematic'
import { PluginRegistry } from '../src/plugins/registry'
import type { FormaPlugin, PluginHost } from '../src/plugins/types'

const plugin = (id: string, register: FormaPlugin['register']): FormaPlugin => ({
  id,
  apiVersion: 1,
  version: '1.0.0',
  title: id,
  description: 'Registry fixture',
  register,
})
const lens = (id: string) => ({ id, title: id, barrel: 0, mode: 0 as const })
test('a failed registration rolls back only its own contributions and closes its host', () => {
  const registry = new PluginRegistry()
  let leaked!: PluginHost
  assert.ok(
    registry.install(
      plugin('good', (host) => {
        host.lenses.register(lens('clean'))
      }),
    ),
  )
  assert.equal(
    registry.install(
      plugin('bad', (host) => {
        leaked = host
        host.lenses.register(lens('partial'))
        host.lenses.register(lens('clean'))
      }),
    ),
    false,
  )
  assert.throws(() => leaked.lenses.register(lens('late')), /closed/)
  assert.equal(
    registry.install(
      plugin('throws', () => {
        throw Error('boom')
      }),
    ),
    false,
  )
  assert.deepEqual(
    registry.lenses.list().map((x) => x.id),
    ['clean'],
  )
  assert.deepEqual(
    registry.errors.map((x) => [x.pluginId, x.phase]),
    [
      ['bad', 'register'],
      ['throws', 'register'],
    ],
  )
  assert.equal(
    registry.install({ ...plugin('invalid', () => {}), apiVersion: 2 } as unknown as FormaPlugin),
    false,
  )
  assert.equal(registry.list().length, 1)
})

test('failed mounts release the host root, failed updates quarantine the instance, cleanup runs once in reverse', () => {
  const registry = new PluginRegistry(),
    events: string[] = []
  assert.ok(
    registry.install(
      plugin('fixtures', (host) => {
        host.widgets.register({
          id: 'fault',
          title: 'Fault',
          schema: z.object({}),
          mount() {
            throw Error('bad mount')
          },
        })
        host.lenses.register(lens('working'))
        return () => {
          events.push('plugin')
          throw Error('dispose bug')
        }
      }),
    ),
  )
  const bad = registry.widgets.mount(
    'fault',
    (w) => w.mount({} as never),
    () => events.push('detached'),
  )
  assert.equal(bad, undefined)
  const other = registry.widgets.mount('fault', () => ({
    dispose() {
      events.push('other')
    },
  }))!
  const test = registry.widgets.mount(
    'fault',
    (_, signal) => ({
      update() {
        throw Error('broken update')
      },
      dispose() {
        assert.ok(signal.aborted)
        events.push('fault')
        throw Error('broken disposer')
      },
    }),
    () => events.push('root'),
  )!
  test.call('update', (w) => w.update())
  test.call('update', (w) => w.update())
  test.dispose()
  assert.equal(test.active, false)
  assert.equal(other.active, true)
  const good = registry.lenses.mount('working', () => ({
    update() {
      return 19
    },
    dispose() {
      events.push('working')
    },
  }))!
  assert.equal(
    good.call('update', (w) => w.update()),
    19,
  )
  assert.ok(registry.disable('fixtures'))
  assert.deepEqual(events, ['detached', 'fault', 'root', 'plugin', 'working', 'other'])
  assert.deepEqual(
    registry.errors.map((x) => x.phase),
    ['mount', 'update', 'dispose', 'dispose'],
  )
  assert.equal(registry.errors[1].extensionId, 'fault')
  assert.equal(registry.widgets.list().length, 0)
  assert.ok(registry.enable('fixtures'))
  assert.ok(registry.uninstall('fixtures'))
  assert.deepEqual(registry.list(), [])
  assert.equal(good.active, false)
  assert.equal(registry.lenses.list().length, 0)
})

test('disposing a registration revokes its mounts; re-enable cannot revive a late async result', async () => {
  const registry = new PluginRegistry()
  let release!: () => void
  let unblock!: () => void
  const wait = new Promise<void>((resolve) => {
    unblock = resolve
  })
  registry.install(
    plugin('async', (host) => {
      const item = host.models.register({
        id: 'local',
        title: 'Local',
        mode: 'device',
        plan: async () => {
          await wait
          return 42
        },
      })
      release = item.dispose
    }),
  )
  const result = registry.models.run('local', (m, signal) => m.plan('anything', { signal }))
  release()
  release()
  assert.equal(registry.models.get('local'), undefined)
  assert.ok(registry.disable('async') && registry.enable('async'))
  unblock()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(await registry.models.run('local', (m, signal) => m.plan('anything', { signal })), 42)
  registry.dispose()
})

test('untyped async lifecycle violations cannot leak rejected promises', async () => {
  const registry = new PluginRegistry()
  const asyncPlugin = plugin('wrong', (async (host: PluginHost) => {
    host.lenses.register(lens('bad'))
    throw Error('late rejection')
  }) as unknown as FormaPlugin['register'])
  assert.equal(registry.install(asyncPlugin), false)
  assert.equal(registry.lenses.get('bad'), undefined)
  registry.install(
    plugin('good', (host) => {
      host.lenses.register(lens('good'))
    }),
  )
  const scope = registry.lenses.mount('good', () => ({
    async dispose() {
      throw Error('cleanup rejected')
    },
    async update() {
      throw Error('update rejected')
    },
  }))!
  scope.call('update', (x) => x.update())
  // A checker must see an asynchronous cleanup violation before the next turn.
  assert.ok(registry.errors.some((e) => e.message === 'dispose must be synchronous'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(scope.active, false)
  assert.ok(registry.errors.some((e) => e.message === 'late rejection'))
  assert.ok(registry.errors.some((e) => e.message === 'cleanup rejected'))
  assert.ok(registry.errors.some((e) => e.message === 'update rejected'))
})

test('interactive ports reject non-callable reviews and undeclared local file slots', () => {
  const registry = new PluginRegistry()
  assert.equal(
    registry.install(
      plugin('bad-input', (host) => {
        host.importers.register({
          id: 'broken',
          title: 'Broken',
          accept: () => true,
          infer: () => ({}),
          shape: (base) => base,
          review: 'not a function' as never,
        })
      }),
    ),
    false,
  )
  assert.equal(
    registry.install(
      plugin('bad-asset', (host) => {
        host.actors.register({
          id: 'broken',
          title: 'Broken',
          resources: ['/plugins/guest/default.bin'],
          file: { accept: '.bin', resource: '/plugins/other/default.bin', async validate() {} },
          mount() {
            throw Error('mount should never run')
          },
        })
      }),
    ),
    false,
  )
  assert.equal(registry.errors.length, 2)
  assert.deepEqual(registry.resources(), [])
  assert.deepEqual(registry.list(), [])
})

test('physics registrations validate, revoke and reuse the normal plugin lifecycle', () => {
  const registry = new PluginRegistry()
  const create = createKinematic
  let revoke!: () => void
  const definition = { id: 'kinematic', title: 'Kinematic', tier: 'kinematic' as const, create }
  assert.equal(
    registry.install(
      plugin('physics', (host) => {
        revoke = host.physics.register(definition).dispose
      }),
    ),
    true,
  )
  assert.equal(registry.physics.get('kinematic')?.create, create)
  assert.deepEqual(
    registry.physics.list().map((entry) => entry.id),
    ['kinematic'],
  )
  assert.equal(registry.disable('physics'), true)
  assert.equal(registry.physics.get('kinematic'), undefined)
  assert.equal(registry.knows('physics', 'kinematic'), true)
  assert.equal(
    registry.install(plugin('competitor', (host) => host.physics.register(definition).dispose)),
    false,
  )
  assert.equal(registry.enable('physics'), true)
  revoke()
  revoke()
  assert.equal(registry.physics.get('kinematic'), undefined)
  assert.equal(
    registry.install(plugin('competitor', (host) => host.physics.register(definition).dispose)),
    true,
  )
  assert.equal(registry.uninstall('competitor'), true)
  assert.equal(registry.uninstall('physics'), true)
  assert.equal(
    registry.install(
      plugin('invalid-physics', (host) => {
        host.physics.register({ id: 'bad', title: 'Bad', create: 42 as never })
      }),
    ),
    false,
  )
  assert.deepEqual(registry.physics.list(), [])
})
