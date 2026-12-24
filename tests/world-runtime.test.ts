import test from 'node:test'
import assert from 'node:assert/strict'
import { Workspace } from '../src/spatial/workspace'
import { solids, type Definition } from '../src/spatial/space-contract'
import type { Tool } from '../src/spatial/program'

const pose = (x: number) => ({ x, z: 1, yaw: 0 })
const model = solids([{ role: 'seat', x: 0, y: 0.2, z: 0, w: 0.5, h: 0.4, d: 0.5, color: 0xaaaaaa }])
function fixture(): Definition {
  return {
    space: 'runtime',
    room: { w: 8, d: 6, route: [], obstacles: [], clearance: 0 },
    budgetFen: 10000,
    uncertainty: 0,
    catalogue: [
      { key: 'seat', name: 'seat', model, priceFen: 100, fields: { n: 0 } },
      { key: 'other', name: 'other', model, fields: { n: 0 } },
    ],
    measurements: { n: { unit: 'scalar', min: 0, max: 1000 } },
    states: { a: { value: 0, min: 0, max: 1000 }, b: { value: 0, min: 0, max: 1000 } },
    characters: [
      { id: 'c', name: 'C', pose: pose(1), greeting: 'hi', lines: [], canWalk: true, canSit: true },
    ],
    actions: [
      {
        name: 'bad',
        label: 'bad',
        steps: [
          { op: 'setState', name: 'a', value: 3 },
          { op: 'move', id: 'i1', pose: pose(3) },
        ],
      },
      {
        name: 'good',
        label: 'good',
        steps: [
          { op: 'setState', name: 'a', value: 3 },
          { op: 'move', id: 'i1', pose: pose(1.5) },
        ],
      },
    ],
  }
}
const tool = (extra: Partial<Tool>): Tool => ({
  title: 'tool',
  event: 'tick',
  action: 'state',
  targetState: 'a',
  when: '1',
  value: 'a+1',
  unit: '',
  limit: 1,
  anchor: 'object',
  ...extra,
})
function start(def = fixture()) {
  const w = new Workspace(def)
  w.apply({ op: 'add', key: 'seat', pose: pose(1) })
  return w
}

test('action applies each guard and event, atomically with undo', () => {
  const w = start()
  w.apply({
    op: 'install',
    tool: tool({
      title: 'deny',
      event: 'move',
      action: 'deny',
      targetState: undefined,
      when: 'x > 200',
      value: '0',
      reason: 'blocked',
    }),
  })
  w.apply({
    op: 'install',
    tool: tool({
      title: 'show',
      event: 'move',
      action: 'show',
      targetState: undefined,
      when: '1',
      value: 'x',
      unit: 'cm',
    }),
  })
  const before = w.save()
  assert.throws(() => w.apply({ op: 'action', name: 'bad' }), /blocked/)
  assert.deepEqual(w.save(), before)
  const review = w.preview({ op: 'action', name: 'good' })
  assert.deepEqual(w.save(), before)
  w.adopt(review)
  assert.equal(w.state.states?.a, 3)
  assert.equal(w.state.tools.find((t) => t.def.title === 'show')?.reading, 150)
  assert.ok(w.undo())
  assert.deepEqual(w.state, before.world)
  assert.ok(w.redo())
  assert.equal(w.state.states?.a, 3)
})

test('timer chronological stable order and split decimal advances agree; overflow rejects unchanged', () => {
  const make = () => {
    const w = start()
    w.apply({ op: 'install', tool: tool({ title: 'inc', intervalSec: 0.2 }) })
    w.apply({
      op: 'install',
      tool: tool({ title: 'copy', targetState: 'b', value: 'b+a', intervalSec: 0.3 }),
    })
    return w
  }
  const a = make(),
    b = make()
  a.apply({ op: 'tick', elapsedSec: 0.6 })
  for (let i = 0; i < 6; i++) b.apply({ op: 'tick', elapsedSec: 0.1 })
  assert.deepEqual(a.state.states, b.state.states)
  assert.equal(a.state.states?.a, 3)
  assert.equal(a.state.states?.b, 4)
  assert.equal(a.state.clockSec, b.state.clockSec)
  const before = a.save()
  assert.throws(() => a.apply({ op: 'tick', elapsedSec: 100 }), /定时|上限/)
  assert.deepEqual(a.save(), before)
})

test('timer scope does not write to an unrelated focused object', () => {
  const w = start()
  w.apply({ op: 'add', key: 'other', pose: pose(3) })
  w.apply({
    op: 'install',
    tool: tool({
      action: 'set',
      targetState: undefined,
      targetField: 'n',
      scope: { key: 'seat' },
      value: 'n+1',
    }),
  })
  w.apply({ op: 'tick', elapsedSec: 1 })
  assert.equal(w.state.layout.objects[1].fields.n, 0)
  w.apply({ op: 'focus', id: 'i1' })
  w.apply({ op: 'tick', elapsedSec: 1 })
  assert.equal(w.state.layout.objects[0].fields.n, 1)
})

test('character capabilities and host changes invalidate sitting; saved state round trips', () => {
  const def = fixture()
  def.characters![0].canWalk = false
  def.characters![0].canSit = false
  const w = start(def),
    before = w.save()
  assert.throws(() => w.apply({ op: 'moveCharacter', characterId: 'c', pose: pose(2) }), /行走|移动/)
  assert.throws(
    () => w.apply({ op: 'moveCharacter', characterId: 'c', pose: pose(1), sittingOn: 'i1' }),
    /落座/,
  )
  assert.deepEqual(w.save(), before)
  const live = start()
  live.apply({ op: 'moveCharacter', characterId: 'c', pose: pose(1), sittingOn: 'i1' })
  const seated = live.save()
  assert.equal(new Workspace(fixture(), seated).state.characters?.[0].sittingOn, 'i1')
  live.apply({ op: 'move', id: 'i1', pose: pose(2) })
  assert.equal(live.state.characters?.[0].sittingOn ?? null, null)
  assert.ok(live.undo())
  assert.equal(live.state.characters?.[0].sittingOn, 'i1')
})

test('historical remembered metrics survive changing named state and reopen', () => {
  const w = start()
  w.apply({
    op: 'install',
    tool: tool({
      title: 'memory',
      action: 'remember',
      targetState: undefined,
      event: 'move',
      value: 'a',
      limit: 3,
      includeInitial: true,
    }),
  })
  w.apply({ op: 'setState', name: 'a', value: 2 })
  const saved = w.save()
  assert.deepEqual(new Workspace(fixture(), saved).state, saved.world)
})

test('undeclared prototype-named states reject without mutation', () => {
  const w = start(),
    before = w.save()
  assert.throws(() => w.apply({ op: 'setState', name: 'constructor', value: 3 }), /状态/)
  assert.deepEqual(w.save(), before)
})

test('a timer does not fire before its boundary', () => {
  const w = start()
  w.apply({ op: 'install', tool: tool({ intervalSec: 0.2 }) })
  w.apply({ op: 'tick', elapsedSec: 0.199999999 })
  assert.equal(w.state.states?.a, 0)
  w.apply({ op: 'tick', elapsedSec: 0.000000001 })
  assert.equal(w.state.states?.a, 1)
})

test('an action may move a seat and explicitly reseat, preserving step semantics', () => {
  const def = fixture()
  def.actions!.push({
    name: 'reseat',
    label: 'reseat',
    steps: [
      { op: 'move', id: 'i1', pose: pose(2) },
      { op: 'moveCharacter', characterId: 'c', pose: pose(1), sittingOn: 'i1' },
    ],
  })
  const w = start(def)
  w.apply({ op: 'moveCharacter', characterId: 'c', pose: pose(1), sittingOn: 'i1' })
  w.apply({ op: 'action', name: 'reseat' })
  assert.equal(w.state.characters?.[0].sittingOn, 'i1')
  assert.ok(w.undo())
  assert.equal(w.state.layout.objects[0].pose.x, 1)
  assert.equal(w.state.characters?.[0].sittingOn, 'i1')
})
