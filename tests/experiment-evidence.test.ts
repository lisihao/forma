import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkExperiment, evaluateExperiment } from '../src/modeling/experiment-evidence'
import { solveExperiment, type ExperimentPlan } from '../src/modeling/experiment-plan'
const make = (): ExperimentPlan => ({
  variables: { x: { unit: 'm', min: 0, max: 2, step: 0.5 } },
  inputs: { scale: { unit: '1', value: 2 }, cap: { unit: 'm', value: 1 } },
  objective: { direction: 'max', formula: 'x * scale', unit: 'm' },
  constraints: ['x <= cap', 'x >= cap'],
})

test('point evaluation exposes each constraint and checks the grid', () => {
  assert.deepEqual(evaluateExperiment(make(), { x: 1 }), {
    score: 2,
    feasible: true,
    checks: [true, true],
  })
  assert.deepEqual(evaluateExperiment(make(), { x: 0.5 }), {
    score: 1,
    feasible: false,
    checks: [true, false],
  })
  assert.throws(() => evaluateExperiment(make(), { x: 0.3 }), /网格/)
  assert.throws(() => evaluateExperiment(make(), { x: 2.5 }), /网格/)
  assert.throws(() => evaluateExperiment(make(), { x: 1, y: 2 }), /恰好/)
})
test('independent examples reveal an incorrect formula and accept a correction', () => {
  const p = make()
  const examples = [
    { values: { x: 0.5 }, score: 1, feasible: false },
    { values: { x: 1 }, score: 2, feasible: true },
  ]
  p.objective.formula = 'x'
  const bad = checkExperiment(p, examples)
  assert.equal(bad.ok, false)
  assert.equal(bad.failed, 2)
  assert.deepEqual(bad.examples[0].differences, ['score'])
  p.objective.formula = 'x * scale'
  assert.equal(checkExperiment(p, examples).ok, true)
  assert.throws(() => checkExperiment(p, examples.slice(0, 1)), /2 至 16/)
  assert.throws(() => checkExperiment(p, [{ ...examples[0], extra: true }, examples[1]]), /格式/)
  assert.throws(() => checkExperiment(p, [{ ...examples[0], score: NaN }, examples[1]]), /格式/)
})
test('getters and sparse arrays are rejected without invoking getters', () => {
  const p = make()
  let calls = 0
  Object.defineProperty(p.inputs.scale, 'value', {
    enumerable: true,
    get() {
      calls++
      return 2
    },
  })
  assert.throws(() => solveExperiment(p), /数据字段/)
  assert.equal(calls, 0)
  const values = Object.defineProperty({}, 'x', {
    enumerable: true,
    get() {
      calls++
      return 1
    },
  })
  assert.throws(() => evaluateExperiment(make(), values), /数据字段/)
  assert.equal(calls, 0)
  const list = Array(2)
  list[1] = { values: { x: 1 }, score: 2, feasible: true }
  assert.throws(() => checkExperiment(make(), list), /空项/)
})
test('decimal arithmetic at uncertain comparisons fails closed', () => {
  const p: ExperimentPlan = {
    variables: { x: { unit: 'm', min: 0.1, max: 0.1, step: 0.1 } },
    inputs: { add: { unit: 'm', value: 0.2 }, target: { unit: 'm', value: 0.3 } },
    objective: { direction: 'min', formula: 'x', unit: 'm' },
    constraints: ['x + add == target'],
  }
  assert.throws(() => solveExperiment(p), /不确定/)
  assert.throws(() => evaluateExperiment(p, { x: 0.1 }), /不确定/)
})
test('large exact grid endpoints and bounded cost', () => {
  const p = make()
  p.variables.x = { unit: 'm', min: 999999999, max: 1000000000, step: 0.00001 }
  p.constraints = []
  assert.throws(() => solveExperiment(p), /预算/)
  p.variables.x = { unit: 'm', min: 999999999.999998, max: 1000000000, step: 0.000001 }
  assert.equal(solveExperiment(p).tested, 3)
  assert.equal(evaluateExperiment(p, { x: 1000000000 }).score, 2000000000)
})
