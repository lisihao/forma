import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readHabitat } from '../src/composer/habitat'
import {
  changeTask,
  editHabitat,
  FutureBranchController,
  includeEntry,
  openHabitat,
} from '../src/composer/habitat-session'
import { inferTable } from '../src/composer/table-inference'
import { shapeTable } from '../src/composer/shape-table'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../examples/habitat/${name}.json`, import.meta.url), 'utf8'))
const view = (s: ReturnType<typeof openHabitat>['session']) => readHabitat(s.current)

for (const name of ['personal-study', 'sprint-board', 'cafe-day', 'csv']) {
  test(`${name}: transfer makes a mixed future and adoption preserves undo history`, () => {
    let spec = fixture(name === 'csv' ? 'personal-study' : name)
    if (name === 'csv') {
      const table = inferTable(
        '舱号,品类,净重(kg),状态,优先级\n北一,煤,3.01,open,P0\n北二,铁,5.99,done,P1\n北三,煤,7.01,blocked,P1',
        { threshold: 10 },
      )
      spec = shapeTable(spec, table)
    }
    const s = openHabitat(spec).session
    const task = view(s).tasks[0]
    changeTask(s, task.id, !task.done)
    const before = s.save()
    const priorDone = view(s).tasks[0].done
    const fork = new FutureBranchController(s)
    const a = fork.branches[0].session,
      b = fork.branches[1].session
    const entry = view(a).ledger[0]
    includeEntry(a, entry.id, !view(b).ledger.find((x) => x.id === entry.id)!.included)
    editHabitat(b, (d) => {
      d.meta.budget += 1
    })
    const aBefore = a.save(),
      bBefore = b.save()
    assert.equal(fork.transfer(0, 'entry/' + entry.id), true)
    assert.deepEqual(a.save(), aBefore)
    assert.deepEqual(s.save(), before)
    assert.equal(
      view(b).ledger.find((x) => x.id === entry.id)!.included,
      view(a).ledger.find((x) => x.id === entry.id)!.included,
    )
    assert.equal(view(b).facts.budget, view(s).facts.budget + 1)
    const mixed = b.save(),
      rev = b.revision
    assert.equal(fork.transfer(0, 'entry/' + entry.id), false)
    assert.equal(b.revision, rev)
    assert.deepEqual(b.save(), mixed)
    assert.equal(b.undo(), true)
    assert.deepEqual(b.save(), bBefore)
    assert.equal(b.redo(), true)
    fork.commit(1)
    assert.deepEqual(s.save(), mixed)
    assert.equal(s.undo(), true)
    assert.deepEqual(s.save(), before)
    assert.equal(view(s).tasks[0].done, priorDone)
    assert.equal(s.undo(), true)
    assert.equal(view(s).tasks[0].done, task.done)
  })
}

test('task transfer uses exact live pose and done, preserving destination edits', () => {
  const s = openHabitat(fixture('personal-study')).session
  const fork = new FutureBranchController(s)
  const a = fork.branches[0].session,
    b = fork.branches[1].session
  const task = view(a).tasks[0]
  changeTask(a, task.id, !task.done)
  changeTask(a, task.id, [0.1234567, -0.2345678])
  editHabitat(b, (d) => {
    d.meta.budget += 10
  })
  const source = a.save(),
    before = s.save()
  assert.equal(fork.transfer(0, 'task/' + task.id), true)
  const pose = (session: typeof a) =>
    session.current.state.layout.objects.find((o) => o.key === 'task/' + task.id)!.pose
  assert.deepEqual(pose(b), pose(a))
  assert.equal(view(b).tasks[0].done, !task.done)
  assert.equal(view(b).facts.budget, view(s).facts.budget + 10)
  assert.deepEqual(a.save(), source)
  assert.deepEqual(s.save(), before)
  fork.commit(1)
  assert.deepEqual(pose(s), pose(a))
  assert.equal(s.undo(), true)
  assert.deepEqual(s.save(), before)
})

test('tasks-only worlds have two usable futures', () => {
  const spec = fixture('personal-study')
  spec.ledger = []
  spec.portals = []
  const s = openHabitat(spec).session
  const fork = new FutureBranchController(s)
  assert.equal(fork.branches.length, 2)
  const task = view(s).tasks[0]
  assert.equal(view(fork.branches[0].session).tasks[0].done, false)
  assert.equal(view(fork.branches[1].session).tasks[0].done, true)
  assert.equal(fork.transfer(1, 'task/' + task.id), true)
  fork.commit(0)
  assert.equal(view(s).tasks[0].done, !task.done)
})

test('invalid, missing, busy, stale and closed transfers never write', () => {
  const s = openHabitat(fixture('personal-study')).session
  const fork = new FutureBranchController(s)
  const [a, b] = fork.branches.map((x) => x.session)
  const snapshots = () => [s.save(), a.save(), b.save(), s.revision, a.revision, b.revision]
  const before = snapshots()
  for (const [from, key] of [
    [-1, 'task/a'],
    [2, 'task/a'],
    [0, 'task/__proto__'],
    [0, 'entry/a/extra'],
    [0, 'task/missing'],
    [0, null],
    ['0', 'task/a'],
  ] as const) {
    assert.throws(() => fork.transfer(from as number, key as string))
    assert.deepEqual(snapshots(), before)
  }
  const turn = a.begin()
  assert.throws(() => fork.transfer(1, 'task/' + view(b).tasks[0].id))
  assert.equal(a.awaiting(turn), true)
  assert.deepEqual(snapshots(), before)
  a.cancel(turn)
  changeTask(s, view(s).tasks[0].id, true)
  const stale = snapshots()
  assert.throws(() => fork.transfer(0, 'task/' + view(a).tasks[0].id))
  assert.deepEqual(snapshots(), stale)
  fork.close()
  assert.throws(() => fork.transfer(0, 'task/' + view(a).tasks[0].id))
  assert.deepEqual(snapshots(), stale)
})

test('a denied transfer and a missing destination item leave both futures unchanged', () => {
  const spec = fixture('personal-study')
  spec.ledger.find((r: { id: string }) => r.id === 'camera').included = false
  spec.portals = [
    { title: '保留', ledgerId: 'rent', included: true },
    { title: '移出', ledgerId: 'rent', included: false },
  ]
  spec.meta.hardLimit = 9000
  const s = openHabitat(spec).session
  const fork = new FutureBranchController(s)
  const a = fork.branches[1].session,
    b = fork.branches[0].session
  includeEntry(a, 'camera', true)
  const before = [s.save(), a.save(), b.save(), b.revision]
  assert.throws(() => fork.transfer(1, 'entry/camera'))
  assert.deepEqual([s.save(), a.save(), b.save(), b.revision], before)
  editHabitat(b, (d) => {
    d.ledger = d.ledger.filter((r) => r.id !== 'camera')
  })
  const missing = [s.save(), a.save(), b.save(), b.revision]
  assert.throws(() => fork.transfer(1, 'entry/camera'), /缺少/)
  assert.deepEqual([s.save(), a.save(), b.save(), b.revision], missing)
})

test('adoption requires the same revision even if an intervening undo restored equal data', () => {
  const s = openHabitat(fixture('personal-study')).session
  const before = s.save()
  const fork = new FutureBranchController(s)
  assert.throws(() => fork.commit('0' as unknown as number), /分叉/)
  includeEntry(s, 'camera', false)
  assert.equal(s.undo(), true)
  assert.deepEqual(s.save(), before)
  const revision = s.revision
  assert.throws(() => fork.commit(1), /分叉/)
  assert.throws(() => fork.transfer(1, 'entry/camera'), /分叉/)
  assert.equal(s.revision, revision)
  assert.equal(s.canRedo, true)
  const current = new FutureBranchController(s)
  current.commit(1)
  const adopted = s.save()
  assert.throws(() => current.commit(0), /关闭/)
  assert.throws(() => current.transfer(0, 'entry/camera'), /关闭/)
  assert.deepEqual(s.save(), adopted)
  assert.ok(s.undo())
  assert.deepEqual(s.save(), before)
})
