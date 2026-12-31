import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/seaside-residence.world.json'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { readHabitat, widgetConfig } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { editAssemblyComponent } from '../src/world-planner/assembly'
import { componentSnapshot } from '../src/world-query/components'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { publicHub } from '../tools/world-compiler'

test('compound components follow root, change only authorized geometry, and persist in the same archive', async () => {
  const { spec } = await assembleAssets(parseWorldIR(structuredClone(world)), publicHub)
  const { session } = openHabitat(spec)
  const current = () => readHabitat(session.current).spec
  const config = () => {
    const spec = current()
    return assemblySchema.parse(
      widgetConfig(
        spec.widgets!.find((w) => w.id === 'villa')!,
        spec.widgets,
      ),
    )
  }
  const graph = () => componentSnapshot(current())
  const entity = (id: string) => graph().entities.find((e) => e.id === id)!
  const pieces = () => compileAssembly(config()).steps.flatMap((s) => s.pieces)
  assert.equal(compileAssembly(config()).steps.length, 10)
  for (const part of ['window', 'door', 'sofa']) {
    assert.deepEqual(entity('villa--' + part).relations, [{ kind: 'partOf', targetId: 'villa' }])
    assert.deepEqual(entity('villa--' + part).capabilities, ['set_parameter'])
  }
  const old = pieces()
  const before = entity('villa--window').position
  editHabitat(session, (draft) => {
    const w = draft.widgets!.find((w) => w.id === 'villa')!
    const config = assemblySchema.parse(widgetConfig(w, draft.widgets))
    w.config = { ...config, position: [0.2, -0.1] }
  })
  const after = entity('villa--window').position
  assert.ok(Math.abs(after[0] - before[0] - 0.2) < 1e-8)
  assert.ok(Math.abs(after[2] - before[2] + 0.1) < 1e-8)
  editAssemblyComponent(session, 'villa', 'window', { window_width: 8.5 })
  assert.equal(entity('villa--window').state.window_width, 8.5)
  const changed = pieces()
  assert.notDeepEqual(
    changed.filter((p) => p.component === 'window'),
    old.filter((p) => p.component === 'window'),
  )
  assert.deepEqual(
    changed.filter((p) => p.component !== 'window'),
    old.filter((p) => p.component !== 'window'),
  )
  assert.throws(() => editAssemblyComponent(session, 'villa', 'window', { door_angle: 45 }))
  assert.throws(() => editAssemblyComponent(session, 'villa', 'window', { window_width: 99 }))
  assert.equal(session.undo(), true)
  assert.equal(entity('villa--window').state.window_width, 7.9)
  assert.equal(session.redo(), true)
  assert.equal(entity('villa--window').state.window_width, 8.5)
  const reopened = openHabitat(JSON.parse(JSON.stringify(saveHabitat(session, 'coastal-valley'))))
  assert.equal(
    componentSnapshot(readHabitat(reopened.session.current).spec).entities.find(
      (e) => e.id === 'villa--window',
    )!.state.window_width,
    8.5,
  )
  editAssemblyComponent(session, 'villa', 'door', { door_angle: 45 })
  const door45 = pieces().find((p) => p.component === 'door')!
  assert.equal(door45.rotate[1], 45)
  // The left edge is fixed at the declared hinge as the leaf rotates.
  assert.ok(Math.abs(door45.at[0] - 0.5 * Math.cos(Math.PI / 4) - 2.4) < 1e-9)
  assert.ok(Math.abs(door45.at[2] + 0.5 * Math.sin(Math.PI / 4) - 2.42) < 1e-9)
  editAssemblyComponent(session, 'villa', 'sofa', { sofa_width: 3.5 })
  assert.equal(pieces().find((p) => p.component === 'sofa')!.size[0], 3.5)
})

test('component binding works for a non-house assembly and rejects cross-component parameter leakage', async () => {
  const source = {
    scale: 1,
    position: [0, 0],
    angle: 0,
    values: {},
    design: {
      parameters: [
        { key: 'blade_length', label: 'Blade length', min: 1, max: 3, step: 1, unit: 'm', initial: 2 },
      ],
      components: [{ id: 'blade', title: 'Blade', parameters: ['blade_length'] }],
      steps: [
        {
          id: 'build',
          title: 'Build',
          pieces: [
            { component: 'blade', size: ['blade_length', 1, 1], at: [0, 1, 0], finish: 'metal' },
          ],
        },
      ],
    },
  }
  const c = assemblySchema.parse(source)
  assert.equal(compileAssembly(c).steps[0].pieces[0].component, 'blade')
  assert.equal(
    compileAssembly(assemblySchema.parse({ ...c, values: { blade_length: 3 } })).steps[0].pieces[0]
      .size[0],
    3,
  )
  const input = structuredClone(world)
  input.objects[0].id = 'fan'
  input.objects[0].config = source as (typeof input.objects)[0]['config']
  const { spec } = await assembleAssets(parseWorldIR(input), publicHub)
  const { session } = openHabitat(spec)
  editAssemblyComponent(session, 'fan', 'blade', { blade_length: 3 })
  const blade = componentSnapshot(readHabitat(session.current).spec).entities.find(
    (e) => e.id === 'fan--blade',
  )!
  assert.equal(blade.state.blade_length, 3)
  assert.equal(session.undo(), true)
  assert.equal(
    componentSnapshot(readHabitat(session.current).spec).entities.find((e) => e.id === 'fan--blade')!
      .state.blade_length,
    2,
  )
  const bad = structuredClone(source)
  bad.design.steps[0].pieces.push({
    component: 'other',
    size: ['blade_length', 1, 1],
    at: [0, 0, 0],
    finish: 'metal',
  })
  assert.throws(() => assemblySchema.parse(bad))
})
