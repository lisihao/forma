import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginRuntime } from '../../src/plugins/runtime'
import editor, { attachNativeTools } from './index'
test('mirror discovers only while connected and discovery never grants editor control', async () => {
  const runtime = new PluginRuntime()
  assert.ok(runtime.install(editor))
  const disconnect = attachNativeTools({}, [
    {
      name: 'humanoit_inspect',
      description: 'Inspect the current wardrobe',
      inputSchema: { type: 'object' },
    },
  ])
  const id = 'humanoit.humanoit_inspect'
  assert.ok(runtime.aiManifest({ detail: true })[0].tools.some((t) => t.id === id))
  let invoked = false
  await assert.rejects(
    runtime.invokeTool(
      id,
      {},
      {
        allows: () => false,
        effect: () => {
          invoked = true
        },
      },
    ),
    /授权/,
  )
  assert.equal(invoked, false)
  disconnect()
  assert.ok(!runtime.aiManifest({ detail: true })[0].tools.some((t) => t.id === id))
  runtime.dispose()
})
