import { test } from 'node:test'
import assert from 'node:assert/strict'
import personal from '../examples/habitat/personal-study.json'
import sprint from '../examples/habitat/sprint-board.json'
import { inferTable } from '../src/composer/table-inference'
import { prepareShape, shapeTable } from '../src/composer/shape-table'
import { habitatSource, parseHabitat, readHabitat } from '../src/composer/habitat'
import {
  openHabitat,
  previewHabitat,
  previewLaw,
  saveHabitat,
  includeEntry,
} from '../src/composer/habitat-session'
import { habitatResourcePaths } from '../src/composer/world-resources'
import { estimateHabitatBytes, habitatRuntimeBytes, packageHabitat } from '../src/composer/portable'
import { amountText, desktopLabels } from '../src/habitat/layout'

test('previews, adopts, applies a local rule, then restores the complete previous workspace', () => {
  const { session: s, skin } = openHabitat(personal)
  includeEntry(s, 'camera', false)
  const before = s.save(),
    workspace = s.workspaceSnapshot()
  const result = inferTable(
    '舱号,品类,净重(kg),状态,优先级\n北一,煤,3.01,open,P0\n北二,铁,5.99,done,P1\n北三,煤,7.01,blocked,P1',
    { threshold: 10 },
  )
  const spec = shapeTable(readHabitat(s.current).spec, result)
  const copy = structuredClone(result)
  copy.preview.includedTotal++
  assert.throws(() => shapeTable(readHabitat(s.current).spec, copy), /不一致/)
  const approval = previewHabitat(s, s.begin(), spec)
  assert.deepEqual(s.save(), before)
  assert.equal(readHabitat(s.shown).facts.spent, 10.02)
  s.adopt(approval)
  const current = readHabitat(s.current)
  assert.equal(current.facts.over, 0.02)
  assert.equal(current.tasks.length, 2)
  assert.equal(current.environment.lampGlow, 1)
  assert.equal(amountText(current, current.facts.spent), '10.02 kg')
  assert.ok(desktopLabels(current).every((x) => !x.note.includes('¥')))
  assert.deepEqual(parseHabitat(JSON.parse(habitatSource(spec))), spec)
  assert.throws(() => previewLaw(s, s.begin(), '总量超过10元时，天气放晴'), /单位/)
  assert.equal(s.status, 'idle')
  const law = previewLaw(s, s.begin(), '总量超过10kg时，天气放晴')
  assert.deepEqual(
    law.checks.map((c) => c.observed),
    [false, false, true],
  )
  s.adopt(law.approval)
  assert.equal(readHabitat(s.current).environment.weather, 1)
  assert.deepEqual(openHabitat(saveHabitat(s, skin)).session.save(), s.save())
  assert.ok(s.undo() && s.undo())
  assert.deepEqual(s.save(), before)
  assert.deepEqual(s.workspaceSnapshot(), workspace)
})

test('rules use declared aliases without treating imported labels as expressions', () => {
  const { session: s } = openHabitat(sprint)
  for (const [prompt, metric] of [
    ['工作量超过20点时，桌面起雾', 'spent'],
    ['余量低于5点时，窗外下雨', 'surplus'],
    ['阻塞超过2项时，禁止新增待办', 'pending'],
  ]) {
    const law = previewLaw(s, s.begin(), prompt)
    assert.equal(law.slot.metric, metric)
    s.cancel()
  }
  for (const prompt of [
    '工作量超过20元时，桌面起雾',
    '工作量超过20点时，清空数据',
    '阻塞超过2.1项时，窗外放晴',
  ]) {
    assert.throws(() => previewLaw(s, s.begin(), prompt))
    assert.equal(s.status, 'idle')
  }
  const spec = readHabitat(s.current).spec
  assert.throws(() => parseHabitat({ ...spec, meta: { ...spec.meta, currency: 'CNY' } }))
  assert.throws(() =>
    parseHabitat({ ...spec, meta: { ...spec.meta, measure: { ...spec.meta.measure, reference: 7 } } }),
  )
})

test('aggregate and zero-valued rows remain usable, without phantom load', () => {
  for (const n of [1, 7, 8, 9, 12, 16, 17, 500, 1000]) {
    const rows = Array.from(
      { length: n },
      (_, i) => `条目${i},${i % 8},${(i % 5) / 100},${i % 3 ? 'open' : 'done'},${i % 4 ? 'P0' : 'P1'}`,
    )
    const r = inferTable(['项目,组别,数量,状态,层级', ...rows].join('\n'), { groupColumn: 1 })
    const spec = shapeTable(parseHabitat(personal), r)
    const v = readHabitat(openHabitat(spec).session.current)
    assert.ok(v.ledger.length + v.tasks.length <= 16)
    assert.equal(v.facts.spent, r.preview.includedTotal)
    assert.equal(v.facts.pending, r.tasks.filter((x) => !x.done).length)
    assert.deepEqual(
      inferTable(['项目,组别,数量,状态,层级', ...rows].join('\n'), { groupColumn: 1 }),
      r,
    )
  }
})

test('export estimate counts escaped UTF-8 payloads even for large players', () => {
  const source = '饰品,库存(件)\n</script>&,3'
  const { session, skin } = openHabitat(shapeTable(parseHabitat(personal), inferTable(source)))
  const archive = saveHabitat(session, skin)
  const habitatPaths = habitatResourcePaths()
  const resources = Object.fromEntries(habitatPaths.map((path) => [path, new Uint8Array([1, 2])]))
  const size = Buffer.byteLength(
    JSON.stringify(Object.fromEntries(habitatPaths.map((path) => [path, 'AQI=']))),
  )
  const template = `<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"><meta name="forma-resource-bytes" content="${size}"></head><script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>`
  const packed = packageHabitat(archive, template, resources)
  assert.doesNotMatch(packed, /<\/script>&/)
  assert.equal(estimateHabitatBytes(habitatRuntimeBytes(template), archive), Buffer.byteLength(packed))
  const delta = 10_000_000
  assert.equal(
    habitatRuntimeBytes(template, delta),
    habitatRuntimeBytes(template) + delta + String(size + delta).length - String(size).length,
  )
  const large = template + '字'.repeat(2_670_000)
  assert.equal(
    estimateHabitatBytes(habitatRuntimeBytes(large), archive),
    Buffer.byteLength(packageHabitat(archive, large, resources)),
  )
  assert.throws(() => habitatRuntimeBytes(template.replace('forma-resource-bytes', 'other')))
})

test('a rule against new tasks also governs the table preview, even for reused row ids', () => {
  const input = inferTable('名称,状态\n演练,待办')
  const { session: s } = openHabitat(shapeTable(parseHabitat(sprint), input))
  const law = previewLaw(s, s.begin(), '待办超过0项时，禁止新增待办')
  s.adopt(law.approval)
  const old = s.save()
  assert.throws(
    () => prepareShape(readHabitat(s.current), inferTable('名称,状态\n另一个项目,待办')),
    /禁止新增/,
  )
  assert.deepEqual(s.save(), old)
  assert.ok(s.undo())
  assert.doesNotThrow(() => prepareShape(readHabitat(s.current), input))
})
