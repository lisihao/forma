import assert from 'node:assert/strict'
import test from 'node:test'
import example from '../examples/habitat/seaside-atelier.world.json'
import { facadeSchema, slatCount } from '../plugins/widget-facade/model'
import { readHabitat, widgetConfig } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { componentId, componentSnapshot } from '../src/world-query/components'
import { queryWorld } from '../src/world-query/query'
import { createReadAccess } from '../src/world-query/read-access'
import { publicHub } from '../tools/world-compiler'

async function setup() {
  const source = parseWorldIR(structuredClone(example))
  const { spec } = await assembleAssets(source, publicHub)
  const { session } = openHabitat(spec)
  const view = () => readHabitat(session.current)
  const graph = () => componentSnapshot(view().spec)
  const query = (id: string) => queryWorld(graph(), { id })[0]
  function update(id: string, patch: Record<string, unknown>) {
    editHabitat(session, (draft) => {
      const widget = draft.widgets?.find((item) => item.id === id)
      assert.ok(widget)
      widget.config = facadeSchema.parse({
        ...facadeSchema.parse(widgetConfig(widget, draft.widgets)),
        ...patch,
      })
    })
  }
  return { source, session, view, graph, query, update }
}

test('assembled widgets project stable parent and child facts through edits, undo and source export', async () => {
  const { source, session, view, graph, query, update } = await setup()
  const west = query('west')
  const east = query('east')
  const screen = query('west--screen')
  const eastScreen = query('east--screen')
  assert.ok(west && east && screen && eastScreen)
  assert.equal(componentId('west', 'screen'), 'west--screen')
  assert.deepEqual(screen.relations, [{ kind: 'partOf', targetId: 'west' }])
  assert.deepEqual(eastScreen.relations, [{ kind: 'partOf', targetId: 'east' }])
  assert.equal(screen.state.widthMm, 2400)
  assert.equal(eastScreen.state.widthMm, 1700)
  assert.ok(screen.capabilities.includes('respace'))
  const siblingBefore = structuredClone(eastScreen)
  const identity = graph()
    .entities.map(({ id }) => id)
    .sort()
  const access = createReadAccess(graph)
  access.grant('measurement', 'west--screen', ['id', 'count', 'widthMm'])
  const countAt = (width: number) =>
    slatCount(
      facadeSchema.parse({
        position: [-0.375, 0.1],
        angle: 6,
        width,
        radius: 160,
        pitch: 160,
        finish: 'oak',
        detail: true,
      }),
    )
  assert.deepEqual(access.read('measurement', 'west--screen', ['id', 'count', 'widthMm']), {
    status: 'ok',
    values: { id: 'west--screen', count: countAt(2400), widthMm: 2400 },
  })
  update('west', { width: 2000 })
  assert.equal(query('west--screen').state.widthMm, 2000)
  assert.deepEqual(query('east--screen'), siblingBefore)
  assert.deepEqual(
    graph()
      .entities.map(({ id }) => id)
      .sort(),
    identity,
  )
  assert.deepEqual(access.read('measurement', 'west--screen', ['count']), {
    status: 'ok',
    values: { count: countAt(2000) },
  })
  const edited = liveWorldIR(source, view().spec, 'coastal-valley')
  const westIR = edited.objects.find((item) => item.id === 'west')
  assert.ok(westIR && westIR.kind === 'widget')
  assert.equal(facadeSchema.parse(westIR.config).width, 2000)
  assert.equal(session.undo(), true)
  assert.equal(query('west--screen').state.widthMm, 2400)
  assert.deepEqual(access.read('measurement', 'west--screen', ['count']), {
    status: 'ok',
    values: { count: countAt(2400) },
  })
  assert.equal(session.redo(), true)
  assert.equal(query('west--screen').state.widthMm, 2000)
  const semantic = graph()
  update('west', { detail: false })
  assert.deepEqual(graph(), semantic, 'display detail does not change the world facts')
  assert.deepEqual(query('east--screen'), siblingBefore)
  assert.deepEqual(access.read('measurement', 'west--screen', ['widthMm']), {
    status: 'ok',
    values: { widthMm: 2000 },
  })
  access.revoke('measurement')
  assert.deepEqual(access.read('measurement', 'west--screen', ['count']), { status: 'unauthorized' })
})

test('projection validates IDs and only publishes explicit state, not raw widget config', async () => {
  const { graph, query, update } = await setup()
  for (const [owner, part] of [
    ['', 'screen'],
    ['west--other', 'screen'],
    ['West', 'screen'],
    ['west', ''],
    ['west', '../screen'],
  ]) {
    assert.throws(() => componentId(owner, part))
  }
  assert.throws(() => update('west', { width: Infinity }))
  assert.throws(() => update('west', { width: -1 }))
  assert.throws(() => update('west', { pitch: 0 }))
  assert.throws(() => update('west', { privateValue: 'secret' }))
  assert.equal(query('west--screen').state.widthMm, 2400)
  const data = JSON.stringify(graph())
  for (const field of ['detail', 'privateValue', 'camera', 'raf', 'lod', 'secret']) {
    assert.ok(!data.includes('"' + field + '"'), field)
  }
})

test('S0 widget without a descriptor is an opaque addressable root', async () => {
  const raw = parseWorldIR(structuredClone(example))
  raw.objects.push({
    kind: 'widget',
    type: 'focus-dial',
    id: 'focus',
    title: 'Focus',
    config: { minutes: 25, position: [0, 0], remainingMs: 1500000, deadline: null },
  })
  const { spec } = await assembleAssets(parseWorldIR(raw), publicHub)
  const graph = componentSnapshot(spec)
  const root = queryWorld(graph, { id: 'focus' })
  assert.equal(root.length, 1)
  assert.deepEqual(root[0].state, {})
  assert.equal(root[0].instanceOf, 'asset://widget/focus-dial@1')
  assert.ok(root[0].capabilities.includes('cycle'))
  assert.ok(!graph.entities.some((item) => item.id.startsWith('focus--')))
  assert.ok(!JSON.stringify(root[0]).includes('1500000'))
})
