import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { solveExperiment, verifyExperiment, type ExperimentPlan } from '../src/modeling/experiment-plan'
const load = (file: string): ExperimentPlan =>
  JSON.parse(readFileSync(new URL(`../examples/exploration/${file}.json`, import.meta.url), 'utf8'))

test('three unrelated tasks agree with independently supplied point-by-point oracles', () => {
  const solar = load('solar-storage')
  const s = solveExperiment(solar)
  assert.deepEqual({ ...s.best?.values }, { panels: 3, batteries: 2 })
  assert.equal(s.best?.score, 22)
  assert.equal(
    verifyExperiment(solar, s, (v) => ({
      feasible: v.panels >= 3 && v.batteries >= 2,
      score: 4 * v.panels + 5 * v.batteries,
    })).ok,
    true,
  )
  const box = load('box'),
    b = solveExperiment(box)
  assert.equal(b.best?.score, 9)
  assert.equal(
    verifyExperiment(box, b, (v) => ({ feasible: v.width + v.height <= 6, score: v.width * v.height }))
      .ok,
    true,
  )
  const fall = load('fall-energy'),
    f = solveExperiment(fall)
  assert.equal(f.best?.values.height, 2.5)
  assert.equal(f.best?.score, 50)
  assert.equal(
    verifyExperiment(fall, f, (v) => ({ feasible: v.height <= 2.75, score: 20 * v.height })).ok,
    true,
  )
  assert.equal(
    verifyExperiment(fall, f, (v) => ({ feasible: v.height <= 2.75, score: 21 * v.height })).ok,
    false,
  )
})

test('ties, infeasibility, and tampering', () => {
  const p: ExperimentPlan = {
    variables: { x: { unit: 'm', min: 0, max: 2, step: 1 } },
    inputs: { zero: { unit: '1', value: 0 }, limit: { unit: 'm', value: 1 } },
    objective: { direction: 'min', formula: 'x * zero', unit: 'm' },
    constraints: ['x <= limit'],
  }
  const r = solveExperiment(p)
  assert.equal(r.tested, 3)
  assert.equal(r.feasible, 2)
  assert.equal(verifyExperiment(p, { ...r, best: { values: { x: 1 }, score: 0 } }).ok, true)
  assert.equal(verifyExperiment(p, { ...r, best: { values: { x: 2 }, score: 0 } }).ok, false)
  assert.equal(verifyExperiment(p, { ...r, feasible: 3 }).ok, false)
  assert.equal(verifyExperiment(p, { ...r, best: { values: { x: 0 }, score: 1 } }).ok, false)
  p.constraints = ['x < limit', 'x > limit']
  const no = solveExperiment(p)
  assert.equal(no.status, 'infeasible')
  assert.equal(verifyExperiment(p, no).ok, true)
  assert.equal(verifyExperiment(p, { ...no, status: 'optimal' }).ok, false)
})

test('rejects unsupported models, unit mismatches, numerical faults and resource limits', () => {
  const p = load('fall-energy')
  const copy = () => structuredClone(p)
  let q = copy()
  q.objective.formula = 'mass * gravity * missing'
  assert.throws(() => solveExperiment(q), /量纲/)
  q = copy()
  q.objective.unit = 'm'
  assert.throws(() => solveExperiment(q), /单位/)
  q = copy()
  q.constraints = ['mass <= height']
  assert.throws(() => solveExperiment(q), /单位/)
  q = copy()
  q.constraints = ['height <= 3']
  assert.throws(() => solveExperiment(q), /命名常数/)
  q = copy()
  q.objective.formula = 'mass / height'
  q.objective.unit = 'kg/m'
  assert.throws(() => solveExperiment(q), /零/)
  q = copy()
  q.variables.height.step = 0
  assert.throws(() => solveExperiment(q), /步长/)
  q = copy()
  q.variables.height.max = 100000
  q.variables.height.step = 0.5
  assert.throws(() => solveExperiment(q), /预算/)
  q = copy()
  q.variables.height.step = 0.0000001
  assert.throws(() => solveExperiment(q), /六位/)
  q = copy()
  q.inputs.mass.unit = 'kg+kg'
  assert.throws(() => solveExperiment(q), /单位/)
  q = copy()
  q.constraints = ['height < energyLimit < height']
  assert.throws(() => solveExperiment(q), /比较/)
})

test('decimal endpoint is computed from exact decimal grid and max need not be on grid', () => {
  const p: ExperimentPlan = {
    variables: { x: { unit: 'm', min: 0.1, max: 0.65, step: 0.2 } },
    inputs: {},
    objective: { direction: 'max', formula: 'x', unit: 'm' },
    constraints: [],
  }
  const r = solveExperiment(p)
  assert.equal(r.tested, 3)
  assert.equal(r.best?.values.x, 0.5)
  assert.equal(verifyExperiment(p, r).ok, true)
})
