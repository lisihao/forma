import test from 'node:test'
import assert from 'node:assert/strict'
import { PluginRuntime } from '../../src/plugins/runtime'
import stage from './index'
import { skillPlugin } from './bundled'
import { solar } from '../../src/showcase/contracts'

test('one data folder contributes an inert and removable AI skill on compatible surfaces', async () => {
  const registry = new PluginRuntime()
  assert.ok(registry.install(stage))
  const data = {
    format: 'forma.showcase-skill/1',
    id: 'dawn',
    title: 'Dawn',
    description: 'Amber arc',
    author: 'test',
    effect: solar,
  }
  assert.throws(() => skillPlugin({ ...data, effect: { ...solar, shader: 'void main(){}' } }))
  const skill = skillPlugin(data)
  assert.ok(registry.install(skill))
  const [row] = registry.aiManifest({ widgets: ['showcase'] })
  assert.equal(row.tools[0].id, 'circle-dawn.cast')
  assert.deepEqual(registry.aiManifest({ widgets: ['unrelated'] }), [])
  const effect = await registry.invokeTool(
    row.tools[0].id,
    {},
    { allows: () => true, effect: (_, input) => input },
  )
  assert.deepEqual(effect, solar)
  registry.uninstall(skill.id)
  assert.deepEqual(registry.aiManifest({ widgets: ['showcase'] }), [])
  assert.ok(registry.widgets.get('showcase'))
  registry.dispose()
})
