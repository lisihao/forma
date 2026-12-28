import test from 'node:test'
import assert from 'node:assert/strict'
import catalog from '../public/assets/hub/catalog.json'
import { assetEntry } from '../src/assets-hub/store'
import { assetWidget } from '../src/assets-hub/objects'
import { keepsakeSchema } from '../plugins/widget-keepsake/index'

test('both public keepsakes assemble through assetWidget using declarative parameters', () => {
  for (const uri of ['asset://forma/star-lantern@1', 'asset://forma/moon-chime@1']) {
    const entry = assetEntry.parse(catalog.find((row) => row.uri === uri))
    const widget = assetWidget(
      { kind: 'asset', id: 'souvenir', asset: uri, position: [0.1, 0.2] },
      { entry },
    )
    assert.equal(widget.type, 'keepsake')
    const config = keepsakeSchema.parse(widget.config)
    assert.equal(config.anchor, 'loop')
    assert.deepEqual(config.position, [0.1, 0.2])
  }
})

test('other URIs can reuse the public widget with a different shape and palette', () => {
  const original = assetEntry.parse(catalog.find((row) => row.uri === 'asset://forma/star-lantern@1'))
  const entry = assetEntry.parse({
    ...original,
    uri: 'asset://studio/copper-moon@1',
    widget: {
      type: 'keepsake',
      config: { shape: 'moon', metal: '#ab5623', glow: '#ffcc77', tubes: 7 },
    },
  })
  const result = assetWidget(
    { kind: 'asset', id: 'custom', asset: entry.uri, position: [0, 0] },
    { entry },
  )
  assert.equal(keepsakeSchema.parse(result.config).tubes, 7)
  assert.equal(keepsakeSchema.parse(result.config).metal, '#ab5623')
})
