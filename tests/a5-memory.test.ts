import test from 'node:test'
import assert from 'node:assert/strict'
import script from '../examples/route/first.json'
import moves from '../examples/route/moves.json'
import { openScript } from '../src/spatial/script'
import { operation } from '../src/spatial/space-contract'
import { createSpace } from '../src/spatial/workspace'
import { compileTool } from '../src/spatial/program'

test('position-triggered snapshots attach an independently reproducible measurement', () => {
  const app = openScript(script)
  const expected = [16, 18, 20, 16],
    retained = [16, 18, 18, 16]
  for (let i = 0; i <= moves.length; i++) {
    if (i) app.apply(operation.parse(moves[i - 1]))
    const [score, book] = app.state.tools
    assert.equal(score.reading, expected[i])
    assert.equal(score.previous, expected[i - 1])
    assert.equal(book.memory.length, 1)
    assert.equal(book.memory[0].metric, retained[i])
    assert.equal(book.memory[0].objects[1].fields.difficulty, i === 3 ? 4 : 2)
  }
  const persisted = JSON.parse(JSON.stringify(app.save()))
  const reopened = createSpace(app.definition, persisted)
  const before = structuredClone(reopened.state.tools[1])
  reopened.apply({ op: 'set', id: 'i2', fields: { difficulty: 3 } })
  assert.equal(reopened.state.tools[0].reading, 15)
  assert.deepEqual(reopened.state.tools[1], before)
  reopened.apply({ op: 'move', id: 'i2', pose: { x: 10, z: 10, yaw: 0 } })
  assert.ok(reopened.state.tools[0].reading! > 18)
  assert.deepEqual(reopened.state.tools[1], before)
  reopened.apply({ op: 'restore', tool: before.id, at: 0 })
  assert.equal(reopened.state.tools[0].reading, 16)
  assert.equal(reopened.state.layout.objects[1].fields.difficulty, 4)
  persisted.world.tools[1].memory[0].metric += 1
  assert.throws(() => createSpace(app.definition, persisted), /读数/)
})
test('even on a change event, position identity ignores field-only changes to an eligible snapshot', () => {
  const changed = structuredClone(script)
  Object.assign(changed.changes.at(-1)!.tool!, { event: 'change', distinctBy: 'positions' })
  const app = openScript(changed)
  app.apply({ op: 'set', id: 'i2', fields: { difficulty: 1 } })
  assert.equal(app.state.tools[0].reading, 15)
  assert.equal(app.state.tools[1].memory[0].metric, 16)
  const price = { ...changed.changes.at(-1)!.tool!, value: 'total', unit: '元', when: '1' }
  assert.throws(() => compileTool(price), /购物篮/)
})
test('conditional snapshots reject a label with no numeric or measurable basis', () => {
  const t = { ...script.changes.at(-1)!.tool!, when: '1', unit: '', value: '19' }
  assert.throws(() => compileTool(t), /value/)
})
test('a named reference cannot smuggle mutable aisle clearance into a saved measurement', () => {
  const def = structuredClone(script)
  def.definition.room = { ...def.definition.room, clearance: 0.8 }
  Object.assign(def.definition.room, {
    route: [
      { x: 0, z: 8 },
      { x: 12, z: 8 },
    ],
  })
  Object.assign(def.definition.references, { distanceToPath: { key: 'A', field: 'margin' } })
  Object.assign(def.changes.at(-1)!.tool!, { when: '1', value: 'distanceToPath', unit: 'cm' })
  assert.throws(() => openScript(def), /通道/)
})
