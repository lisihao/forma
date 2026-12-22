import test from 'node:test'
import assert from 'node:assert/strict'
import { abilities, extent, geometry, readings, type PlaceSpec } from '../src/places/blueprint.ts'
import { compilePlace, definePlace, getItem, Place, position, toLocal } from '../src/places/place.ts'

const spec = (): PlaceSpec => ({
  title: '微型展台',
  layout: 'loft',
  sky: 'grove',
  seed: 42,
  state: { a: 2, b: 5, n: 0, width: 0.12 },
  items: [
    {
      id: 'tower',
      kind: 'custom',
      name: '动态小塔',
      surface: 'bench',
      x: -0.6,
      z: 0,
      parts: [
        {
          shape: 'box',
          at: [0, 0.06, 0],
          size: ['width', 0.12, 0.12],
          color: 0x335577,
          material: 'wood',
        },
        { shape: 'oval', at: [0, 0.16, 0], size: [0.08, 0.08, 0.08], show: 'n >= 2' },
      ],
      metrics: [{ label: '点数', value: 'n + count', unit: '点' }],
      actions: [
        { label: '交换', set: { a: 'b', b: 'a' } },
        { label: '增加', when: 'n < 3', set: { n: 'n + 1' } },
        { label: '过宽', set: { width: '.9' } },
        { label: '隐藏', set: { width: '0' } },
      ],
    },
  ],
})
const tower = (p: Place) => getItem(p.current, 'tower')

test('custom geometry, guarded actions and measures track simultaneous state updates', () => {
  const p = new Place(definePlace(spec()))
  assert.equal(geometry(p.current, tower(p)).length, 1)
  assert.deepEqual(readings(p.current, tower(p)), [{ label: '点数', value: 1, unit: '点' }])
  assert.equal(abilities(p.current, tower(p)).find((a) => a.label === '增加')?.enabled, true)
  p.transact([['invoke', 'tower', '交换']])
  assert.deepEqual([p.current.state.a, p.current.state.b], [5, 2])
  p.transact([
    ['invoke', 'tower', '增加'],
    ['invoke', 'tower', '增加'],
  ])
  assert.equal(p.current.state.n, 2)
  assert.equal(geometry(p.current, tower(p)).length, 2)
  assert.equal(readings(p.current, tower(p))[0].value, 3)
  const n2 = p.snapshot()
  assert.throws(
    () =>
      p.transact([
        ['invoke', 'tower', '增加'],
        ['invoke', 'tower', '增加'],
      ]),
    /不允许/,
  )
  assert.deepEqual(p.snapshot(), n2)
  p.transact([['invoke', 'tower', '增加']])
  assert.equal(abilities(p.current, tower(p)).find((a) => a.label === '增加')?.enabled, false)
  const before = p.snapshot()
  assert.throws(() => p.transact([['invoke', 'tower', '增加']]), /不允许/)
  assert.deepEqual(p.snapshot(), before)
})

test('bad actions, expressions and geometry roll back the entire batch', () => {
  const p = new Place(spec()),
    before = p.snapshot()
  for (const patch of [
    [
      ['invoke', 'tower', '交换'],
      ['invoke', 'tower', '过宽'],
    ],
    [
      ['invoke', 'tower', '增加'],
      ['invoke', 'tower', '隐藏'],
    ],
    [['invoke', 'tower', '不存在']],
    [['put', 'tower', 'bench', 10, 0, 0]],
  ] as Parameters<Place['transact']>[0][]) {
    assert.throws(() => p.transact(patch))
    assert.deepEqual(p.snapshot(), before)
    assert.equal(p.canUndo, false)
  }
  const invalid = spec()
  invalid.items[0].parts![0].size = ['1/0', 0.1, 0.1]
  assert.throws(() => compilePlace(invalid), /除以零/)
  const unknown = spec()
  unknown.items[0].actions![0].set = { a: 'missing + 1' }
  assert.throws(() => compilePlace(unknown), /未知变量/)
})

test('spawn, place and surface transforms reject overlap without publishing edits', () => {
  const p = new Place(spec())
  p.transact([['spawn', 'cup', '新茶杯', 'jade']])
  assert.equal(p.current.items.length, 2)
  const cup = p.current.items.find((i) => i.name === '新茶杯')!
  assert.notEqual(cup.id, 'tower')
  p.transact([['put', cup.id, 'right', 0, 0, 0.3]])
  const placed = getItem(p.current, cup.id)
  assert.equal(placed.surface, 'right')
  const world = position(p.room, placed),
    s = p.room.surfaces.find((v) => v.key === 'right')!
  const local = toLocal(s, world.at)
  assert.ok(Math.abs(local.x) < 1e-10 && Math.abs(local.z) < 1e-10)
  const before = p.snapshot()
  assert.throws(() => p.transact([['put', cup.id, 'bench', tower(p).x, tower(p).z, 0]]), /太近/)
  assert.deepEqual(p.snapshot(), before)
  assert.throws(() => p.transact([['put', cup.id, 'right', 4, 0, 0]]), /外/)
  assert.deepEqual(p.snapshot(), before)
})

test('history spans state changes, space replacements and redo branches', () => {
  const p = new Place(spec())
  const first = p.snapshot()
  p.transact([['invoke', 'tower', '增加']])
  const changed = p.snapshot()
  p.replace({ title: '另一空间', layout: 'court', items: [{ kind: 'book', name: '旅行笔记' }] })
  const second = p.snapshot()
  assert.equal(second.title, '另一空间')
  assert.equal(p.undo(), true)
  assert.deepEqual(p.snapshot(), changed)
  assert.equal(p.undo(), true)
  assert.deepEqual(p.snapshot(), first)
  assert.equal(p.redo(), true)
  assert.deepEqual(p.snapshot(), changed)
  assert.equal(p.redo(), true)
  assert.deepEqual(p.snapshot(), second)
  assert.equal(p.undo(), true)
  p.transact([['invoke', 'tower', '交换']])
  assert.equal(p.canRedo, false)
})

test('new intent and manual edits invalidate model tickets without changing the current space', () => {
  const p = new Place(spec())
  const a = p.start(),
    b = p.start()
  assert.equal(a.signal.aborted, true)
  assert.equal(
    p.replace({ title: '旧回复', items: [] }, '旧回复', { ticket: a, source: '模型' }),
    false,
  )
  p.transact([['invoke', 'tower', '增加']])
  assert.equal(b.signal.aborted, true)
  const current = p.snapshot()
  assert.equal(
    p.replace({ title: '迟到回复', items: [] }, '迟到', { ticket: b, source: '模型' }),
    false,
  )
  assert.deepEqual(p.snapshot(), current)
  const c = p.start()
  assert.equal(p.replace({ title: '新回复', items: [] }, '新回复', { ticket: c, source: '模型' }), true)
  assert.equal(
    p.replace({ title: '重复回复', items: [] }, '重复', { ticket: c, source: '模型' }),
    false,
  )
  assert.equal(p.current.title, '新回复')
})

test('serialized snapshot reloads state, geometry and actions without sharing references', () => {
  const p = new Place(spec())
  p.transact([
    ['invoke', 'tower', '交换'],
    ['invoke', 'tower', '增加'],
  ])
  const exported = JSON.parse(JSON.stringify(p.snapshot()))
  const restored = new Place(exported)
  assert.deepEqual(restored.snapshot(), p.snapshot())
  assert.deepEqual(geometry(restored.current, tower(restored)), geometry(p.current, tower(p)))
  assert.deepEqual(readings(restored.current, tower(restored)), readings(p.current, tower(p)))
  restored.transact([['invoke', 'tower', '增加']])
  assert.equal(restored.current.state.n, 2)
  assert.equal(p.current.state.n, 1)
})

const bad: [string, unknown][] = [
  ['prototype key', JSON.parse('{"title":"恶意","items":[],"state":{"__proto__":2}}')],
  [
    'reserved id',
    { title: '危险', items: [{ id: 'constructor', kind: 'custom', name: 'x', parts: [] }] },
  ],
  [
    'executable property',
    {
      title: '危险',
      items: [
        {
          kind: 'custom',
          name: 'x',
          parts: [{ shape: 'box', at: [0, 0, 0], size: [0.1, 0.1, 0.1], code: 'alert(1)' }],
        },
      ],
    },
  ],
  [
    'property expression',
    {
      title: '危险',
      items: [
        {
          kind: 'custom',
          name: 'x',
          parts: [{ shape: 'box', at: [0, 0, 0], size: ['globalThis.x', 0.1, 0.1] }],
        },
      ],
    },
  ],
  ['custom without parts', { title: '危险', items: [{ kind: 'custom', name: 'x' }] }],
  [
    'guest without host',
    { title: '危险', resident: undefined, guests: [{ name: '来客', style: 'reader' }], items: [] },
  ],
  [
    'too many states',
    {
      title: '危险',
      state: Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['v' + i, i])),
      items: [],
    },
  ],
]
for (const [name, value] of bad)
  test(`rejects ${name} without replacing the current space`, () => {
    const p = new Place(spec()),
      before = p.snapshot()
    assert.throws(() => p.replace(value))
    assert.deepEqual(p.snapshot(), before)
    assert.ok(extent(geometry(p.current, tower(p))).radius > 0)
  })
