import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginRuntime } from '../../src/plugins/runtime'
import { exposeMotion } from '../../src/motion/scope'
import type { MotionContext } from '../../src/motion/scope'
import poise from './index'

test('only mounted seats and current actor operations are offered to a planner', (t) => {
  const runtime = new PluginRuntime()
  t.after(() => runtime.dispose())
  assert.ok(runtime.install(poise))
  const context: MotionContext = {
    seats: [
      {
        ref: { objectId: 'seat-a', partId: 'pad', slot: 'center' },
        title: 'A',
        origin: [1, 0.47, 0],
        ground: 0,
        yaw: 0.2,
        size: [0.5, 0.42],
        finish: 0,
      },
    ],
    busy: false,
  }
  const tools = () =>
    runtime.aiManifest({ widgets: ['assembly'], detail: true }).flatMap((g) => g.tools)
  assert.deepEqual(tools(), [])
  const close = exposeMotion(() => context)
  t.after(close)
  assert.ok(tools().some((t) => t.id === 'motion.sit'))
  assert.ok(!tools().some((t) => t.id === 'motion.swap'))
  context.posture = { seat: 'seat-a', pose: 'crossL', hands: 'stack' }
  assert.ok(tools().some((t) => t.id === 'motion.swap'))
  context.busy = true
  assert.deepEqual(
    tools().map((t) => t.id),
    ['motion.cancel'],
  )
  runtime.disable(poise.id)
  assert.deepEqual(tools(), [])
})
