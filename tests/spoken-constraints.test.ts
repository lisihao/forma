import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import cases from '../examples/studio-trial/cases-3.json'
import oracle from '../examples/studio-trial/oracle-3.json'
import { authorProject, SpatialApplication } from '../src/composer/application'
import { isAlert } from '../src/composer/scene'
import { laneAt } from '../src/composer/lanes'

const build = (s: string) => new SpatialApplication(authorProject(s).project)
const task = (i: number) => build(cases[i - 1].request)
const set = (a: SpatialApplication, i: number, n: number, field = 'amount') =>
  a.apply({ op: 'set', id: 'i' + i, fields: { [field]: n } })
test('third blind set and independent answer file remain intact after remediation', () => {
  for (const [file, expected] of [
    ['cases-3.json', '6ac5665085ead81067e0ee7018eb3414f1b47c7d531077730ac836865b8a6e44'],
    ['oracle-3.json', '55060dfe3225e91675dc01b6ed7fb7095e67f10be29be90007650dda6cd3d6a0'],
  ])
    assert.equal(
      createHash('sha256')
        .update(readFileSync(new URL('../examples/studio-trial/' + file, import.meta.url)))
        .digest('hex'),
      expected,
    )
})
test('u1 alternate wording binds threshold measurements to their objects, not to a new object', () => {
  const a = task(1)
  assert.equal(a.reading, oracle.u1.sum)
  if (a.project.kind !== 'scene') assert.fail()
  const p = a.project.plan
  assert.deepEqual(
    Object.fromEntries(p.items.map((i) => [i.name, i.amount])),
    oracle.u1.original_values,
  )
  assert.deepEqual(
    p.items.filter((i) => isAlert(i.amount, p.alert)).map((i) => i.name),
    oracle.u1.matching,
  )
  assert.equal(p.unit, oracle.u1.unit)
})
test('u2 a formula references measured rates with distinct dimensional units; edits are durable', () => {
  const a = task(2)
  if (a.project.kind !== 'scene') assert.fail()
  assert.deepEqual(
    a.project.plan.items.map((i) => i.unit),
    ['元', '元/人', '人'],
  )
  assert.equal(a.reading, oracle.u2.initial.总费用)
  for (const trial of oracle.u2.sample_manipulations) {
    set(a, 3, trial.人数)
    assert.equal(a.reading, trial.总费用)
  }
  set(a, 2, 36)
  assert.equal(a.reading, 468)
  const saved = a.save()
  for (const invalid of [-1, 1.5]) assert.throws(() => set(a, 3, invalid))
  assert.deepEqual(a.save(), saved)
  assert.equal(SpatialApplication.open(saved).reading, 468)
  const multi = '做一个成本台：电费80元，每件租费3元，件数9件。公式为电费+每件租费×件数。'
  assert.equal(build(multi).reading, 107)
  assert.throws(() => build(multi.replace('×', '+')), /量纲/)
  assert.throws(() => build(multi.replace('×件数', '×人数')), /变量/)
  assert.throws(
    () => build(multi.replace('电费80元', '电费3元').replace('电费+每件租费', '3+3')),
    /名称/,
  )
})
test('u3 choose and remove, u4 a soft budget remains observable and does not veto exploration', () => {
  const c = task(3)
  assert.equal(c.reading, 0)
  assert.deepEqual(
    c.definition.catalogue.map((i) => i.name),
    oracle.u3.items,
  )
  set(c, 1, 1, 'chosen')
  set(c, 4, 1, 'chosen')
  assert.equal(c.reading, 2)
  set(c, 1, 0, 'chosen')
  assert.equal(c.reading, 1)
  const a = task(4)
  if (a.project.kind !== 'scene') assert.fail()
  const plan = a.project.plan
  assert.equal(plan.summaryLimit, oracle.u4.budget)
  assert.equal(plan.guard, undefined)
  assert.equal(a.reading, oracle.u4.initial_total)
  assert.deepEqual(Object.fromEntries(plan.items.map((i) => [i.name, i.amount])), oracle.u4.prices)
  for (const ex of oracle.u4.sample_manipulations) {
    for (const [i, it] of plan.items.entries())
      set(a, i + 1, Number(ex.select.includes(it.name)), 'chosen')
    assert.equal(a.reading, ex.total)
    assert.equal(a.reading! > plan.summaryLimit!, ex.over_budget)
  }
  assert.throws(() => build(cases[3].request + '不得超预算。'))
})
test('u5 a common source and alternative destinations yield a movable board with a real hard cap', () => {
  const a = task(5)
  if (a.project.kind !== 'lanes') assert.fail()
  const plan = a.project.plan
  assert.deepEqual(plan.lanes, oracle.u5.zones)
  assert.deepEqual(
    plan.items.map((i) => i.name),
    oracle.u5.items,
  )
  assert.deepEqual(
    plan.items.map((i) => i.lane),
    [0, 0, 0],
  )
  const move = (id: string) => a.apply({ op: 'lane', id, lane: 1 })
  move('i1')
  move('i2')
  const s = a.save()
  assert.throws(() => move('i3'))
  assert.deepEqual(a.save(), s)
  assert.deepEqual(
    a.state.layout.objects.map((o) => laneAt(plan, o.pose.x)),
    [1, 1, 0],
  )
  assert.throws(() => build(cases[4].request.replace('初始都在东厅', '默认都在北厅')))
  assert.throws(() => build(cases[4].request + '每半小时随机交换。'))
})
test('u6 allocation includes both maximum count and budget; omitting a constraint fails', () => {
  const a = task(6)
  assert.equal(a.result?.best?.score, oracle.u6.optimal.flowers)
  assert.deepEqual(
    { ...a.result?.best?.values },
    { choice_0: oracle.u6.optimal.玫瑰, choice_1: oracle.u6.optimal.雏菊 },
  )
  assert.equal(a.result?.tested, 36)
  assert.throws(() => build(cases[5].request.replace('最多放5盆，', '')))
})
test('u7 incomplete division asks for a denominator and rejects stale splits, u8 absent real sensors stop before generation', () => {
  assert.throws(() => task(7), /人数/)
  const a = build(cases[6].request + '人数6人。')
  assert.equal(a.reading, 35)
  set(a, 3, 4)
  assert.equal(a.reading, 45)
  assert.throws(() => set(a, 3, 0))
  assert.equal(a.reading, 45)
  assert.throws(() => task(8), /无法直接闻到/)
})
test('replacing advisory and hard aggregate limits preserves existing picks or rejects the entire proposal', () => {
  const a = task(4)
  set(a, 1, 1, 'chosen')
  set(a, 3, 1, 'chosen')
  const original = a.save()
  assert.throws(() => a.revise('总价不能超过35元'), /不允许/)
  assert.deepEqual(a.save(), original)
  const hard = a.revise('总价不能超过40元').app
  assert.equal(hard.reading, 37)
  assert.throws(() => set(hard, 2, 1, 'chosen'))
  const soft = hard.revise('预算40元，显示是否超预算').app
  set(soft, 2, 1, 'chosen')
  assert.equal(soft.reading, 45)
  assert.equal(hard.reading, 37)
})
