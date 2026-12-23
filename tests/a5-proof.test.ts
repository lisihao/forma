import test from 'node:test'
import assert from 'node:assert/strict'
import { checkReadout, splitExamples } from '../src/spatial/readout-proof'
import { parseTool } from '../src/spatial/program'
import { reviewToolIntent } from '../src/spatial/tool-intent'
import { openScript } from '../src/spatial/script'
import { createSpace } from '../src/spatial/workspace'
import failed from '../examples/readout.json'
import work from '../examples/workcell.json'

const input = splitExamples(failed.prompt + failed.checks)
const check = input.check!
const candidate = failed.candidate
test('the independently supplied checks stay out of the model request', () => {
  assert.equal(input.prompt, failed.prompt)
  assert.equal(reviewToolIntent(input.prompt, parseTool(candidate)).kind, 'unverified')
  const result = checkReadout(candidate, check)
  assert.equal(result.repaired, true)
  assert.equal(result.examined, 24)
  assert.equal(result.tool.value, '(total + 120) / 3')
  assert.equal(candidate.value, 'total / 3 + 120')
  assert.deepEqual(
    result.before.map((r) => r.actual),
    [120, 180, 420],
  )
  assert.deepEqual(
    result.after.map((r) => r.actual),
    [40, 100, 340],
  )
  assert.equal(checkReadout(result.tool, check).repaired, false)
})
test('another event, field, operation, position and unit use the same bounded verifier', () => {
  const parsed = splitExamples(
    '移动部件后，在物件旁显示净边长度。验算：宽度->cm，20->60，40->140，105->400',
  )
  const result = checkReadout(
    { ...candidate, anchor: 'object', event: 'drop', unit: 'cm', value: 'width * 4 - 5' },
    parsed.check,
  )
  assert.equal(result.repaired, true)
  assert.deepEqual(
    result.after.map((r) => r.actual),
    [60, 140, 400],
  )
  assert.throws(
    () =>
      checkReadout(
        { ...candidate, anchor: 'object', event: 'drop', unit: 'cm', value: 'width * 4 - 9' },
        parsed.check,
      ),
    /未找到/,
  )
})
test('invalid evidence cannot grant an effect or override event, anchor, variable or dimensions', () => {
  for (const change of [
    { anchor: 'floor' },
    { when: 'total>0' },
    { event: 'change' },
    { action: 'remember' },
    { unit: 'cm' },
    { value: 'previous +total' },
    { value: 'price + 40' },
    { value: 'total + 40 + total + 0' },
  ]) {
    assert.throws(() => checkReadout({ ...candidate, ...change }, check))
  }
  for (const suffix of [
    '验算：总价→元，0→40',
    '验算：总价→元，0→40，0→40，1→41',
    '验算：单价→元，1→2，2→2，3→2',
    '验算：总价→元，1→9，2→NaN，3→5',
  ]) {
    assert.throws(() => splitExamples(failed.prompt + suffix))
  }
  assert.throws(() => splitExamples(failed.prompt + '并且自动购买' + failed.checks))
  assert.throws(
    () =>
      checkReadout(candidate, {
        ...check,
        examples: [
          [0, 40],
          [180, 100],
          [900, 341],
        ],
      }),
    /未找到/,
  )
  assert.throws(() =>
    checkReadout(candidate, {
      ...check,
      examples: [
        [0, 40],
        [180, 100],
        [900, 340],
        [34, Infinity],
      ],
    }),
  )
})
test('no write on verification or preview; a new basket amount works across undo and reload', () => {
  const scenario = structuredClone(work)
  scenario.changes = scenario.changes.slice(0, 1)
  Object.assign(scenario.definition.catalogue[0], { priceFen: 76500 })
  const world = openScript(scenario)
  const { tool } = checkReadout(candidate, check)
  const before = world.save(),
    ticket = world.preview({ op: 'install', tool })
  assert.deepEqual(world.save(), before)
  world.adopt(ticket)
  world.apply({ op: 'basket', include: true, id: world.state.layout.objects[0].id })
  assert.equal(world.state.tools[0].reading, 295)
  const copy = createSpace(world.definition, world.save())
  assert.equal(copy.state.tools[0].reading, 295)
  assert.ok(world.undo())
  assert.equal(world.state.tools[0].reading, 40)
})
