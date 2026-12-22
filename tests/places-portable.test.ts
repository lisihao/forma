import test from 'node:test'
import assert from 'node:assert/strict'
import { arrange, copyInto, textBook } from '../src/places/portable'
import {
  abilities,
  attach,
  geometry,
  invoke,
  readings,
  statement,
  type ItemSpec,
  type PlaceSpec,
} from '../src/places/blueprint'
import { alignWorld, ruleTool } from '../src/places/intent'
import { spreads } from '../src/places/library'
import { layoutRoom, type FloorPlan } from '../src/places/room'
import { compilePlace, getItem, position, toLocal } from '../src/places/place'

const item: ItemSpec = {
  kind: 'custom',
  name: '生长装置',
  parts: [
    {
      shape: 'box',
      at: [0, 0.1, 0],
      size: ['.1+level*.01', 0.2, 0.1],
      rot: [0, 'level*.1', 0],
      round: 'level*.001',
      show: 'enabled>0',
    },
  ],
  actions: [{ label: '生长', when: 'enabled>0', set: { level: 'min(level+1,4)' } }],
  metrics: [{ label: '进度', value: 'level', unit: '次' }],
  include: 'level>0',
}
test('copy carries action and geometry dependencies without overwriting target or carrying private state', () => {
  const source = compilePlace({
    title: '源',
    state: { level: 2, enabled: 1, secret: 27 },
    items: [item],
  })
  const target = compilePlace({ title: '目标', state: { level: 9, carried1: 41 }, items: [] })
  const beforeSource = structuredClone(source),
    beforeTarget = structuredClone(target)
  const copied = copyInto(target, source, source.items[0]!.id),
    placed = getItem(copied.world, copied.id)
  assert.deepEqual(source, beforeSource)
  assert.deepEqual(target, beforeTarget)
  assert.equal(copied.world.state.level, 9)
  assert.equal(copied.world.state.carried1, 41)
  assert.ok(!Object.hasOwn(copied.world.state, 'secret'))
  assert.deepEqual(geometry(copied.world, placed), geometry(source, source.items[0]!))
  assert.equal(readings(copied.world, placed)[0]!.value, 2)
  assert.equal(abilities(copied.world, placed)[0]!.enabled, true)
  invoke(copied.world, placed, '生长')
  assert.equal(readings(copied.world, placed)[0]!.value, 3)
  assert.equal(copied.world.state.level, 9)
  assert.equal(copied.world.state.carried1, 41)
  assert.equal(readings(source, source.items[0]!)[0]!.value, 2)
})

test('copy keeps a function callable when a state variable shares its name', () => {
  const source = compilePlace({
    title: '源',
    state: { min: 2 },
    items: [
      {
        kind: 'custom',
        name: '装置',
        parts: [{ shape: 'box', at: [0, 0.1, 0], size: ['.1+min*.01', 0.2, 0.1] }],
        actions: [{ label: '递增', set: { min: 'min(min+1,4)' } }],
        metrics: [{ label: '值', value: 'min' }],
      },
    ],
  })
  const target = compilePlace({ title: '目标', state: { min: 9 }, items: [] })
  const copied = copyInto(target, source, source.items[0]!.id),
    placed = getItem(copied.world, copied.id)
  invoke(copied.world, placed, '递增')
  assert.equal(readings(copied.world, placed)[0]!.value, 3)
  assert.equal(copied.world.state.min, 9)
})

test('long source text including grapheme clusters survives book storage and spreads', () => {
  const text = '一段文字👩🏽‍🎨，e\u0301 与 👨‍👩‍👧‍👦。\n第二行\r\n'.repeat(250)
  assert.ok(text.length < 12000)
  const book = textBook('  文字记录  ', text)
  assert.ok(book.pages!.length > 1)
  assert.ok(book.pages!.every((p) => p.length <= 800))
  assert.equal(book.pages!.join(''), text)
  const w = compilePlace({ title: '书房', items: [book] })
  assert.equal(spreads(w.items[0]!).join(''), text)
  const graphemes = Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    (s) => s.segment,
  )
  assert.deepEqual(
    book.pages!.flatMap((p) =>
      Array.from(
        new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(p),
        (s) => s.segment,
      ),
    ),
    graphemes,
  )
})

test('explicit user color and count override conflicting model output', () => {
  const raw: PlaceSpec = {
    title: '展厅',
    items: [
      { kind: 'vase', name: '红瓶', tone: 'ember' },
      { kind: 'vase', name: '多余红瓶', tone: 'ember' },
    ],
  }
  const result = alignWorld('请放一个青色花瓶', raw)
  assert.equal(result.world.items.length, 1)
  assert.equal(result.world.items[0]!.kind, 'vase')
  assert.equal(result.world.items[0]!.tone, 'jade')
  assert.ok(result.corrected.length > 0)
  assert.equal(raw.items[0]!.tone, 'ember')
})

test('dynamic gallery creates genuine multiple stations and round-trips rotated coordinates', () => {
  const spec: PlaceSpec = {
    title: '展厅',
    items: Array.from({ length: 7 }, (_, i) => ({ kind: 'cup', name: `杯${i}` })),
  }
  const arranged = arrange(spec, '为这些东西生成一个室内展厅')
  assert.ok(arranged.room)
  assert.equal(arranged.room.stations.length, 7)
  const room = layoutRoom(arranged.room, 'coast'),
    world = compilePlace(arranged)
  assert.equal(room.surfaces.length, 7)
  assert.equal(new Set(world.items.map((i) => i.surface)).size, 7)
  for (const it of world.items) {
    const global = position(room, { ...it, x: 0.12, z: -0.15, yaw: 0.25 })
    const station = room.surfaces.find((s) => s.key === it.surface)!,
      local = toLocal(station, global.at)
    assert.ok(Math.abs(local.x - 0.12) < 1e-10)
    assert.ok(Math.abs(local.z + 0.15) < 1e-10)
    assert.ok(Math.abs(global.yaw - station.yaw - 0.25) < 1e-10)
  }
  assert.equal(spec.room, undefined)
})

test('rotated stations reject intersection but permit separated surfaces', () => {
  const plan: FloorPlan = {
    width: 8,
    depth: 8,
    shell: 'open',
    stations: [
      { key: 'a', label: '台 A', at: [-1, 0.8, 0], size: [1.4, 0.4], yaw: Math.PI / 4 },
      { key: 'b', label: '台 B', at: [1, 0.8, 0], size: [1.4, 0.4], yaw: -Math.PI / 4 },
    ],
  }
  assert.equal(layoutRoom(plan, 'coast').surfaces.length, 2)
  const collision = structuredClone(plan)
  collision.stations[1]!.at[0] = -0.6
  assert.throws(() => layoutRoom(collision, 'coast'), /相交/)
})

for (const [direction, start, step, goal, expected] of [
  ['递增', 0, 3, 10, [3, 6, 9, 10]],
  ['递减', 10, -3, 0, [7, 4, 1, 0]],
] as const) {
  test(`${direction}计数在非整除目标饱和，并进入摘要`, () => {
    const w = compilePlace({
      title: '记录',
      statement: { title: '总览', metrics: [{ label: '物件数', value: 'count', unit: '件' }] },
      items: [{ kind: 'cup', name: '记录杯' }],
    })
    const i = w.items[0]!,
      tool = ruleTool(direction === '递增' ? '每次 3 页，目标 10 页' : '每次减少 3 页，还剩 10 页')
    assert.deepEqual([tool.start, tool.step, tool.goal], [start, step, goal])
    attach(w, i, tool)
    for (const n of expected) {
      invoke(w, i, tool.action)
      assert.equal(readings(w, i)[0]!.value, n)
    }
    assert.equal(abilities(w, i).find((a) => a.label === tool.action)!.enabled, false)
    assert.throws(() => invoke(w, i, tool.action), /不允许/)
    const summary = statement(w)!
    assert.equal(summary.title, '总览')
    assert.equal(summary.metrics[0]!.value, 1)
    assert.equal(summary.entries[0]!.metrics[0]!.value, goal)
    invoke(w, i, '重置' + tool.label)
    assert.equal(readings(w, i)[0]!.value, start)
  })
}
