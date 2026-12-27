import assert from 'node:assert/strict'
import { test } from 'node:test'
import island from '../examples/habitat/project-island.world.json'
import { publicHub } from '../tools/world-compiler'
import { assembleAssets, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { schema } from '../plugins/forge-sculta/artifact'
import { readHabitat, widgetConfig, type HabitatSpec } from '../src/composer/habitat'
import { dispatchWidget, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { editPart } from '../src/composer/part-edit'

const result = await assembleAssets(parseWorldIR(island), publicHub)
const read = (s: HabitatSpec, id: string) =>
  schema.parse(
    widgetConfig(
      s.widgets!.find((w) => w.id === id)!,
      s.widgets,
    ),
  )
test('edits one shared instance while retaining actions, rules, IR and the original receipt', async () => {
  const s = openHabitat(result.spec).session
  const live = () => readHabitat(s.current)
  const view = live()
  const before = s.save()
  const original = read(view.spec, 'visual')
  const names = original.app!.materials.map((m) => m.part)
  editPart(s, 'visual', names, 'rim', { matter: 'oak', glow: 'blue' })
  const after = live()
  const edits = [{ part: 'rim', matter: 'oak', glow: 'blue' }]
  assert.deepEqual(read(after.spec, 'visual'), { ...original, partEdits: edits })
  assert.deepEqual(after.facts, view.facts)
  assert.deepEqual(after.environment, view.environment)
  assert.deepEqual(
    after.spec.widgets!.filter((w) => w.id !== 'visual'),
    view.spec.widgets!.filter((w) => w.id !== 'visual'),
  )
  assert.equal(after.spec.widgets!.find((w) => w.id === 'visual')!.shared?.from, 'engine')
  s.undo()
  assert.deepEqual(s.save(), before)
  s.redo()
  const ir = liveWorldIR(result.ir, live().spec, view.spec.meta.skin)
  const packed = saveHabitat(s, view.spec.meta.skin, { worldIR: ir })
  const next = openHabitat(packed)
  const world = await recompileWorld(next.worldIR!, readHabitat(next.session.current).spec)
  assert.deepEqual(read(world.spec, 'visual').partEdits, edits)
  dispatchWidget(s, 'visual', 'turn')
  assert.equal(read(live().spec, 'visual').turn, 1)
  assert.deepEqual(read(live().spec, 'visual').partEdits, edits)
})
test('unknown parts and invalid finishes fail before a Workspace change', () => {
  const s = openHabitat(result.spec).session
  const before = s.save()
  assert.throws(() => editPart(s, 'beacon', ['lens'], 'missing', { glow: 'amber' }), /未知部件/)
  assert.throws(() => editPart(s, 'beacon', ['lens'], 'lens', { roughness: 2 }))
  assert.deepEqual(s.save(), before)
  assert.equal(s.status, 'idle')
})
