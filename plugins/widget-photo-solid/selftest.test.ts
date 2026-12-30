import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginRegistry } from '../../src/plugins/registry'
import type { WidgetExtension, WidgetState } from '../../src/plugins/types'
import plugin, { photoSolidSchema, type PhotoSolidConfig } from './index'

const input = {
  position: [0, 0],
  angle: 0,
  height: 28,
  depth: 20,
  stand: 'oval',
  finish: 'stone',
  tone: 'ivory',
  width: 16,
  rows: 16,
  field: Buffer.alloc(256, 128).toString('base64'),
  texture: 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
  progress: 0,
}
test('photo solid validates inputs and exposes three assembly stages', () => {
  const c = photoSolidSchema.parse(input)
  assert.throws(() => photoSolidSchema.parse({ ...input, field: 'AA==' }))
  assert.throws(() => photoSolidSchema.parse({ ...input, texture: 'AAAA' }))
  assert.throws(() => photoSolidSchema.parse({ ...input, height: 51 }))
  const registry = new PluginRegistry()
  assert.ok(registry.install(plugin))
  const ext = registry.widgets.get('photo-solid') as WidgetExtension<PhotoSolidConfig>
  assert.equal(ext.assembly!.read(c).steps.length, 3)
  const edited = ext.assembly!.edit(c, { progress: 2, values: { height: 30 } })
  assert.equal(edited.height, 30)
  assert.equal(ext.describe!(edited).parts?.length, 2)
})

test('mount reuses geometry while parameters change and disposes on disable', async () => {
  const THREE = await import('three')
  const original = THREE.TextureLoader.prototype.load
  THREE.TextureLoader.prototype.load = function (_url, onLoad) {
    const t = new THREE.Texture<HTMLImageElement>()
    queueMicrotask(() => onLoad?.(t))
    return t
  }
  try {
    const registry = new PluginRegistry()
    assert.ok(registry.install(plugin))
    const ext = registry.widgets.get('photo-solid') as WidgetExtension<PhotoSolidConfig>
    const root = new THREE.Group()
    const handle = registry.widgets.mount('photo-solid', (w, signal) =>
      (w as WidgetExtension<PhotoSolidConfig>).mount({
        root,
        signal,
        id: 'test',
        title: 'test',
        desk: { x: 0, z: 0, top: 0 },
        request() {},
        dispatch() {},
      }),
    )!
    const c = photoSolidSchema.parse({ ...input, progress: 2 })
    handle.call('update', (w) => w.update({ config: c, view: {} } as WidgetState<PhotoSolidConfig>))
    assert.equal(
      (handle.call('diagnostics', (w) => w.diagnostics!()) as { generation: number }).generation,
      1,
    )
    handle.call('update', (w) =>
      w.update({ config: { ...c, height: 30 }, view: {} } as WidgetState<PhotoSolidConfig>),
    )
    assert.equal(
      (handle.call('diagnostics', (w) => w.diagnostics!()) as { generation: number }).generation,
      1,
    )
    assert.equal(
      handle.call('parts', (w) => w.parts!().length),
      2,
    )
    registry.disable(plugin.id)
    await Promise.resolve()
    assert.equal(root.children.length, 0)
    assert.ok(ext)
  } finally {
    THREE.TextureLoader.prototype.load = original
  }
})
