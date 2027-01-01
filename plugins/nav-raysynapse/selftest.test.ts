import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PluginRuntime } from '../../src/plugins/runtime'
import { exposeMotion, type MotionContext } from '../../src/motion/scope'
import nav from './index'

test('Navigation is optional, exposes the mounted seats only and delegates to the motion owner', async (t) => {
  const host = new PluginRuntime()
  const ctx: MotionContext = {
    seats: [
      {
        ref: { objectId: 'orchard', partId: 'pad', slot: 'center' },
        origin: [2, 0.46, 1],
        title: '果园椅',
        ground: 0,
        yaw: 0,
        size: [0.5, 0.5],
        finish: 0,
      },
    ],
    busy: false,
  }
  t.after(() => host.dispose())
  t.after(exposeMotion(() => ctx))
  assert.ok(host.install(nav))
  const tools = () =>
    host.aiManifest({ widgets: ['showcase'] }).flatMap((g) => g.tools.map((t) => t.id))
  assert.deepEqual(tools(), [])
  ctx.navigation = 'raysynapse'
  assert.deepEqual(tools(), ['navigation.orchard'])
  const call = await host.invokeTool(
    'navigation.orchard',
    {},
    {
      allows: (scope) => scope === 'make',
      effect: async (name, input) => ({ name, input }),
    },
  )
  assert.deepEqual(call, {
    name: 'motion.sit',
    input: { seat: 'orchard', pose: 'closed', hands: 'separate' },
  })
  ctx.busy = true
  assert.deepEqual(tools(), [])
  ctx.busy = false
  host.disable(nav.id)
  assert.equal(host.navigation.get(ctx.navigation), undefined)
  assert.deepEqual(tools(), [])
  host.enable(nav.id)
  assert.equal(typeof host.navigation.get(ctx.navigation)?.create, 'function')
  assert.deepEqual(tools(), ['navigation.orchard'])
})
