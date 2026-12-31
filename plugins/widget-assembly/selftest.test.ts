import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Group } from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import type { WidgetExtension, WidgetInstance, WidgetState } from '../../src/plugins/types'
import type { AssemblyConfig } from '../../src/composer/assembly'
import plugin from './index'

test('assembly publishes, constructs and disposes only the declared prefix', () => {
  const registry = new PluginRegistry()
  assert.ok(registry.install(plugin))
  const ext = registry.widgets.get('assembly') as WidgetExtension<AssemblyConfig>
  const base = ext.schema.parse({
    scale: 1,
    progress: 1,
    design: {
      parameters: [],
      steps: [
        { id: 'a', title: 'A', pieces: [{ size: [1, 0.2, 1], at: [0, 0.1, 0], finish: 'matte' }] },
        {
          id: 'b',
          title: 'B',
          after: ['a'],
          pieces: [{ size: [0.1, 0.8, 0.1], at: [0, 0.6, 0], finish: 'matte' }],
        },
      ],
    },
  })
  assert.equal(ext.describe!(base).parts?.length, 1)
  const root = new Group()
  const handle = registry.widgets.mount<WidgetInstance<AssemblyConfig>>('assembly', (w, signal) =>
    (w as WidgetExtension<AssemblyConfig>).mount({
      root,
      id: 'test',
      title: 'Test',
      signal,
      desk: { x: 0, z: 0, top: 1 },
      request() {},
      dispatch() {},
    }),
  )
  assert.ok(handle?.active)
  for (const progress of [1, 2, 0]) {
    const config = ext.assembly!.edit(base, { progress })
    handle.call('update', (widget) =>
      widget.update({ config, view: {} } as WidgetState<AssemblyConfig>),
    )
    assert.equal(
      handle.call('parts', (widget) => widget.parts!().length),
      progress,
    )
  }
  registry.disable(plugin.id)
  assert.equal(root.children.length, 0)
})
