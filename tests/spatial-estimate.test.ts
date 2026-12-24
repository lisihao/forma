import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileRoomKit,
  StudioSession,
  createModelEstimate,
  discoverModel,
  readModelFrame,
  SpatialApplication,
} from '../src/composer'
import { customUnits } from '../src/spatial/space-contract'
import kit from '../examples/spatial-trial/Z.json'

function create(input: unknown = kit) {
  const { project } = compileRoomKit(input)
  const s = new StudioSession(project)
  const proposal = discoverModel(project.model!, s.current)
  s.adopt(s.installModel(s.begin(), proposal.program))
  const model = s.current.project
  if (model.kind !== 'script' || !model.model) throw Error('缺少模型')
  return { s, m: model.model }
}
test('compound units and a measured product are derived without a supplied formula', () => {
  const { s, m } = create()
  assert.equal('program' in kit.model, false)
  assert.equal(m.program!.objective, 'a*b')
  const units = customUnits(s.current.definition)
  assert.deepEqual({ ...units.batches }, { batch: 1 })
  assert.deepEqual({ ...units.pieces }, { piece: 1, batch: -1 })
  assert.deepEqual({ ...units.cap }, { piece: 1, m: 1 })
  const initial = readModelFrame(m, s.current)
  assert.equal(initial.inputs.t.unit, 'piece*m')
  assert.equal(initial.current!.terms[0].left, 2)
  const changed = structuredClone(kit)
  changed.states.cap.unit = 'piece/m'
  assert.throws(() => compileRoomKit(changed), /单位/)
  for (const bad of ['piece**m', 'piece/m/', 'm^0', 'm^-100', 'm/constructor']) {
    const invalid = structuredClone(kit)
    invalid.states.cap.unit = bad
    assert.throws(() => compileRoomKit(invalid))
  }
})

test('small live predictions follow accepted geometry and targets without applying any values', () => {
  const { s, m } = create()
  const estimate = createModelEstimate()
  const before = s.save()
  const initial = estimate(m, s.current)
  assert.deepEqual(initial, { kind: 'estimate', score: 12, feasible: 31, tested: 100 })
  assert.ok(Object.isFrozen(initial))
  assert.equal(estimate(m, s.current), initial)
  assert.deepEqual(before, s.save())
  s.apply({ op: 'move', id: 'i2', pose: { x: 5, z: 3, yaw: 0 } })
  const moved = estimate(m, s.current)
  assert.ok(moved?.kind === 'estimate')
  assert.equal(moved.score, 8)
  assert.deepEqual(readModelFrame(m, s.current).values, { a: 1, b: 1 })
  s.apply({ op: 'setState', name: 'cap', value: 0 })
  const impossible = estimate(m, s.current)
  assert.ok(impossible?.kind === 'estimate')
  assert.equal(impossible.score, undefined)
  assert.equal(impossible.feasible, 0)
  assert.ok(s.undo())
  assert.deepEqual(estimate(m, s.current), moved)
  assert.ok(s.undo())
  assert.deepEqual(s.save().actions, [])
})

test('distance limits apply on drag, at the boundaries and to replayed archives', () => {
  const { s } = create()
  const place = (x: number) => ({ op: 'move' as const, id: 'i2', pose: { x, z: 3, yaw: 0 } })
  for (const x of [3, 12]) s.apply(place(x))
  const saved = s.save()
  for (const x of [2.99, 12.01]) {
    assert.throws(() => s.apply(place(x)), /允许范围/)
    assert.deepEqual(saved, s.save())
    assert.throws(
      () => SpatialApplication.open({ ...saved, actions: [...saved.actions, place(x)] }),
      /允许范围/,
    )
  }
})
test('an oversized automatic request stays manual and explicit solves still work', () => {
  const large = structuredClone(kit)
  large.measurements.pieces.max = 150
  const { s, m } = create(large)
  assert.deepEqual(createModelEstimate()(m, s.current), { kind: 'manual' })
  assert.equal(s.solveModel(s.begin()).report.result.tested, 1500)
  assert.equal(createModelEstimate()({ ...m, liveEstimate: false }, s.current), undefined)
})
