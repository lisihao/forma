import test from 'node:test'
import assert from 'node:assert/strict'
import input from '../examples/board/cards.json'
import first from '../examples/board/first.json'
import moves from '../examples/board/moves.json'
import changed from '../examples/board/revise.json'
import { openScript } from '../src/spatial/script'
import { createSpace } from '../src/spatial/workspace'
import { operation } from '../src/spatial/space-contract'

const weights = (app: ReturnType<typeof openScript>) =>
  app.state.layout.objects.map((o) => o.fields.weight)
test('the original public declaration demonstrates a full restore, including the old field', () => {
  const app = openScript(first)
  for (const m of moves.slice(0, 3)) app.apply(operation.parse(m))
  assert.deepEqual(weights(app), [3, 4])
  app.apply({ op: 'restore', tool: 't4', at: 0 })
  assert.deepEqual(weights(app), [3, 5])
})
test('a placement-only board rescues geometry without rolling measurements back', () => {
  const app = openScript(input)
  assert.throws(() => app.preview({ op: 'restore', tool: 't4', at: 'different' }), /没有与当前/)
  const states = [
    [0, true, 1],
    [5, true, 2],
    [11, false, 2],
    [11, false, 2],
    [5, true, 2],
  ]
  for (const [i, [n, clear, limit]] of states.entries()) {
    if (i) app.apply(operation.parse(moves[i - 1]))
    assert.equal(app.project().clear, clear)
    assert.equal(app.state.tools[0].reading, n)
    const memory = app.state.tools[1].memory
    assert.equal(memory.length, limit)
    for (const m of memory)
      assert.deepEqual(
        m.objects.map((o) => o.fields),
        [{}, {}],
      )
    if (i >= 3) assert.deepEqual(weights(app), [3, 4])
  }
  const restored = createSpace(app.definition, app.save())
  for (const m of changed) restored.apply(operation.parse(m))
  assert.equal(restored.state.tools.find((t) => t.def.action === 'show')?.reading, 6)
  assert.deepEqual(restored.state.layout, app.state.layout)
  assert.deepEqual(restored.state.tools[0].memory, app.state.tools[1].memory)
  for (const a of [app, restored]) a.apply({ op: 'move', id: 'i1', pose: { x: 0.03, z: 0.08, yaw: 0 } })
  assert.equal(app.project().clear, true)
  assert.equal(app.state.tools[0].reading, 15)
  assert.equal(restored.state.tools[1].reading, 16)
  assert.ok(restored.undo())
  assert.equal(restored.state.tools[1].reading, 6)
})
test('integer fields, boundary contact and invalid placement remain distinguishable', () => {
  const app = openScript(input)
  assert.throws(() => app.apply({ op: 'set', id: 'i2', fields: { weight: 1.75 } }), /声明范围/)
  assert.equal(app.state.layout.objects[1].fields.weight, 5)
  app.apply({ op: 'move', id: 'i1', pose: { x: 0.009, z: 0.02, yaw: 0 } })
  assert.equal(app.project().clear, false)
  assert.equal(app.state.layout.objects[0].pose.x, 0.009)
  app.apply({ op: 'move', id: 'i1', pose: { x: 0.01, z: 0.02, yaw: 0 } })
  assert.equal(app.project().clear, true)
  app.apply({ op: 'restore', tool: 't4', at: 'different' })
  assert.equal(app.state.layout.objects[0].pose.x, 0.02)
  const corrupt = app.save()
  corrupt.world.tools[1].memory[0].objects[0].fields.weight = 3
  assert.throws(() => createSpace(app.definition, corrupt), /不能携带/)
})
test('a geometry-only restore does not revive removed instances or transfer their fields', () => {
  const app = openScript(input)
  app.apply({ op: 'forget', tool: 't3' })
  app.apply({ op: 'remove', id: 'i2' })
  app.apply({ op: 'add', key: 'B', pose: { x: 0.09, z: 0.04, yaw: 0 } })
  const before = app.save()
  assert.throws(() => app.apply({ op: 'restore', tool: 't4', at: 2 }), /完全相同的实例/)
  assert.deepEqual(app.save(), before)
})
