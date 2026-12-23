import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import cases from '../examples/studio-trial/cases-2.json'
import oracle from '../examples/studio-trial/oracle-2.json'
import { authorProject, SpatialApplication } from '../src/composer/application'
import { editScene } from '../src/composer/intent'
import { laneAt } from '../src/composer/lanes'
import { isAlert } from '../src/composer/scene'
import { meterStatus } from '../src/composer/instruments'
const build = (s: string) => new SpatialApplication(authorProject(s).project)
const task = (n: number) => build(cases[n - 1].request)
test('round two prompts, independent expectations and print brief have not moved', () => {
  for (const [file, expected] of Object.entries({
    'cases-2.json': 'b5beb587b204fe3fb33cbf2aef17a367933a94415abb870ad76592744315135e',
    'oracle-2.json': 'f444755b58196e338301eb9fba3a0ad6f7714d6f9ab1900adcf429b0ca3b1cc0',
    'print-task.txt': '7ebc965feebf9a9c50535cb8091a9864335b214f38382dd0a0fdaa7ed1e8856d',
    'print-oracle.json': 'eb2e72e5bc5709b3cee785c14985bbc8bb1099c4dfa4abc062746cd7b20f7923',
  }))
    assert.equal(
      createHash('sha256')
        .update(readFileSync(new URL('../examples/studio-trial/' + file, import.meta.url)))
        .digest('hex'),
      expected,
    )
})
test('t1-2: distinguish a single item threshold from the aggregate and keep numbers in names', () => {
  for (const [index, value, marked, unit] of [
    [1, oracle.t1.total, oracle.t1.below_10, oracle.t1.unit],
    [2, oracle.t2.average, oracle.t2.above_10, oracle.t2.unit],
  ] as const) {
    const app = task(index),
      p = app.project
    if (p.kind !== 'scene') assert.fail()
    assert.equal(app.reading, value)
    assert.equal(p.plan.unit, unit)
    assert.equal(isAlert(10, p.plan.alert), false)
    assert.deepEqual(
      p.plan.items.filter((it) => isAlert(it.amount, p.plan.alert)).map((it) => it.name),
      marked,
    )
    app.apply({ op: 'set', id: 'i1', fields: { amount: p.plan.items[0].amount + 3 } })
    assert.equal(app.reading, value + (index === 1 ? 3 : 1))
  }
})
test('t3: each unpriced physical selection contributes exactly one, including after reload', () => {
  const a = task(3)
  assert.equal(a.reading, oracle.t3.initial_selection_count)
  assert.deepEqual(
    a.definition.catalogue.map((i) => i.name),
    ['海螺', '扇贝', '蛤蜊'],
  )
  const choose = (i: number, chosen: number) => a.apply({ op: 'set', id: 'i' + i, fields: { chosen } })
  choose(2, 1)
  choose(1, 1)
  assert.equal(a.reading, 2)
  choose(2, 0)
  assert.equal(a.reading, 1)
  assert.throws(() => a.apply({ op: 'set', id: 'i1', fields: { amount: 5 } }))
  assert.equal(SpatialApplication.open(a.save()).reading, 1)
  assert.throws(() => build('做个收藏台，放木马、风车三个物件，点选后显示选中了几件。'))
  assert.throws(() => build('做个收藏台，放木马、风车两个物件，默认选中木马，点选后显示选中了几件。'))
})
test('t4: counted lists validate the declared length, and provide movable objects', () => {
  const a = task(4),
    p = a.project
  if (p.kind !== 'lanes') assert.fail()
  assert.deepEqual(p.plan.lanes, oracle.t4.zones)
  assert.deepEqual(
    p.plan.items.map((i) => i.name),
    oracle.t4.items,
  )
  for (const lane of [1, 2, 0]) {
    a.apply({ op: 'lane', id: 'i1', lane })
    assert.equal(laneAt(p.plan, a.state.layout.objects[0].pose.x), lane)
  }
  for (const phrase of ['两个区', '十个区'])
    assert.throws(() => build(cases[3].request.replace('三个区', phrase)))
  assert.throws(() => build(cases[3].request.replace('三袋', '一袋')))
  assert.throws(() => build(cases[3].request.replace('移动', '移动，且每天重置')))
})
test('t5: Chinese quantities, edits, and comparisons preserve classifiers and proper nouns', () => {
  const a = task(5)
  assert.equal(a.reading, oracle.t5.total)
  if (a.project.kind !== 'scene') assert.fail()
  assert.equal(a.project.plan.unit, oracle.t5.unit)
  assert.deepEqual(
    a.project.plan.items.map((i) => i.name),
    ['红徽章', '蓝徽章'],
  )
  assert.equal(editScene(a.project.plan, '红徽章改为十二枚').plan.items[0].amount, 12)
  const b = build('做个记账台：三角尺有十二把，直尺有二十七把，合计。少于二十把的高亮。')
  assert.equal(b.reading, 39)
  if (b.project.kind !== 'scene') assert.fail()
  assert.deepEqual(b.project.plan.alert, { op: '<', value: 20 })
  assert.equal(b.project.plan.items[0].name, '三角尺')
  assert.throws(() => build('记账：三角尺有一把，直尺有两支。显示合计。'))
})
test('t6: ask for both operands rather than making up a goal; a supplied goal is live', () => {
  assert.throws(() => task(6), /目标.*已读/)
  assert.throws(() => build('读书目标为30本。还差多少本？'), /已读/)
  const a = build('做个进度台。目标为30本，已读12本，离目标还差多少本？')
  assert.equal(a.reading, 18)
  a.apply({ op: 'set', id: 'i2', fields: { amount: 20 } })
  assert.equal(a.reading, 10)
  assert.throws(() => build('目标为30本，已读12页，离目标还差多少本？'))
})
test('a meter uses all and only its own checked conditions in either order', () => {
  const c = ['a+b <= limit', '0 < a + b', 'x >= y']
  assert.equal(meterStatus('a + b', c, [true, false, true]), false)
  assert.equal(meterStatus('x', c, [true, true, false]), false)
  assert.equal(meterStatus('y', c, [true, false, true]), true)
  assert.equal(meterStatus('a', c, [true, true, true]), undefined)
  assert.throws(() => meterStatus('x', c, [true]))
})
