import test from 'node:test'
import assert from 'node:assert/strict'
import { Place } from '../src/places/place'
import { defineCapability } from '../src/places/capability'
import { zoneCapability, zonesEntry, zoneAt } from '../src/capabilities/zones'

// One registered projector is shared by each price and mass scenario.
const zones = zoneCapability({ price: 'cent', mass: 'gram' })
const options = { capabilities: [zones] }
const room = {
  width: 6,
  depth: 6,
  stations: [{ key: 'table', label: 'Table', at: [0, 0.8, 0], size: [4, 2] }],
} as any
const item = (id: string, x: number, price = 101, overrides: any = {}) => ({
  id,
  kind: 'book',
  name: id,
  surface: 'table',
  x,
  z: 0,
  tag: 'set',
  fields: { price, mass: 100 },
  ...overrides,
})
const rules = (overrides: any = {}) =>
  ({
    unit: 'cent',
    facts: { neighbors: { kind: 'near', within: 0.4 } },
    zones: [
      {
        key: 'left',
        surface: 'table',
        label: 'Left',
        rect: [-1, 0, 2, 2],
        value: 'price * (1 - min(neighbors, 1) * 0.5)',
        ...overrides,
      },
    ],
  }) as any
const spec = (items: any[] = [item('a', -0.6), item('b', -0.2)], r: any = rules()) =>
  ({
    title: 'Zone test',
    room,
    items,
    extensions: [zonesEntry(r)],
  }) as any
const place = (items?: any[], r?: any, opts: any = options) => new Place(spec(items, r), opts)
const value = (p: Place, key = 'zones.left') => p.facts.find((f) => f.key === key)?.value
const put = (id: string, x: number, z = 0) => ['put', id, 'table', x, z, 0] as any

test('101 cent half prices round per item; neighbor radius includes boundary and excludes self', () => {
  const p = place()
  assert.equal(value(p, 'zones.left.a'), 51)
  assert.equal(value(p, 'zones.left.b'), 51)
  assert.equal(value(p), 102)
  p.transact([put('b', -0.199)])
  assert.equal(value(p), 202)
  p.transact([['remove', 'b']])
  assert.equal(value(p), 101)
})

test('zone boundaries belong to one adjacent region', () => {
  const r = rules()
  r.zones.push({ key: 'right', surface: 'table', label: 'Right', rect: [1, 0, 2, 2], value: 'price' })
  assert.equal(zoneAt(r, 'table', 0, 0)?.key, 'right')
  assert.equal(zoneAt(r, 'table', -0.00001, 0)?.key, 'left')
  assert.equal(zoneAt(r, 'table', 2, 0), undefined)
  const p = place([item('a', 0)], r)
  assert.equal(value(p), 0)
  assert.equal(value(p, 'zones.right'), 101)
})

test('an exit is permitted even when lost discount leaves 90 cents over an 80 cent budget', () => {
  const p = place([item('a', -0.6, 90), item('b', -0.2, 90)], rules({ budget: 80 }))
  assert.equal(value(p), 90)
  assert.ok(p.facts.find((f) => f.key === 'zones.left')?.warning)
  assert.equal(p.transact([put('b', 0.4)]), true)
  assert.equal(value(p), 90)
})

test('over-limit work rejects added burden and allows exits', () => {
  const r = rules({ budget: 80, value: 'price' })
  const p = place([item('a', -0.7, 60), item('b', -0.2, 60), item('c', 0.5, 60)], r)
  const before = p.snapshot(),
    rev = p.revision
  assert.throws(() => p.check([put('c', -1.3)]))
  assert.throws(() => p.transact([put('c', -1.3)]))
  assert.deepEqual(p.snapshot(), before)
  assert.equal(p.revision, rev)
  assert.equal(p.transact([put('a', 1)]), true)
  assert.equal(value(p), 60)
  assert.equal(p.facts.find((f) => f.key === 'zones.left')?.warning, undefined)
})

test('a batch may exceed budget midway if the final state is within budget', () => {
  const p = place([item('a', -0.7, 60), item('b', 0.5, 60)], rules({ budget: 80, value: 'price' }))
  assert.throws(() => p.check([put('b', -1.3)]))
  assert.equal(p.transact([put('b', -1.3), put('a', 0.9)]), true)
  assert.equal(value(p), 60)
})

test('over-budget equal-value replacement does not increase the burden', () => {
  const p = place(
    [item('a', -0.7, 60), item('b', -0.2, 60), item('c', 0.5, 60)],
    rules({ budget: 80, value: 'price' }),
  )
  assert.equal(p.transact([put('c', -1.3), put('a', 1)]), true)
  assert.equal(value(p), 120)
})

test('count and budget are each enforced even when both limits are present', () => {
  const r = rules({ limit: 2, budget: 80, value: 'price' })
  const p = place([item('a', -0.7, 60), item('b', -0.2, 60), item('c', 0.5, 0)], r)
  assert.throws(() => p.transact([put('c', -1.3)])) // Zero cost still increases excess count.
  const q = place(
    [item('a', -0.7, 60), item('b', -0.2, 60), item('c', 0.5, 100)],
    rules({ limit: 1, budget: 100, value: 'price' }),
  )
  assert.throws(() => q.transact([put('c', -1.3), put('a', 1)])) // Count unchanged, but budget worsens.
  assert.equal(value(q), 120)
})

test('reconfiguration can expose an existing excess without changing objects', () => {
  const p = place(undefined, rules({ value: 'price' })),
    original = p.snapshot()
  assert.equal(p.configure(zonesEntry(rules({ value: 'price', budget: 80 })), p.revision), true)
  assert.deepEqual(p.snapshot().items, original.items)
  assert.ok(p.facts.find((f) => f.key === 'zones.left')?.warning)
  assert.equal(p.undo(), true)
  assert.deepEqual(p.snapshot(), original)
})

test('stored and loaned items leave aggregation, and take and return restore it', () => {
  const p = place([item('a', -0.6), item('b', -0.2)], rules({ value: 'price' }))
  p.transact([['store', 'a']])
  assert.equal(value(p), 101)
  p.transact([['take', 'a']])
  assert.equal(value(p), 202)
  p.transact([['borrow', 'b']])
  assert.equal(value(p), 101)
  p.transact([['return', 'b']])
  assert.equal(value(p), 202)
})

test('same projector handles grams and rejects mixed units and unknown names on empty regions', () => {
  const mass = rules({ value: 'mass', budget: 300 })
  mass.unit = 'gram'
  const p = place([item('a', -0.6), item('b', -0.2)], mass)
  assert.equal(value(p), 200)
  assert.equal(p.facts.find((f) => f.key === 'zones.left')?.unit, '克')
  assert.throws(() => place([], rules({ value: 'price + mass' })))
  assert.throws(() => place([], rules({ value: 'unknown' })))
  assert.throws(() => place([item('a', 0.5)], rules({ value: 'unknown' })))
  assert.throws(() => place([], rules({ value: 'price +' })))
  assert.equal(value(place([], rules({ value: 'price' }))), 0)
})

test('rejects unsafe input, missing fields and non-finite or negative results', () => {
  for (const expr of ['constructor', 'price; globalThis.pwned = 1', 'price / 0', 'price * -1'])
    assert.throws(() => place([item('a', -0.6)], rules({ value: expr })), expr)
  assert.throws(() => place([item('a', -0.6, 1, { fields: { mass: 1 } })], rules({ value: 'price' })))
  assert.throws(() => place([item('a', -0.6, NaN)], rules({ value: 'price' })))
  assert.throws(() => place([item('a', -0.6, Infinity)], rules({ value: 'price' })))
  assert.throws(() => place([item('a', -0.6, -1)], rules({ value: 'price' })))
  assert.throws(() => place([], rules({ value: 'price', rect: [0, 0, 5, 2] })))
})

test('explicit proxy controls footprint across distinct appearances; oversized resources rejected', () => {
  const proxy = { radius: 0.15, height: 0.3 },
    part = (shape: string) => [{ shape, at: [0, 0.05, 0], size: [0.08, 0.1, 0.08] }]
  const custom = (assetKey: string, shape: string) =>
    item('a', -0.6, 101, { kind: 'custom', proxy, look: { assetKey }, parts: part(shape) })
  const assets = {
    smallA: { radius: 0.1, height: 0.2 },
    smallB: { radius: 0.14, height: 0.29 },
    large: { radius: 0.16, height: 0.2 },
  }
  const opts = { capabilities: [zones], assets }
  const a = place([custom('smallA', 'box')], rules({ value: 'price' }), opts)
  const b = place([custom('smallB', 'oval')], rules({ value: 'price' }), opts)
  for (const x of [-1.9, -1.8, 0, 1.8, 1.9]) {
    const can = (p: Place) => {
      try {
        p.check([put('a', x)])
        return true
      } catch {
        return false
      }
    }
    assert.equal(can(a), can(b), `position ${x}`)
  }
  assert.throws(() => place([custom('large', 'box')], rules({ value: 'price' }), opts))
  assert.throws(() => place([custom('missing', 'box')], rules({ value: 'price' }), opts))
  assert.throws(() =>
    place(
      [
        item('a', -0.6, 101, {
          kind: 'custom',
          proxy,
          parts: [{ shape: 'box', at: [0, 0.2, 0], size: [0.5, 0.4, 0.5] }],
        }),
      ],
      rules({ value: 'price' }),
      opts,
    ),
  )
})

test('undo, redo and exported snapshot reconstruction preserve configuration and facts', () => {
  const p = place()
  const original = p.snapshot()
  const facts = p.facts
  p.transact([put('b', 0.4)])
  const changed = p.snapshot()
  const rev = p.revision
  assert.equal(p.undo(), true)
  assert.deepEqual(p.snapshot(), original)
  assert.deepEqual(p.facts, facts)
  assert.ok(p.revision > rev)
  assert.equal(p.redo(), true)
  assert.deepEqual(p.snapshot(), changed)
  const restored = new Place(JSON.parse(JSON.stringify(p.snapshot())), options)
  assert.deepEqual(restored.snapshot(), p.snapshot())
  assert.deepEqual(restored.facts, p.facts)
})

test('1000 seeded placements: check and transact agree and rejection is atomic', () => {
  const p = place([item('a', -0.6), item('b', 0.6)], rules({ value: 'price', budget: 150 }))
  let seed = 0x721e5,
    accepted = 0,
    rejected = 0
  for (let i = 0; i < 1000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const x = (seed / 2 ** 32) * 4 - 2
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const z = (seed / 2 ** 32) * 2 - 1
    const command = [put('a', x, z)],
      before = p.snapshot(),
      revision = p.revision
    let checked: any, checkError: any, result: any, commitError: any
    try {
      checked = p.check(command)
    } catch (e) {
      checkError = e
    }
    try {
      result = p.transact(command)
    } catch (e) {
      commitError = e
    }
    assert.equal(!!checkError, !!commitError, `seeded placement ${i}: ${x},${z}`)
    if (checkError) {
      rejected++
      assert.deepEqual(p.snapshot(), before)
      assert.equal(p.revision, revision)
    } else {
      accepted++
      assert.equal(result, true)
      assert.deepEqual(p.snapshot(), checked.world)
      assert.deepEqual(p.facts, checked.facts)
    }
  }
  assert.ok(accepted > 0 && rejected > 0, `accepted=${accepted}, rejected=${rejected}`)
})

test('capability registries and declared units are isolated by instance', () => {
  const wrong = zoneCapability({ price: 'gram', mass: 'cent' })
  const data = spec([item('a', -0.6)], rules({ value: 'price' }))
  assert.equal(value(new Place(data, options)), 101)
  assert.throws(() => new Place(data, { capabilities: [wrong] }))
  assert.throws(() => new Place(data, {}))
  assert.equal(value(new Place(data, options)), 101)
})

test('independent non-shopping pure capability plugs into the same core', () => {
  const cap = defineCapability({
    key: 'comfort',
    version: 1,
    describe: 'Measure displayed books',
    decode: (v: any) => {
      if (v?.unit !== 'books') throw Error('invalid')
      return v
    },
    project: (w: any) => [
      {
        key: 'comfort.books',
        label: 'Books',
        unit: 'books',
        value: w.items.filter((i: any) => i.kind === 'book' && !i.stored && !i.loaned).length,
      },
    ],
  })
  const data = spec()
  data.extensions.push({ key: 'comfort', version: 1, data: { unit: 'books' } })
  const p = new Place(data, { capabilities: [zones, cap] })
  assert.equal(value(p, 'comfort.books'), 2)
  p.transact([['store', 'a']])
  assert.equal(value(p, 'comfort.books'), 1)
  assert.equal(value(p), 101)
})
