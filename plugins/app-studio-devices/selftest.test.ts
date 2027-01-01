import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginRuntime } from '../../src/plugins/runtime'
import { synth } from './sound'
import { studioDevices } from '../../tools/studio-apps/devices'
import devices from './index'
test('desktop produces local signal and refuses an unlisted browser destination before launch', async () => {
  const runtime = new PluginRuntime()
  assert.ok(runtime.install(devices))
  assert.ok(
    runtime.aiManifest({ widgets: ['assembly'] })[0].tools.some((t) => t.id === 'desktop.radio'),
  )
  const sound = synth('sea')
  assert.ok(sound[0].some((v) => Math.abs(v) > 0.001))
  const host = studioDevices()
  await assert.rejects(
    host.handle(
      'activate',
      {
        id: crypto.randomUUID(),
        device: 'browser',
        site: 'studio',
        approvedOrigin: 'https://example.invalid',
      },
      'http://127.0.0.1:5567',
      new AbortController().signal,
    ),
    /授权/,
  )
  host.close()
  runtime.disable(devices.id)
  assert.deepEqual(runtime.aiManifest(), [])
  runtime.dispose()
})
