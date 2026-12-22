import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRuntime, Session, type Kit } from '../src/engine/runtime.ts'

type Domain = { multiplier: number }
const kit: Kit<Domain> = {
  dials: { price: { title: '单价', min: 0, max: 10, step: 1, initial: 2, unit: '元' } },
  create: () => ({ multiplier: 3 }),
  extend: (domain, op) => {
    if (op[0] !== 'multiplier' || op.length !== 2 || typeof op[1] !== 'number' || op[1] < 1)
      throw new Error('无效扩展')
    domain.multiplier = op[1]
  },
  derive: (domain, values) => ({ revenue: domain.multiplier * values.price }),
}

test('custom dials, readings, extensions, hiding and clearing', () => {
  const runtime = makeRuntime(kit)
  const original = runtime.create()
  const doc = runtime.apply(original, [
    ['dial', 'price'],
    ['dial', 'quantity', '数量', 0, 10, 1, 4, '件'],
    ['set', 'price', 5],
    ['multiplier', 4],
    ['meter', '销售额', 'revenue * quantity', '元'],
    ['rule', '达标', 'revenue >= 20'],
    ['button', '加一', 'quantity', 'quantity + 1'],
  ])
  assert.deepEqual(
    runtime.read(doc).map((r) => r.value),
    [5, 4, 80, 1, 5],
  )
  assert.deepEqual(original, runtime.create())
  const hidden = runtime.apply(doc, [['hide', '销售额']])
  assert.equal(hidden.widgets.length, 4)
  const cleared = runtime.apply(hidden, [['clear']])
  assert.deepEqual(cleared.widgets, [])
  assert.deepEqual(cleared.values, { price: 5 })
  assert.deepEqual(Object.keys(cleared.dials), ['price'])
  assert.equal(cleared.domain.multiplier, 4)
})

test('invalid and oversized batches reject atomically, including extension mutations', () => {
  const runtime = makeRuntime(kit)
  const base = runtime.apply(runtime.create(), [['dial', 'price']])
  const snapshot = structuredClone(base)
  const invalid: unknown[] = [
    [
      ['set', 'price', 3],
      ['unknown', 1],
    ],
    [
      ['multiplier', 7],
      ['set', 'price', 11],
    ],
    [['set', 'price', 2.5]],
    [['dial', 'price', '重定义', 0, 10, 1, 1, '']],
    [['meter', '坏公式', 'price / 0', '']],
    [['button', '坏按钮', 'missing', '1']],
    [['hide', '不存在']],
    [['set', 'price', Infinity]],
    Array.from({ length: 33 }, () => ['set', 'price', 1]),
    Array.from({ length: 17 }, (_, i) => ['meter', `表${i}`, 'price', '']),
    [['meter', '过长', '1'.repeat(257), '']],
  ]
  for (const patch of invalid) {
    assert.throws(() => runtime.apply(base, patch), Error, JSON.stringify(patch))
    assert.deepEqual(base, snapshot)
  }
})

test('reports count UTF-8 bytes; grouped edits undo and redo as one step', () => {
  const session = new Session(kit, [['dial', 'price']])
  const initial = structuredClone(session.doc)
  const patch = [['set', 'price', 4]]
  assert.equal(session.commit(patch, '操作', '拖动', { group: 'drag' }), true)
  assert.equal(session.commit([['set', 'price', 5]], '操作', '拖动', { group: 'drag' }), true)
  session.endGroup()
  assert.equal(session.report.deltaBytes, Buffer.byteLength(JSON.stringify([['set', 'price', 5]])))
  assert.equal(session.report.fullBytes, Buffer.byteLength(JSON.stringify(session.doc)))
  assert.equal(session.doc.values.price, 5)
  assert.equal(session.move('undo'), true)
  assert.deepEqual(session.doc, initial)
  assert.equal(session.canUndo, false)
  assert.equal(session.move('redo'), true)
  assert.equal(session.doc.values.price, 5)
  assert.equal(session.canRedo, false)
  session.commit([['meter', '金额', 'price', '元']], '编辑器', '中文')
  assert.equal(session.report.deltaBytes, Buffer.byteLength(JSON.stringify(session.report.patch)))
  assert.equal(session.report.fullBytes, Buffer.byteLength(JSON.stringify(session.doc)))
})

test('newer plans win, duplicate completions and plans superseded by manual edits are ignored', () => {
  const session = new Session(kit, [['dial', 'price']])
  const first = session.start()
  const second = session.start()
  assert.equal(first.signal.aborted, true)
  assert.equal(session.commit([['set', 'price', 4]], '模型', '新计划', { ticket: second }), true)
  assert.equal(session.commit([['set', 'price', 3]], '模型', '旧计划', { ticket: first }), false)
  assert.equal(session.commit([['set', 'price', 6]], '模型', '重复完成', { ticket: second }), false)
  assert.equal(session.doc.values.price, 4)
  const pending = session.start()
  assert.equal(session.commit([['set', 'price', 7]], '操作', '手动调整'), true)
  assert.equal(pending.signal.aborted, true)
  assert.equal(session.commit([['set', 'price', 8]], '模型', '迟到计划', { ticket: pending }), false)
  assert.equal(session.doc.values.price, 7)
  assert.equal(session.pending, false)
})

test('failed commits preserve state and history navigation invalidates a pending plan', () => {
  const session = new Session(kit, [['dial', 'price']])
  session.commit([['set', 'price', 4]], '操作', '调整')
  const doc = structuredClone(session.doc)
  const report = structuredClone(session.report)
  const ticket = session.start()
  assert.throws(() =>
    session.commit(
      [
        ['set', 'price', 6],
        ['set', 'price', 12],
      ],
      '模型',
      '失败',
      { ticket },
    ),
  )
  assert.deepEqual(session.doc, doc)
  assert.deepEqual(session.report, report)
  assert.equal(session.active(ticket), true)
  assert.equal(session.move('undo'), true)
  assert.equal(ticket.signal.aborted, true)
  assert.equal(session.commit([['set', 'price', 8]], '模型', '迟到', { ticket }), false)
  assert.equal(session.doc.values.price, 2)
  assert.equal(session.move('redo'), true)
  assert.equal(session.doc.values.price, 4)
})
