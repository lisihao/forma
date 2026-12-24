import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeExperimentRelations, type ExperimentPlan } from '../src/modeling/experiment-plan'

const plan = (): ExperimentPlan => ({
  variables: {
    x: { min: 0, max: 2, step: 1, unit: '1' },
    y: { min: 0, max: 2, step: 1, unit: '1' },
  },
  inputs: {
    alpha: { value: 1, unit: '1' },
    floorLimit: { value: 1, unit: '1' },
    ceiling: { value: 2, unit: '1' },
    extra: { value: 0, unit: '1' },
  },
  objective: { direction: 'min', unit: '1', formula: 'max((x + alpha), abs(y)) + x' },
  constraints: [' min(x, y)  >=  (floorLimit + extra)  ', 'x + y <= ceiling'],
})

test('compiled symbols exclude functions and are deduplicated, retaining right-side source', () => {
  assert.deepEqual(describeExperimentRelations(plan()), {
    objectiveNames: ['x', 'alpha', 'y'],
    constraints: [
      { op: '>=', right: '(floorLimit + extra)' },
      { op: '<=', right: 'ceiling' },
    ],
  })
})

test('returned metadata is isolated from the plan and future reads', () => {
  const p = plan()
  const original = structuredClone(p)
  const metadata = describeExperimentRelations(p)
  metadata.objectiveNames.push('injected')
  metadata.constraints[0].right = 'evil'
  metadata.constraints.push({ op: '==', right: 'other' })
  assert.deepEqual(p, original)
  assert.deepEqual(describeExperimentRelations(p), describeExperimentRelations(original))
})

test('all existing parse, dimensions and plan limits still apply', () => {
  const invalid = plan()
  invalid.objective.formula = 'x + missing'
  assert.throws(() => describeExperimentRelations(invalid), /量纲/)
  const mismatch = plan()
  mismatch.inputs.ceiling.unit = 'W'
  assert.throws(() => describeExperimentRelations(mismatch), /量纲|单位/)
  const invalidConstraint = plan()
  invalidConstraint.constraints = ['x <= ceiling <= alpha']
  assert.throws(() => describeExperimentRelations(invalidConstraint), /单个比较/)
  const invalidCode = plan()
  invalidCode.objective.formula = 'x + globalThis.value'
  assert.throws(() => describeExperimentRelations(invalidCode))
  const invalidBudget = plan()
  invalidBudget.variables.x.max = 100_000
  assert.throws(() => describeExperimentRelations(invalidBudget), /预算/)
})

test('symbol names indicate syntax, not mathematical sensitivity', () => {
  const p = plan()
  p.objective.formula = '(x - x) + y * extra'
  assert.deepEqual(describeExperimentRelations(p).objectiveNames, ['x', 'y', 'extra'])
})
