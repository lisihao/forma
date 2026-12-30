import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/seaside-speaker.world.json'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { readHabitat, widgetConfig } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { componentId, componentSnapshot } from '../src/world-query/components'
import { queryWorld } from '../src/world-query/query'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { publicHub } from '../tools/world-compiler'

test('second declarative design survives progress, parameter edit, undo/redo and portable reopen', async () => {
  const source = parseWorldIR(structuredClone(world))
  const { spec, receipt } = await assembleAssets(source, publicHub)
  assert.equal(receipt.ai, null)
  const { session } = openHabitat(spec)
  const view = () => readHabitat(session.current)
  const graph = () => componentSnapshot(view().spec)
  const config = () => {
    const current = view().spec
    const widget = current.widgets?.find((item) => item.id === 'soundbox')
    assert.ok(widget)
    return assemblySchema.parse(widgetConfig(widget, current.widgets))
  }
  const root = () => queryWorld(graph(), { id: 'soundbox' })[0]
  const childIds = () =>
    queryWorld(graph(), { relation: { kind: 'partOf', targetId: 'soundbox' }, limit: 32 })
      .map(({ id }) => id)
      .sort()
  const steps = ['cabinet', 'woofer', 'tweeter', 'controls', 'grille']
  const ids = steps.map((step) => componentId('soundbox', step)).sort()
  assert.deepEqual(childIds(), ids)
  assert.equal(root().state.progress, 5)
  assert.equal(root().state.total, 5)
  assert.equal(root().state.cabinet_width, 0.92)
  assert.equal(root().state.slats, 9)
  assert.equal(compileAssembly(config()).steps.find((step) => step.id === 'grille')?.pieces.length, 9)
  assert.ok(Math.abs(compileAssembly(config()).steps[0].pieces[0].size[0] - 0.92) < 1e-10)

  function edit(patch: Record<string, unknown>) {
    editHabitat(session, (draft) => {
      const widget = draft.widgets?.find((item) => item.id === 'soundbox')
      assert.ok(widget)
      widget.config = assemblySchema.parse({
        ...assemblySchema.parse(widgetConfig(widget, draft.widgets)),
        ...patch,
      })
    })
  }
  edit({ progress: 2 })
  assert.equal(root().state.progress, 2)
  assert.deepEqual(childIds(), ['soundbox--cabinet', 'soundbox--woofer'])
  edit({ values: { cabinet_width: 0.8, slats: 7 } })
  assert.equal(root().state.cabinet_width, 0.8)
  assert.equal(root().state.slats, 7)
  assert.deepEqual(childIds(), ['soundbox--cabinet', 'soundbox--woofer'])
  assert.ok(Math.abs(compileAssembly(config()).steps[0].pieces[0].size[0] - 0.8) < 1e-10)
  assert.equal(compileAssembly(config()).steps.find((step) => step.id === 'grille')?.pieces.length, 7)
  assert.equal(session.undo(), true)
  assert.equal(root().state.cabinet_width, 0.92)
  assert.equal(root().state.slats, 9)
  assert.equal(root().state.progress, 2)
  assert.equal(session.redo(), true)
  assert.equal(root().state.cabinet_width, 0.8)
  assert.equal(root().state.slats, 7)
  assert.deepEqual(childIds(), ['soundbox--cabinet', 'soundbox--woofer'])

  const updatedIR = liveWorldIR(source, view().spec, 'coastal-valley')
  const object = updatedIR.objects.find((item) => item.id === 'soundbox')
  assert.ok(object && object.kind === 'widget')
  assert.equal(assemblySchema.parse(object.config).progress, 2)
  assert.deepEqual(assemblySchema.parse(object.config).values, { cabinet_width: 0.8, slats: 7 })
  const saved = saveHabitat(session, 'coastal-valley', { worldIR: updatedIR })
  const reopened = openHabitat(JSON.parse(JSON.stringify(saved)))
  const reopenedGraph = componentSnapshot(readHabitat(reopened.session.current).spec)
  const reopenedRoot = queryWorld(reopenedGraph, { id: 'soundbox' })[0]
  assert.equal(reopenedRoot.state.progress, 2)
  assert.equal(reopenedRoot.state.cabinet_width, 0.8)
  assert.equal(reopenedRoot.state.slats, 7)
  assert.deepEqual(
    queryWorld(reopenedGraph, { relation: { kind: 'partOf', targetId: 'soundbox' }, limit: 32 })
      .map(({ id }) => id)
      .sort(),
    ['soundbox--cabinet', 'soundbox--woofer'],
  )
  edit({ progress: 5 })
  assert.deepEqual(childIds(), ids)
  assert.equal(root().state.slats, 7)
  for (const [cabinet_width, slats] of [
    [0.72, 5],
    [1, 13],
  ]) {
    edit({ values: { cabinet_width, slats } })
    const assembled = compileAssembly(config())
    const drivers = assembled.steps.find((step) => step.id === 'woofer')!.pieces
    const grille = assembled.steps.find((step) => step.id === 'grille')!.pieces
    assert.equal(drivers.length, 8)
    assert.ok(drivers[0].at[0] < 0 && drivers[1].at[0] > 0)
    assert.ok(Math.abs(drivers[0].at[0] + drivers[1].at[0]) < 1e-10)
    assert.equal(grille.length, slats)
    assert.deepEqual(childIds(), ids)
  }
})
