import test from 'node:test'
import assert from 'node:assert/strict'
import { Place } from '../src/places/place'
import { assetKeys, editions } from '../src/catalogue/objects'
import { decodeMesh } from '../src/catalogue/assets'
import { readFileSync } from 'node:fs'
import { layout, rules, worldOptions, stock, spot, returnToStand } from '../src/catalogue/world'
import {
  compileIntent,
  kindOf,
  programFromText,
  samples,
  modeFor,
  shouldInfer,
} from '../src/table/intent'
import { zonesEntry } from '../src/capabilities/zones'
const make = () => new Place(layout(stock), worldOptions)
test('world compiler lays out new arrangements and validates scan bounds', () => {
  for (const k of assetKeys) {
    const b = readFileSync('public/objects/' + k + '.mesh')
    const m = decodeMesh(k, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
    assert.ok(m.indices.length / 3 >= 1000)
  }
  for (const setting of ['coast', 'sunset', 'studio'] as const)
    for (const spacing of ['arc', 'steps', 'line', 'islands'] as const)
      for (let i = 1; i <= 6; i++) {
        const names = assetKeys.slice(6, 6 + i).map((k) => editions[k].name)
        const p = new Place(layout({ ...stock, layout: spacing, setting, items: names }), worldOptions)
        assert.deepEqual(
          p.current.items.map((i) => i.name),
          names,
        )
        assert.equal(kindOf(p.current).setting, setting)
        const seen = p.current.items.map((i) => i.surface + ',' + i.x + ',' + i.z)
        assert.equal(new Set(seen).size, i)
      }
})
test('rules compile new amounts and derive per-area values without writing item state', () => {
  const p = make(),
    before = p.snapshot()
  p.transact([spot(p.current, p.current.items[2], 'left')])
  const i = p.current.items[2]
  const price = programFromText('左盘改为借用，收 17% 押金，另加 11 元，最多 3 件', rules('cent'))
  assert.equal(p.configure(zonesEntry(price.policy), p.revision), true)
  assert.equal(p.facts.find((t) => t.key === 'zones.left')!.value, 12660)
  assert.equal(p.current.items[2].x, i.x)
  p.transact([returnToStand(i)])
  assert.deepEqual(p.current.items, before.items)
  assert.equal(p.facts.find((t) => t.key === 'zones.left')!.value, 0)
})
test('typed input is audited against an explicit model draft', () => {
  const p = make(),
    text = '右盘改为寄存，费率 23%，最多 4 件'
  const draft = { label: '寄存', percent: 23, limit: 4, side: 'right', extra: 0 }
  assert.ok(shouldInfer(text, modeFor(text)))
  assert.throws(
    () => compileIntent(p.current, text, 'rule', { draft: { ...draft, percent: 22 } }),
    /数字/,
  )
  assert.throws(
    () => compileIntent(p.current, text, 'rule', { draft: { ...draft, side: 'left' } }),
    /区域/,
  )
  assert.throws(
    () => compileIntent(p.current, text, 'rule', { draft: { ...draft, label: '捐赠' } }),
    /名称/,
  )
  const r = compileIntent(p.current, text, 'rule', { draft })
  assert.equal(r.plan.kind, 'rule')
  if (r.plan.kind === 'rule') assert.equal(r.plan.policy.zones[1].value, 'price*23/100')
  assert.equal(p.revision, 0)
})
test('explicit names, material and order override mismatched model slots, with a disclosure', () => {
  const p = make()
  const { changes, plan } = compileIntent(p.current, samples[4], 'world', {
    world: {
      setting: 'sunset',
      material: 'wood',
      layout: 'arc',
      items: ['青花瓶', '木雕象', '海螺'],
      title: '码头',
    },
  })
  assert.equal(changes.length, 2)
  assert.equal(plan.kind, 'world')
  if (plan.kind === 'world') {
    assert.equal(plan.recipe.material, 'stone')
    assert.deepEqual(
      plan.scene.items.map((i) => i.id),
      ['shell', 'elephant', 'vase'],
    )
  }
})
test('unsupported effects and invalid amounts do not mutate the active application', () => {
  const p = make()
  for (const s of [
    '左盘三天后自动归还',
    '右盘改成支付，直接扣款',
    '左盘收 120%',
    '左盘最多 -3 件',
    '右盘重量 300 克并加 99 元',
    '左盘价格按日期浮动',
  ]) {
    assert.throws(() => compileIntent(p.current, s, 'rule'), s)
  }
  assert.equal(p.revision, 0)
})
test('same objects on one support produce two results solely by distance', () => {
  const p = make()
  const { policy } = programFromText('右盘两件铜器相距 31 厘米以内打七折', rules('cent'))
  p.configure(zonesEntry(policy), 0)
  p.transact([
    ['put', 'whale', 'table', 0.24, 0, 0],
    ['put', 'brass', 'table', 0.55, 0, 0],
  ])
  const amount = () => p.facts.find((t) => t.key === 'zones.right')!
  assert.equal(amount().value, 89600)
  assert.ok(Math.abs(amount().proximity!.meters - 0.31) < 1e-6)
  p.transact([['put', 'whale', 'table', 0.2399, 0, 0]])
  assert.equal(amount().value, 128000)
  p.undo()
  assert.equal(amount().value, 89600)
})
test('revision checks allow unrelated edits and reject resurrected IDs', () => {
  const p = make()
  const rev = p.revision
  p.transact([['turn', 'brass', 0.1]])
  assert.ok(p.currentTarget('vase', rev))
  assert.ok(!p.currentTarget('brass', rev))
  assert.equal(p.configure(zonesEntry(rules('gram')), rev), false)
  p.undo()
  assert.ok(!p.currentTarget('vase', rev))
  assert.equal(p.peek('undo'), undefined)
})
