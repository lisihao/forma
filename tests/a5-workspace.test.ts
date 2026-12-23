import test from 'node:test'
import assert from 'node:assert/strict'
import { Workspace } from '../src/spatial/workspace'
import { solids, type Definition } from '../src/spatial/space-contract'
import { samples, choices } from '../src/home/selection'
import { shopping, sunroom } from '../src/home/sunroom'
import type { Tool } from '../src/spatial/program'

const sofa = solids([
  { role: 'seat', x: 0, y: 0.2, z: 0, w: 1.2, h: 0.4, d: 0.8, color: 0xaaaaaa },
  { role: 'pillow', x: 0, y: 0.5, z: 0, w: 0.3, h: 0.2, d: 0.3, color: 0x555555 },
])
const definition = (): Definition => ({
  space: 'workspace-fixture',
  room: { w: 6, d: 5, clearance: 0, route: [], obstacles: [] },
  uncertainty: 0,
  budgetFen: 2000000,
  catalogue: [
    { key: 'a', name: 'Sofa A', priceFen: 1999999, model: sofa },
    { key: 'b', name: 'Sofa B', priceFen: 2000000, model: sofa },
    { key: 'c', name: 'Sofa C', priceFen: 2000001, model: sofa },
    { key: 'unknown', name: 'Unknown price', model: sofa },
    { key: 'missing', name: 'Unknown size', priceFen: 1 },
  ],
})
const pos = (x: number, z: number) => ({ x, z, yaw: 0 })
const add = (w: Workspace, key = 'a', x = 1, z = 1) => {
  w.apply({ op: 'add', key, pose: pos(x, z) })
  return w.state.layout.focus!
}
const tool = (v: Partial<Tool> = {}): Tool => ({
  title: 'tool',
  event: 'move',
  when: '1',
  action: 'show',
  value: 'width',
  unit: 'cm',
  limit: 1,
  anchor: 'wall',
  ...v,
})

test('real catalogue choices become measured, priced trials without mutating input', () => {
  const cs = samples(),
    d = shopping(sunroom, cs),
    original = structuredClone(d),
    w = new Workspace(d)
  const measured = cs.find((c) => c.model && c.item.currency === 'CNY' && c.item.price)!
  assert.ok(measured)
  assert.ok(
    w
      .options()
      .some((o) => o.key === measured.item.id && ['ready', 'aside', 'unknown'].includes(o.status)),
  )
  w.apply({ op: 'trial', key: measured.item.id })
  assert.equal(w.state.layout.objects[0].key, measured.item.id)
  assert.deepEqual(d, original)
  const unknown = choices([
    {
      id: 'https://shop.example.org/p/a',
      name: 'Test sofa',
      description: '',
      href: 'https://shop.example.org/p/a',
      price: 12,
      currency: 'USD',
      width: 1.8,
      depth: 0.8,
    },
  ])
  assert.equal(shopping(sunroom, unknown).catalogue[0].priceFen, undefined)
})
test('exact fen budget boundaries and unknown price or dimensions stay distinct', () => {
  const w = new Workspace(definition()),
    byKey = new Map(w.options().map((o) => [o.key, o.status]))
  assert.equal(byKey.get('a'), 'ready')
  assert.equal(byKey.get('b'), 'ready')
  assert.equal(byKey.get('c'), 'aside')
  assert.equal(byKey.get('unknown'), 'unpriced')
  assert.equal(byKey.get('missing'), 'unmeasured')
  const id = add(w, 'unknown')
  assert.throws(() => w.apply({ op: 'basket', id, include: true }), /价格|人民币/)
  assert.throws(() => w.apply({ op: 'trial', key: 'missing' }), /尺寸/)
})
test('basket tracks independent instances, is idempotent, and counts exact integer fen', () => {
  const w = new Workspace(definition()),
    a = add(w, 'a', 1, 1),
    b = add(w, 'a', 3, 1)
  w.apply({ op: 'basket', id: a, include: true })
  w.apply({ op: 'basket', id: a, include: true })
  w.apply({ op: 'basket', id: b, include: true })
  assert.equal(w.state.basket.length, 2)
  assert.equal(w.project().totalFen, 3999998)
  w.apply({ op: 'basket', id: a, include: false })
  assert.equal(w.project().totalFen, 1999999)
  w.apply({ op: 'remove', id: b })
  assert.equal(w.project().totalFen, 1999999)
})
test('borrowed cushion follows host; return and host deletion return it to its owner', () => {
  const w = new Workspace(definition()),
    a = add(w, 'a', 1, 1),
    b = add(w, 'b', 3, 1)
  w.apply({ op: 'drop', id: a, index: 1, x: 3, z: 1, yaw: 0, flat: false, host: b })
  assert.equal(w.state.layout.parts[0].host, b)
  const prior = w.kernel.piece(w.state.layout, w.state.layout.parts[0])
  w.apply({ op: 'move', id: b, pose: pos(3.5, 1) })
  const next = w.kernel.piece(w.state.layout, w.state.layout.parts[0])
  assert.ok(Math.abs(next.x - prior.x - 0.5) < 1e-8)
  w.apply({ op: 'return', id: a, index: 1 })
  assert.equal(w.state.layout.parts.length, 0)
  w.apply({ op: 'drop', id: a, index: 1, x: 3.5, z: 1, yaw: 0, flat: false, host: b })
  w.apply({ op: 'remove', id: b })
  assert.equal(w.state.layout.parts.length, 0)
  assert.equal(w.state.layout.objects[0].id, a)
})
test('tickets cannot be forged, reused, transferred or revived after undo', () => {
  const w = new Workspace(definition()),
    other = new Workspace(definition()),
    id = add(w)
  const p = w.preview({ op: 'move', id, pose: pos(2, 1) })
  assert.throws(() => w.adopt(structuredClone(p)), /失效/)
  assert.throws(() => other.adopt(p), /失效/)
  w.adopt(p)
  assert.throws(() => w.adopt(p), /失效/)
  const stale = w.preview({ op: 'move', id, pose: pos(3, 1) })
  assert.equal(w.undo(), true)
  assert.throws(() => w.adopt(stale), /失效/)
  assert.equal(w.redo(), true)
})
test('failed joint solve and invalid operations are atomic', () => {
  const d = definition()
  d.room = { w: 1.2, d: 0.8, clearance: 0, route: [], obstacles: [] }
  const w = new Workspace(d),
    a = add(w, 'a', 0.6, 0.4),
    b = add(w, 'b', 0.6, 0.4),
    before = w.save()
  assert.throws(() => w.apply({ op: 'place', ids: [a, b], extra: 0 }), /未找到|没有找到|复核失败/)
  assert.deepEqual(w.save(), before)
  assert.throws(() => w.apply({ op: 'focus', id: 'i999' }))
  assert.deepEqual(w.save(), before)
})
test('persistence validates versions, geometry, identity and accepts reordered catalogue', () => {
  const d = definition(),
    w = new Workspace(d),
    a = add(w)
  w.apply({ op: 'basket', id: a, include: true })
  const save = w.save(),
    reordered = { ...d, catalogue: [...d.catalogue].reverse() }
  assert.deepEqual(new Workspace(reordered, save).state, w.state)
  const reject = (mutate: (x: any) => void) => {
    const x = structuredClone(save)
    mutate(x)
    assert.throws(() => new Workspace(d, x))
  }
  reject((x) => {
    x.format = 'forma.room/2'
  })
  reject((x) => {
    x.sequence = 0
  })
  reject((x) => {
    x.world.layout.objects[0].pose.x = NaN
  })
  reject((x) => {
    x.world.basket.push({ ...x.world.basket[0] })
  })
  reject((x) => {
    x.world.basket[0].key = 'b'
  })
  reject((x) => {
    x.world.layout.focus = 'i99'
  })
  assert.throws(
    () =>
      new Workspace(
        { ...d, catalogue: d.catalogue.map((x, i) => (i ? x : { ...x, priceFen: 1 })) },
        save,
      ),
    /已变/,
  )
})
test('tool events, previous reducer, budget and bounded memory are independent', () => {
  const w = new Workspace(definition()),
    id = add(w)
  w.apply({
    op: 'install',
    tool: tool({ title: 'sum', event: 'basket', value: 'previous + total', unit: '元' }),
  })
  const sum = w.state.tools[0].id
  assert.equal(w.state.tools[0].reading, 0)
  w.apply({ op: 'basket', id, include: true })
  assert.equal(w.state.tools[0].reading, 19999.99)
  w.apply({ op: 'move', id, pose: pos(2, 1) })
  assert.equal(w.state.tools[0].reading, 19999.99)
  w.apply({ op: 'basket', id, include: false })
  assert.equal(w.state.tools[0].reading, 19999.99)
  w.apply({
    op: 'install',
    tool: tool({ title: 'budget', event: 'change', value: 'budget - price', unit: '元' }),
  })
  // Tool formulas use finite IEEE-754 numbers; basket accounting above remains integer fen.
  assert.ok(Math.abs(w.state.tools.find((t) => t.id !== sum)!.reading! - 0.01) < 1e-9)
  w.apply({
    op: 'install',
    tool: tool({ title: 'memory', event: 'move', action: 'remember', value: '0', unit: '', limit: 2 }),
  })
  const mem = w.state.tools.find((t) => t.def.action === 'remember')!.id
  w.apply({ op: 'move', id, pose: pos(3, 1) })
  w.apply({ op: 'move', id, pose: pos(4, 1) })
  w.apply({ op: 'move', id, pose: pos(3, 1) })
  const records = w.state.tools.find((t) => t.id === mem)!.memory
  assert.equal(records.length, 2)
  assert.equal(records[0].objects[0].pose.x, 3)
  assert.equal(records[1].objects[0].pose.x, 4)
  w.apply({ op: 'restore', tool: mem, at: 1 })
  assert.equal(w.state.layout.objects[0].pose.x, 4)
  assert.throws(() => w.apply({ op: 'restore', tool: mem, at: 5 }), /失效/)
})
test('invalid tool, expired proposal and full tool capacity reject without partial change', () => {
  const w = new Workspace(definition()),
    id = add(w)
  w.apply({
    op: 'install',
    tool: tool({ title: 'proposal', action: 'propose', value: '10', unit: 'cm', event: 'move' }),
  })
  assert.equal(w.state.tools[0].reading, 10)
  w.apply({ op: 'basket', id, include: true })
  assert.equal(w.state.tools[0].reading, undefined)
  const before = w.save()
  assert.throws(() => w.apply({ op: 'install', tool: tool({ title: 'bad', value: 'width / 0' }) }))
  assert.deepEqual(w.save(), before)
  for (let i = 0; i < 7; i++) w.apply({ op: 'install', tool: tool({ title: `other ${i}` }) })
  const full = w.save()
  assert.throws(() => w.apply({ op: 'install', tool: tool({ title: 'overflow' }) }))
  assert.deepEqual(w.save(), full)
})
test('drop and change triggers update only for their intended event classes', () => {
  const w = new Workspace(definition()),
    a = add(w)
  w.apply({
    op: 'install',
    tool: tool({ title: 'drop items', event: 'drop', value: 'items', unit: '件' }),
  })
  w.apply({
    op: 'install',
    tool: tool({ title: 'all items', event: 'change', value: 'items', unit: '件' }),
  })
  const read = (title: string) => w.state.tools.find((t) => t.def.title === title)?.reading
  assert.equal(read('drop items'), 1)
  assert.equal(read('all items'), 1)
  const b = add(w, 'b', 3, 1)
  assert.equal(read('drop items'), 1)
  assert.equal(read('all items'), 2)
  w.apply({ op: 'drop', id: a, index: 1, x: 3, z: 1, yaw: 0, flat: false, host: b })
  assert.equal(read('drop items'), 2)
  assert.equal(read('all items'), 2)
  w.apply({ op: 'remove', id: b })
  assert.equal(read('drop items'), 2)
  assert.equal(read('all items'), 1)
})
test('memory restore is rechecked against current budget, and rejected restore is atomic', () => {
  const w = new Workspace(definition()),
    id = add(w)
  w.apply({
    op: 'install',
    tool: tool({
      title: 'affordable layouts',
      event: 'move',
      when: 'budget > price',
      action: 'remember',
      value: '0',
      unit: '',
      limit: 2,
    }),
  })
  const tid = w.state.tools[0].id
  w.apply({ op: 'move', id, pose: pos(2, 1) })
  assert.equal(w.state.tools[0].memory.length, 1)
  w.apply({ op: 'rules', budgetFen: 1999998, clearance: 0 })
  const before = w.save()
  assert.throws(() => w.apply({ op: 'restore', tool: tid, at: 0 }), /不符合/)
  assert.deepEqual(w.save(), before)
})
test('persistence refuses corrupted memory, unknown references and invalid tool data', () => {
  const d = definition(),
    w = new Workspace(d),
    id = add(w)
  w.apply({
    op: 'install',
    tool: tool({ title: 'history', event: 'move', action: 'remember', value: '0', unit: '', limit: 2 }),
  })
  w.apply({ op: 'move', id, pose: pos(2, 1) })
  const s = w.save()
  const reject = (mutate: (x: any) => void) => {
    const x = structuredClone(s)
    mutate(x)
    assert.throws(() => new Workspace(d, x))
  }
  reject((x) => {
    x.world.tools[0].memory.push(structuredClone(x.world.tools[0].memory[0]))
  })
  reject((x) => {
    x.world.tools[0].memory[0].objects[0].key = 'unknown-key'
  })
  reject((x) => {
    x.world.tools[0].subject = 'i999'
  })
  reject((x) => {
    x.world.tools[0].def.when = 'process.exit()'
  })
  reject((x) => {
    x.world.tools[0].reading = 1
  })
})

test('an unsupported tall pad settles flat but can stand on a seat again', () => {
  const choices = samples(),
    w = new Workspace(shopping(sunroom, choices))
  const id = add(w, choices[0].item.id, 2, 2)
  const index = choices[0].model!.pieces.findIndex((p) => p.role === 'pillow')
  w.apply({ op: 'drop', id, index, x: 0.7, z: 0.7, yaw: 0, flat: 'auto' })
  const onFloor = w.state.layout.parts[0]
  assert.equal(onFloor.host, null)
  assert.equal(onFloor.tilt, Math.PI / 2)
  assert.ok(Math.abs(onFloor.y - choices[0].model!.pieces[index].d / 2) < 0.0001)
  const reloaded = new Workspace(w.definition, w.save())
  reloaded.apply({ op: 'drop', id, index, x: 2, z: 2, yaw: 0, flat: 'auto' })
  const supported = reloaded.state.layout.parts[0]
  assert.equal(supported.host, id)
  assert.equal(supported.tilt, choices[0].model!.pieces[index].tilt)
})
