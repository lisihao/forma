import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { PluginRuntime } from '../../src/plugins/runtime'
import { plugins } from '../../src/plugins/catalog'
import { openRoom, digest } from './archive'
import { publicChecksums } from './public-checksums'
import interiors from './index'
import type { ToolAsset } from '../../src/plugins/ai-manifest'
test('registered list resolves both original rooms, including source, 25 axial views and guide', async () => {
  const r = new PluginRuntime()
  assert.ok(r.install(interiors))
  assert.ok(plugins.widgets.get('assembly'))
  const entries = (await r.invokeTool(
    'depth-interior.list',
    {},
    { allows: (s) => s === 'read', effect: () => assert.fail() },
  )) as ToolAsset[]
  assert.equal(entries.length, 2)
  for (const { uri } of entries) {
    const key = uri.split('://')[1]
    const data = await readFile(
      new URL('../../public/plugins/material-depth-interior/' + key + '.fdi', import.meta.url),
    )
    assert.equal(await digest(data), publicChecksums[key])
    const { source, guide, depth, meta } = await openRoom(data, uri)
    assert.equal(guide.length, 96 ** 3)
    assert.equal(depth.length, meta.width * meta.height * 25 * 2)
    assert.equal(source.objects[0].kind, 'widget')
    data[data.length - 1] ^= 1
    await assert.rejects(openRoom(data, uri), /校验/)
  }
  r.dispose()
})
