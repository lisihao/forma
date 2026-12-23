import test from 'node:test'
import assert from 'node:assert/strict'
import { Workspace } from '../src/spatial/workspace'
import { solids, type Definition } from '../src/spatial/space-contract'
import type { Tool } from '../src/spatial/program'
import { batchArticleVersion, type BatchMacro } from '../src/spatial/batch'

const model = solids([
  { role: 'seat', x: 0, y: 0.2, z: 0, w: 0.8, h: 0.4, d: 0.8, color: 0xaaaaaa },
  { role: 'pillow', x: 0, y: 0.5, z: 0, w: 0.2, h: 0.2, d: 0.2, color: 0x555555 },
])
function fixture(domain: string): Definition {
  return {
    space: domain,
    room: { w: 8, d: 6, clearance: 0, route: [], obstacles: [] },
    budgetFen: 20000,
    uncertainty: 0,
    catalogue: [
      { key: domain, name: domain, model, priceFen: 1000, fields: { weight: 1 } },
      { key: 'other', name: 'other', model, priceFen: 2000 },
    ],
    measurements: { weight: { unit: 'kg', min: 0, max: 10 } },
  }
}
const pos = (x: number) => ({ x, z: 1, yaw: 0 })
function add(w: Workspace, key: string, x: number) {
  w.apply({ op: 'add', key, pose: pos(x) })
  return w.state.layout.focus!
}
function deny(extra: Partial<Tool> = {}): Tool {
  return {
    title: '边界',
    event: 'move',
    when: 'x > 200',
    action: 'deny',
    value: '0',
    unit: '',
    limit: 1,
    anchor: 'object',
    reason: '请移回两米以内',
    ...extra,
  }
}
function macro(key: string): BatchMacro {
  return {
    format: 'forma.batch/1',
    roles: {
      target: {
        key,
        articleVersion: batchArticleVersion(fixture(key).catalogue[0]),
        allow: ['move', 'set', 'basket', 'drop', 'return'],
        fields: { weight: 'kg' },
        parts: { cushion: { index: 1, role: 'pillow' } },
      },
    },
    commands: [
      { op: 'move', role: 'target', pose: pos(1.5) },
      { op: 'set', role: 'target', fields: { weight: 3 } },
      { op: 'basket', role: 'target', include: true },
    ],
  }
}

test('same typed macro works in two domains as one undoable, revision-bound transaction', () => {
  for (const domain of ['furniture', 'photo-layout']) {
    const w = new Workspace(fixture(domain)),
      id = add(w, domain, 1),
      before = w.save()
    const p = w.previewBatch(macro(domain), { target: id })
    assert.deepEqual(w.save(), before)
    w.adopt(p)
    assert.equal(w.state.layout.objects[0].pose.x, 1.5)
    assert.equal(w.state.layout.objects[0].fields.weight, 3)
    assert.equal(w.state.basket.length, 1)
    assert.throws(() => w.adopt(p), /失效/)
    const stale = w.previewBatch(macro(domain), { target: id })
    assert.equal(w.undo(), true)
    assert.deepEqual(w.save().world, before.world)
    assert.throws(() => w.adopt(stale), /失效/)
    assert.equal(w.redo(), true)
    assert.equal(w.state.basket.length, 1)
  }
})

test('deny checks final candidate, remains scoped and does not block undo or forget', () => {
  const w = new Workspace(fixture('chair')),
    id = add(w, 'chair', 1),
    other = add(w, 'other', 3)
  w.apply({ op: 'install', tool: deny({ scope: { key: 'chair' } }) })
  const tid = w.state.tools[0].id,
    before = w.save()
  assert.throws(() => w.apply({ op: 'move', id, pose: pos(3) }), /请移回两米以内/)
  assert.deepEqual(w.save(), before)
  w.apply({ op: 'move', id: other, pose: pos(4) })
  const blocked = macro('chair')
  blocked.commands[0] = { op: 'move', role: 'target', pose: pos(3) }
  const prior = w.save()
  assert.throws(() => w.previewBatch(blocked, { target: id }), /请移回两米以内/)
  assert.deepEqual(w.save(), prior)
  assert.equal(w.undo(), true)
  w.apply({ op: 'forget', tool: tid })
  w.apply({ op: 'move', id, pose: pos(3) })
  assert.equal(w.state.layout.objects.find((o) => o.id === id)!.pose.x, 3)
})

test('untrusted or stale declarations and partial failures leave the world untouched', () => {
  const w = new Workspace(fixture('chair')),
    id = add(w, 'chair', 1),
    before = w.save()
  const bads: Array<[any, any]> = []
  const wrongVersion: any = macro('chair')
  wrongVersion.format = 'forma.batch/2'
  bads.push([wrongVersion, { target: id }])
  const wrongUnit = macro('chair')
  wrongUnit.roles.target.fields!.weight = 'lb'
  bads.push([wrongUnit, { target: id }])
  const wrongPart = macro('chair')
  wrongPart.roles.target.parts!.cushion.role = 'seat'
  bads.push([wrongPart, { target: id }])
  const wrongVersionLock = macro('chair')
  wrongVersionLock.roles.target.articleVersion += ' '
  bads.push([wrongVersionLock, { target: id }])
  const unauthorized = macro('chair')
  unauthorized.roles.target.allow = ['move']
  bads.push([unauthorized, { target: id }])
  const duplicate = macro('chair')
  duplicate.commands.push(duplicate.commands[0])
  bads.push([duplicate, { target: id }])
  const badValue = macro('chair')
  badValue.commands[1] = { op: 'set', role: 'target', fields: { weight: 99 } }
  bads.push([badValue, { target: id }])
  const wrongArticle = macro('other')
  bads.push([wrongArticle, { target: id }])
  const duplicateBinding = macro('chair')
  duplicateBinding.roles.second = structuredClone(duplicateBinding.roles.target)
  bads.push([duplicateBinding, { target: id, second: id }])
  bads.push([macro('chair'), { target: 'i999' }])
  for (const [m, b] of bads) {
    assert.throws(() => w.previewBatch(m, b))
    assert.deepEqual(w.save(), before)
  }
})

test('deny handles set, basket, drop and reports missing facts without applying effects', () => {
  for (const [event, when, action] of [
    ['change', 'weight > 2', (id: string) => ({ op: 'set', id, fields: { weight: 3 } })],
    ['basket', 'count > 0', (id: string) => ({ op: 'basket', id, include: true })],
    [
      'drop',
      'items > 0',
      (id: string) => ({ op: 'drop', id, index: 1, x: 1, z: 1, yaw: 0, flat: false }),
    ],
  ] as const) {
    const w = new Workspace(fixture('chair')),
      id = add(w, 'chair', 1)
    w.apply({ op: 'install', tool: deny({ event, when }) })
    const before = w.save()
    assert.throws(() => w.apply(action(id) as any), /请移回两米以内/)
    assert.deepEqual(w.save(), before)
  }
  const w = new Workspace(fixture('chair')),
    id = add(w, 'other', 1)
  w.apply({ op: 'install', tool: deny({ event: 'move', when: 'weight > 2' }) })
  const before = w.save()
  assert.throws(() => w.apply({ op: 'move', id, pose: pos(1.5) }), /无法核验/)
  assert.deepEqual(w.save(), before)
})

test('batch guard evaluates the final state, including later commands', () => {
  const w = new Workspace(fixture('chair')),
    id = add(w, 'chair', 1)
  w.apply({ op: 'install', tool: deny({ when: 'weight > 2' }) })
  const m = macro('chair'),
    before = w.save()
  assert.throws(() => w.previewBatch(m, { target: id }), /请移回两米以内/)
  assert.deepEqual(w.save(), before)
  w.apply({ op: 'set', id, fields: { weight: 3 } })
  m.commands[1] = { op: 'set', role: 'target', fields: { weight: 1 } }
  w.adopt(w.previewBatch(m, { target: id }))
  assert.equal(w.state.layout.objects[0].fields.weight, 1)
})

test('part actions resolve a declared role and conflicting part actions are rejected', () => {
  const w = new Workspace(fixture('chair')),
    id = add(w, 'chair', 1),
    m = macro('chair')
  m.commands = [
    { op: 'drop', role: 'target', part: 'cushion', x: 2, z: 1, yaw: 0, flat: 'auto', host: null },
  ]
  w.adopt(w.previewBatch(m, { target: id }))
  assert.equal(w.state.layout.parts[0].index, 1)
  assert.equal(w.undo(), true)
  assert.equal(w.state.layout.parts.length, 0)
  m.commands.push({ op: 'return', role: 'target', part: 'cushion' })
  assert.throws(() => w.previewBatch(m, { target: id }), /重复/)
})
