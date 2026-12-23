import test from 'node:test'
import assert from 'node:assert/strict'
import { Workspace } from '../src/spatial/workspace'
import { solids, type Definition } from '../src/spatial/space-contract'
import {
  defaultSearch,
  jointPlacement,
  JointPlacementError,
  searchPoses,
  verifyPlacement,
} from '../src/spatial/placement'

const model = solids([{ role: 'seat', x: 0, y: 0.2, z: 0, w: 1, h: 0.4, d: 1, color: 0xaaaaaa }])
const pose = { x: 0.5, z: 0.5, yaw: 0 }
const definition = (): Definition => ({
  space: 'checkout-regression',
  room: { w: 1, d: 1, clearance: 0, route: [], obstacles: [] },
  uncertainty: 0,
  budgetFen: 2000000,
  catalogue: [
    { key: 'under', name: 'Under', priceFen: 1999999, model },
    { key: 'equal', name: 'Equal', priceFen: 2000000, model },
    { key: 'over', name: 'Over', priceFen: 2000001, model },
    { key: 'over2', name: 'Over 2', priceFen: 2000002, model },
    { key: 'prior', name: 'Prior', priceFen: 123, model },
  ],
})
const add = (w: Workspace, key: string) => {
  w.apply({ op: 'add', key, pose })
  return w.state.layout.focus!
}
const priorLine = (w: Workspace) => {
  const id = add(w, 'prior')
  w.apply({ op: 'basket', id, include: true })
  w.apply({ op: 'remove', id })
  return { id, key: 'prior' }
}

test('one shared slot admits each candidate alone but rejects the group atomically in either order and after replay', () => {
  const d = definition(),
    w = new Workspace(d),
    prior = priorLine(w)
  const a = add(w, 'over'),
    b = add(w, 'over2')
  const before = w.save()
  const search = { ...defaultSearch, error: 0, radius: 1, quarterTurn: false }
  const shape = { w: 1, d: 1 }
  const candidates = [a, b].map((id) => ({ id, shape, prefer: pose }))
  for (const item of candidates) {
    assert.equal(verifyPlacement(d.room, item.shape, pose, search).ok, true)
    assert.deepEqual(searchPoses(d.room, item.shape, item.prefer, search).candidates[0].pose, pose)
  }
  const forward = jointPlacement(d.room, candidates, search)
  const reverse = jointPlacement(d.room, [...candidates].reverse(), search)
  assert.equal(forward.kind, 'unknown')
  assert.deepEqual(reverse, forward)
  assert.match(forward.reason, /did not find a complete placement/)
  assert.deepEqual(
    forward.evidence.map((entry) => entry.id),
    [a, b],
  )
  assert.ok(forward.evidence.every((entry) => entry.status === 'mutually-unconfirmed'))
  assert.ok(forward.evidence.every((entry) => entry.candidateCount > 0 && entry.firstPose))
  assert.ok(Object.isFrozen(forward.evidence))
  assert.ok(
    forward.evidence.every((entry) => Object.isFrozen(entry) && Object.isFrozen(entry.firstPose)),
  )
  let expectedEvidence: typeof forward.evidence | undefined
  for (const workspace of [w, new Workspace(d, before)]) {
    for (const ids of [
      [a, b],
      [b, a],
    ]) {
      const snapshot = workspace.save()
      assert.throws(
        () => workspace.apply({ op: 'place', ids, extra: 0 }),
        (error) => {
          assert.ok(error instanceof JointPlacementError)
          assert.match(error.message, /未找到整组摆法/)
          assert.deepEqual(
            error.evidence.map((entry) => entry.id),
            [a, b],
          )
          assert.ok(error.evidence.every((entry) => entry.status === 'mutually-unconfirmed'))
          if (expectedEvidence) assert.deepEqual(error.evidence, expectedEvidence)
          else expectedEvidence = error.evidence
          return true
        },
      )
      assert.deepEqual(workspace.save(), snapshot)
      assert.deepEqual(workspace.state.basket, [prior])
    }
  }
  assert.equal(w.undo(), true)
  assert.deepEqual(w.state.basket, [prior])
  assert.equal(w.redo(), true)
  assert.deepEqual(w.save(), before)
  assert.throws(() => w.apply({ op: 'place', ids: [b, a], extra: 0 }), /未找到整组摆法/)
  assert.deepEqual(w.save(), before)
})

test('no sampled candidate is reported without claiming impossibility, including truncated search', () => {
  const d = definition()
  d.room.obstacles = [{ x: 0.5, z: 0.5, w: 1, d: 1, yaw: 0 }]
  const w = new Workspace(d),
    prior = priorLine(w),
    a = add(w, 'over'),
    b = add(w, 'over2')
  const before = w.save()
  const search = { ...defaultSearch, radius: 3, step: 0.000001, limit: 1000, error: 0 }
  const items = [a, b].map((id) => ({ id, shape: { w: 1, d: 1 }, prefer: pose }))
  const result = jointPlacement(d.room, items, search)
  assert.equal(result.kind, 'unknown')
  assert.deepEqual(result, jointPlacement(d.room, [...items].reverse(), search))
  assert.deepEqual(
    result.evidence.map((entry) => entry.id),
    [a, b],
  )
  assert.ok(result.evidence.every((entry) => entry.status === 'no-sampled-candidate'))
  assert.ok(result.evidence.every((entry) => entry.candidateCount === 0 && entry.truncated))
  assert.ok(result.evidence.every((entry) => entry.firstPose === undefined))
  for (const ids of [
    [a, b],
    [b, a],
  ]) {
    assert.throws(
      () => w.apply({ op: 'place', ids, extra: 0 }),
      (error) => {
        assert.ok(error instanceof JointPlacementError)
        assert.match(error.message, /未采到单件候选/)
        assert.ok(error.evidence.every((entry) => entry.status === 'no-sampled-candidate'))
        return true
      },
    )
    assert.deepEqual(w.save(), before)
    assert.deepEqual(w.state.basket, [prior])
  }
})

test('trial is free, selected instances count in fen, and undo, redo and replay retain a prior line', () => {
  const d = definition(),
    w = new Workspace(d),
    prior = priorLine(w)
  const status = new Map(w.options().map((option) => [option.key, option.status]))
  assert.equal(status.get('under'), 'ready')
  assert.equal(status.get('equal'), 'ready')
  assert.equal(status.get('over'), 'aside')
  w.apply({ op: 'trial', key: 'under', pose })
  const first = w.state.layout.focus!
  assert.deepEqual(w.state.basket, [prior])
  assert.equal(w.project().totalFen, 123)
  w.apply({ op: 'basket', id: first, include: true })
  w.apply({ op: 'basket', id: first, include: true })
  assert.deepEqual(w.state.basket, [prior, { id: first, key: 'under' }])
  assert.equal(w.project().totalFen, 2000122)
  const second = add(w, 'under')
  assert.notEqual(first, second)
  w.apply({ op: 'basket', id: second, include: true })
  assert.deepEqual(w.state.basket, [prior, { id: first, key: 'under' }, { id: second, key: 'under' }])
  assert.equal(w.project().totalFen, 4000121)
  const completed = w.save()
  assert.equal(w.undo(), true)
  assert.deepEqual(w.state.basket, [prior, { id: first, key: 'under' }])
  assert.equal(w.project().totalFen, 2000122)
  assert.equal(w.redo(), true)
  assert.deepEqual(w.save(), completed)
  const replay = new Workspace(d, completed)
  assert.deepEqual(replay.state.basket, w.state.basket)
  assert.equal(replay.project().totalFen, 4000121)
})
