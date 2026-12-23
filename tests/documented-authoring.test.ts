import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { validateModelResult } from '../tools/model-planner.mjs'
import { authorProject, SpatialApplication } from '../src/composer/application'
import { laneAt } from '../src/composer/lanes'
import { isAlert } from '../src/composer/scene'
import requests from '../examples/studio-trial/cases-4.json'
import oracle from '../examples/studio-trial/oracle-4.json'

const task = (id: number, draft?: unknown) =>
  new SpatialApplication(authorProject(requests[id - 1].request, draft).project)
const update = (a: SpatialApplication, index: number, key: string, value: number) =>
  a.apply({ op: 'set', id: 'i' + index, fields: { [key]: value } })
test('fourth set: the prompts and independent outcomes were fixed before authoring', () => {
  for (const [file, digest] of [
    ['cases-4.json', '4b94591d68a00ed588f1b9d3344f35452b1e41d4dc8c93935a0ac65da63a582a'],
    ['oracle-4.json', '59242c72350feb345939fbbf836873d0899d391ea5e7883524b9460d5fecffaa'],
  ])
    assert.equal(
      createHash('sha256')
        .update(readFileSync(new URL('../examples/studio-trial/' + file, import.meta.url)))
        .digest('hex'),
      digest,
    )
})
test('v1-v3: new names, values, layout, unpriced picks and an advisory threshold', () => {
  const a = task(1),
    p = a.project
  if (p.kind !== 'scene') assert.fail()
  assert.equal(p.plan.style, 'grove')
  assert.equal(p.plan.layout, 'grid')
  assert.equal(p.plan.unit, oracle.v1.initial.unit)
  assert.equal(a.reading, oracle.v1.initial.total)
  assert.deepEqual(
    p.plan.items.filter((i) => isAlert(i.amount, p.plan.alert)).map((i) => i.name),
    oracle.v1.initial.alert.marked,
  )
  const revised = a.revise(oracle.v1.manipulation.action).app
  assert.equal(revised.reading, oracle.v1.manipulation.expected.total)
  assert.deepEqual(
    revised.state.layout.objects.map((o) => o.fields.amount),
    [26, 23, 31],
  )
  const b = task(2)
  assert.deepEqual(
    b.definition.catalogue.map((i) => i.name),
    oracle.v2.initial.items,
  )
  assert.equal(b.reading, 0)
  update(b, 1, 'chosen', 1)
  update(b, 3, 'chosen', 1)
  assert.equal(b.reading, 2)
  update(b, 1, 'chosen', 0)
  assert.equal(b.reading, 1)
  const c = task(3)
  if (c.project.kind !== 'scene') assert.fail()
  assert.equal(c.project.plan.summaryLimit, 40)
  update(c, 2, 'chosen', 1)
  update(c, 3, 'chosen', 1)
  assert.equal(c.reading, 43)
  update(c, 3, 'chosen', 0)
  assert.equal(c.reading, 19)
})
test('v4: start positions, a full lane, recovery and the next transfer', () => {
  const a = task(4),
    p = a.project
  if (p.kind !== 'lanes') assert.fail()
  const locations = () =>
    Object.fromEntries(
      a.state.layout.objects.map((o, i) => [
        p.plan.items[i].name,
        p.plan.lanes[laneAt(p.plan, o.pose.x)],
      ]),
    )
  assert.deepEqual(locations(), oracle.v4.initial.locations)
  const before = a.save()
  assert.throws(() => a.apply({ op: 'lane', id: 'i1', lane: 1 }))
  assert.deepEqual(a.save(), before)
  a.apply({ op: 'lane', id: 'i3', lane: 2 })
  a.apply({ op: 'lane', id: 'i1', lane: 1 })
  assert.deepEqual(locations(), oracle.v4.manipulation[1].expected.locations)
})
test('v5: accept quoted input names only after literal correspondence and unit verification', () => {
  const expected = oracle.v5.initial
  const scene = {
    title: '课程费用台',
    layout: 'row',
    style: 'exhibit',
    formula: expected.formula,
    metric: '人数',
    unit: '',
    readout: '总费用',
    items: Object.entries(expected.inputs).map(([name, v]) => ({ name, amount: v.value })),
  }
  const data = { available: true, usage: { input: 1, output: 1, cached: 0 }, scene }
  const input = { mode: 'scene' as const, prompt: requests[4].request }
  validateModelResult(data, input)
  for (const formula of ['场地费+每人材料费×人数+1', '场地费/未知人数', '<原话>']) {
    const wrong = { ...scene, formula }
    assert.throws(() => validateModelResult({ ...data, scene: wrong }, input))
    assert.throws(() => task(5, wrong))
  }
  const a = task(5, scene)
  assert.equal(a.reading, expected.total.value)
  assert.equal(
    a.revise(oracle.v5.manipulation.action).app.reading,
    oracle.v5.manipulation.expected.total.value,
  )
})
test('v6: integer grid with an explicit matching start and the correct minimum', () => {
  const a = task(6),
    e = oracle.v6.manipulation[1].expected
  assert.equal(a.assessment?.feasible, false)
  assert.equal(a.result?.tested, 81)
  assert.equal(a.result?.best?.score, e.cost)
  assert.deepEqual({ ...a.result?.best?.values }, { choice_0: e.纸袋, choice_1: e.布袋 })
  a.apply({ op: 'best' })
  assert.equal(a.reading, e.cost)
  assert.equal(a.assessment?.feasible, true)
  for (const replacement of ['初始各1个', '初始各0件', '初始各0个，初始各0个'])
    assert.throws(() => authorProject(requests[5].request.replace('初始各0个', replacement)))
})
test('v7-v8: price evidence cannot come from a serving count, and simulated rooms have no sensor or actuator authority', () => {
  const fake = {
    title: '水果',
    style: 'tower',
    layout: 'row',
    metric: '单价',
    unit: '元',
    readout: '合计',
    formula: 'a+b',
    items: [
      { name: '苹果', amount: 8 },
      { name: '梨', amount: 1 },
    ],
  }
  assert.throws(() => task(7, fake), /梨.*价格/)
  for (const s of [
    '价格尚未确定',
    '单价暂时不明',
    '价格待补',
    '售价不详',
    '报价没有给出',
    '价钱未知',
    '',
  ])
    assert.throws(
      () => authorProject('做个晚餐选购台，豆浆8元、花卷' + s + '，每样可选一份，显示选中总价。'),
      /花卷.*价格/,
    )
  assert.throws(() => task(8), /控制设备/)
})
test('catalogue evidence distinguishes zero initial selection from a zero unit price', () => {
  const offered = {
    title: '茶歇选购台',
    style: 'exhibit',
    layout: 'row',
    metric: '数量',
    unit: '',
    items: [
      { name: '茶包', amount: 0 },
      { name: '饼干', amount: 0 },
      { name: '干果', amount: 0 },
    ],
    readout: '总价与预算状态',
    formula: '((12*0)+(19*0)+(24*0))/3 + (2*0+0)',
  }
  const a = task(3, offered)
  assert.equal(a.reading, 0)
  update(a, 2, 'chosen', 1)
  update(a, 3, 'chosen', 1)
  assert.equal(a.reading, 43)
  assert.throws(() => authorProject('做个选购台。茶包12元。每样可选一份，显示选中总价。', offered))
})
