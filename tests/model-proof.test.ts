import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertModelUnits,
  checkModelExamples,
  inspectModelPoint,
  modelExampleSchema,
  modelProgramSchema,
  type ModelExample,
} from '../src/modeling/model-proof'
import {
  evaluateExperimentPoint,
  solveExperiment,
  type ExperimentPlan,
} from '../src/modeling/experiment-plan'

const plan: ExperimentPlan = {
  variables: {
    x: { unit: 'W', min: 0, max: 4, step: 1 },
    y: { unit: 'W', min: 0, max: 4, step: 1 },
  },
  inputs: {
    gain: { unit: 'lx/W', value: 2 },
    target: { unit: 'lx', value: 6 },
    limit: { unit: 'W', value: 4 },
  },
  objective: { direction: 'min', formula: 'x+y', unit: 'W' },
  constraints: ['x*gain+y*gain>=target', 'x+y<=limit'],
}
const samples: ModelExample[] = [
  {
    values: { x: 1, y: 2 },
    inputs: { gain: 2, target: 6, limit: 4 },
    score: 3,
    checks: [true, true],
    readings: [6, 3],
  },
  {
    values: { x: 2, y: 2 },
    inputs: { gain: 2, target: 10, limit: 4 },
    score: 4,
    checks: [false, true],
    readings: [8, 4],
  },
  {
    values: { x: 3, y: 1 },
    inputs: { gain: 3, target: 9, limit: 3 },
    score: 4,
    checks: [true, false],
    readings: [12, 4],
  },
]

test('model draft and observations enforce strict shapes and finite values', () => {
  assert.ok(
    modelProgramSchema.safeParse({ direction: 'min', objective: 'x+y', constraints: [] }).success,
  )
  for (const raw of [
    { direction: 'minimum', objective: 'x', constraints: [] },
    { direction: 'min', objective: ' ', constraints: [] },
    { direction: 'min', objective: 'x'.repeat(257), constraints: [] },
    { direction: 'min', objective: 'x', constraints: Array(7).fill('x>=y') },
    { direction: 'min', objective: 'x', constraints: [], write: 'external' },
  ])
    assert.equal(modelProgramSchema.safeParse(raw).success, false)
  assert.ok(modelExampleSchema.safeParse(samples[0]).success)
  assert.equal(modelExampleSchema.safeParse({ ...samples[0], score: Infinity }).success, false)
  assert.equal(modelExampleSchema.safeParse({ ...samples[0], secret: 1 }).success, false)
})

test('point exposes both sides of comparisons without changing the legacy result', () => {
  const detailed = inspectModelPoint(plan, samples[0].values)
  assert.deepEqual(detailed, {
    score: 3,
    feasible: true,
    checks: [true, true],
    terms: [
      { left: 6, right: 6, op: '>=' },
      { left: 3, right: 4, op: '<=' },
    ],
  })
  assert.deepEqual(evaluateExperimentPoint(plan, samples[0].values), {
    score: 3,
    feasible: true,
    checks: [true, true],
  })
  assert.throws(() => inspectModelPoint(plan, { x: 0.2, y: 2 }), /网格/)
  assert.throws(() => inspectModelPoint(plan, { x: 1 } as any), /所有决策变量/)
  const best = solveExperiment(plan).best!
  assert.deepEqual({ ...best.values }, { x: 0, y: 3 })
  assert.equal(best.score, 3)
})

test('independent input snapshots expose an incorrect formula and concrete counterexamples', () => {
  const original = structuredClone(plan)
  assert.deepEqual(checkModelExamples(plan, samples), { ok: true, passed: 3, total: 3, failures: [] })
  assert.deepEqual(plan, original)
  const wrong = structuredClone(plan)
  wrong.constraints[0] = 'x*gain>=target'
  const report = checkModelExamples(wrong, samples)
  assert.equal(report.ok, false)
  assert.equal(report.passed, 0)
  assert.deepEqual(
    report.failures.map((row) => row.index),
    [0, 1, 2],
  )
  assert.match(report.failures[0].reason, /预期 true，实际 false/)
  assert.match(report.failures[1].reason, /左侧预期 8，实际 4/)
  const close = structuredClone(samples)
  close[0].readings![0] += 1e-10
  close[0].score += 1e-10
  assert.ok(checkModelExamples(plan, close).ok)
  close[0].score = 1e308
  assert.equal(checkModelExamples(plan, close).ok, false)
})

test('invalid evidence is rejected before comparing outcomes', () => {
  for (const broken of [
    [],
    [samples[0]],
    Array(2),
    [samples[0], samples[0]],
    [samples[0], { ...samples[1], values: { x: 1, y: 1 } }],
    [samples[0], { ...samples[1], inputs: { gain: 2 } }],
    [samples[0], { ...samples[1], checks: [true] }],
    [samples[0], { ...samples[1], readings: [1] }],
    [samples[0], { ...samples[1], inputs: { gain: 2, target: NaN, limit: 4 } }],
    [samples[0], { ...samples[1], inputs: { gain: 2, target: 1e10, limit: 4 } }],
    [samples[0], { ...samples[1], values: { x: 2, y: 2.5 } }],
    [samples[0], { ...samples[1], readings: [Infinity, 4] }],
  ])
    assert.throws(() => checkModelExamples(plan, broken))
  let called = false
  const getter = { ...samples[1] }
  Object.defineProperty(getter, 'score', {
    enumerable: true,
    get() {
      called = true
      return 4
    },
  })
  assert.throws(() => checkModelExamples(plan, [samples[0], getter]), /普通数据/)
  assert.equal(called, false)
  const protoKey = JSON.parse(JSON.stringify(samples[1]).replace('"x":2', '"__proto__":4,"x":2'))
  assert.throws(() => checkModelExamples(plan, [samples[0], protoKey]), /变量字段/)
})

test('declared labels use each constraint dimension and cannot invoke accessors', () => {
  assert.doesNotThrow(() => assertModelUnits(plan, ['lx', 'W']))
  assert.throws(() => assertModelUnits(plan, ['W', 'lx']), /单位不匹配/)
  assert.throws(() => assertModelUnits(plan, ['lx']), /数量/)
  assert.throws(() => assertModelUnits(plan, ['lx', 'W', 'W']), /数量/)
  let called = false
  const units = ['lx', 'W']
  Object.defineProperty(units, '0', {
    enumerable: true,
    get() {
      called = true
      return 'lx'
    },
  })
  assert.throws(() => assertModelUnits(plan, units), /格式/)
  assert.equal(called, false)
  assert.throws(() => assertModelUnits(plan, ['lx', '__proto__']), /单位/)
})

test('each independent snapshot is evaluated even when the current input cannot be evaluated', () => {
  const p: ExperimentPlan = {
    variables: { x: { unit: 'W', min: 0, max: 4, step: 1 } },
    inputs: { divisor: { unit: '1', value: 0 } },
    objective: { direction: 'min', formula: 'x/divisor', unit: 'W' },
    constraints: [],
  }
  assert.throws(() => inspectModelPoint(p, { x: 1 }), /零/)
  assert.doesNotThrow(() => assertModelUnits(p, []))
  assert.deepEqual(
    checkModelExamples(p, [
      { values: { x: 1 }, inputs: { divisor: 1 }, score: 1, checks: [], readings: [] },
      { values: { x: 4 }, inputs: { divisor: 2 }, score: 2, checks: [] },
    ]),
    { ok: true, passed: 2, total: 2, failures: [] },
  )
  assert.equal(p.inputs.divisor.value, 0)
})
