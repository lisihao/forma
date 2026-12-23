import test from 'node:test'
import assert from 'node:assert/strict'
import script from '../examples/pair/stations.json'
import first from '../examples/pair/first.json'
import moves from '../examples/pair/moves.json'
import { openScript } from '../src/spatial/script'
import { createSpace } from '../src/spatial/workspace'
import { operation } from '../src/spatial/space-contract'

test('first unconstrained dotted syntax is rejected, never treated as callable code', () => {
  assert.throws(() => openScript(first), /changes.2/)
})
test('two bound instruments, distinct memories and exact previous readings across reopen', () => {
  const w = openScript(script)
  const expected = [30, 57, 62, 30, 30]
  for (let n = 0; n <= moves.length; n++) {
    if (n) w.apply(operation.parse(moves[n - 1]))
    const [reading, a, b, book] = w.state.tools
    assert.equal(reading.reading, expected[n])
    assert.equal(reading.previous, expected[n - 1])
    assert.equal(book.memory.length, Math.min(n, 2))
    assert.equal(a.reading, 50)
    assert.ok(Math.abs(b.reading! - (n === 4 ? -10 : 70)) < 1e-9)
    assert.deepEqual(
      w.state.layout.objects.map((o) => [o.fields.reading, o.pose.yaw]),
      [
        [34, 0],
        [32, 0],
      ],
    )
    assert.equal(w.project().clear, n !== 4)
    const copy = createSpace(w.definition, JSON.parse(JSON.stringify(w.save())))
    assert.deepEqual(copy.state, w.state)
  }
  const book = w.state.tools[3]
  const before = JSON.stringify(book.memory)
  w.apply({ op: 'restore', tool: book.id, at: 1 })
  assert.deepEqual(
    w.state.layout.objects.map((o) => o.pose.x),
    [3, 6],
  )
  assert.equal(JSON.stringify(w.state.tools[3].memory), before, 'restore cannot write into memory')
  assert.equal(w.state.tools[0].reading, 57, 'a current readout cannot display the old pose')
  assert.equal(w.state.tools[0].previous, 30)
  assert.ok(w.undo())
  assert.equal(w.state.tools[0].reading, 30)
})
test('binding resolution rejects missing, ambiguous and rotated identities atomically', () => {
  const app = openScript(script)
  const before = app.save()
  assert.throws(() => app.apply({ op: 'remove', id: 'i2' }), /变量|字段|读数/)
  assert.throws(
    () => app.apply({ op: 'add', key: 'A', pose: { x: 7, z: 6, yaw: 0 } }),
    /变量|字段|读数/,
  )
  assert.throws(() => app.apply({ op: 'move', id: 'i1', pose: { x: 3, z: 4, yaw: 0.1 } }), /锁定/)
  assert.deepEqual(app.save(), before)
})
test('changing units or reusing a name with a different meaning cannot enter the workspace', () => {
  const bad = structuredClone(script)
  bad.definition.constants.sensitivity.unit = 'ppm'
  assert.throws(() => openScript(bad), /量纲/)
  assert.throws(
    () =>
      openScript({
        ...script,
        definition: { ...script.definition, constants: { x: { value: 2, unit: 'scalar' } } },
      }),
    /字段名/,
  )
})
test('references are independent of object order, and initial snapshot is explicit', () => {
  const rev = structuredClone(script)
  ;[rev.changes[0], rev.changes[1]] = [rev.changes[1], rev.changes[0]]
  rev.changes[1].pose!.x = 6
  const app = openScript(rev)
  assert.equal(app.state.tools[0].reading, 57)
  assert.equal(app.state.tools[3].memory.length, 1)
  const v = app.preview({ op: 'set', id: 'i1', fields: { reading: 29 } })
  assert.equal(v.after.tools[0].reading, 54)
  assert.equal(app.state.tools[0].reading, 57)
})
