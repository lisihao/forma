import { strict as assert } from 'node:assert'
import test from 'node:test'
import initial from '../examples/studio/print-5.json'
import revised from '../examples/studio/print-7.json'
import oracle from '../examples/studio-trial/print-oracle.json'
import { SpatialApplication, reviseInput } from '../src/composer/application'
import { StudioSession } from '../src/composer/studio'
import { evaluateExperiment, checkExperiment } from '../src/modeling/experiment-evidence'
import { verifyExperiment } from '../src/modeling/experiment-plan'
import { readInstruments } from '../src/composer/instruments'

// Independently transcribed from the task, not evaluated from either project expression.
const physical = (x: number, y: number, p: number) => ({
  time: 3 * x + 5 * y,
  paper: 2 * x + y,
  score: 4 * x + p * y,
  checks: [3 * x + 5 * y <= 70, 2 * x + y <= 28],
})

test('both declarations agree with the independent oracle and every one of 882 points', () => {
  assert.deepEqual(oracle.grid.ranges, { x: [0, 20, 1], y: [0, 20, 1] })
  for (const [project, answer] of [
    [initial, oracle.cases[0]],
    [revised, oracle.cases[1]],
  ] as const) {
    const app = new SpatialApplication(project)
    assert.equal(app.project.kind, 'experiment')
    if (app.project.kind !== 'experiment') throw Error('expected experiment')
    const plan = app.project.plan.plan
    const p = answer.p
    assert.equal(plan.inputs.doubleScore.value, p)
    assert.equal(app.result?.tested, oracle.grid.tested)
    assert.equal(app.result?.feasible, answer.feasible)
    assert.equal(app.result?.best?.score, answer.best_score)
    assert.ok(checkExperiment(plan, project.examples).ok)
    let count = 0,
      best = -Infinity
    const optima: { x: number; y: number; score: number; time: number; paper: number }[] = []
    for (let x = 0; x <= 20; x++)
      for (let y = 0; y <= 20; y++) {
        const expected = physical(x, y, p),
          actual = evaluateExperiment(plan, { small: x, double: y })
        assert.equal(actual.score, expected.score, `score at ${p},${x},${y}`)
        assert.deepEqual(actual.checks, expected.checks, `constraints at ${p},${x},${y}`)
        assert.equal(actual.feasible, expected.checks.every(Boolean))
        const outputs = readInstruments(plan, { small: x, double: y }, project.instruments)
        assert.equal(outputs[0].value, expected.paper)
        assert.equal(outputs[1].value, expected.time)
        if (actual.feasible) {
          count++
          if (expected.score > best) {
            best = expected.score
            optima.length = 0
          }
          if (expected.score === best)
            optima.push({ x, y, score: best, time: expected.time, paper: expected.paper })
        }
      }
    assert.equal(count, answer.feasible)
    assert.deepEqual(optima, answer.best_points)
    const proof = verifyExperiment(plan, app.result!, ({ small, double }) => {
      const value = physical(small, double, p)
      return { score: value.score, feasible: value.checks.every(Boolean) }
    })
    assert.equal(proof.ok, true)
    assert.equal(proof.oracleChecked, true)
    for (const point of [...oracle.boundary_points, ...oracle.spot_checks]) {
      const result = physical(point.x, point.y, p)
      assert.equal(result.time, point.time)
      assert.equal(result.paper, point.paper)
      assert.equal(result.score, point.scores[String(p) as '5' | '7'])
      if ('feasible' in point) assert.equal(result.checks.every(Boolean), point.feasible)
    }
  }
})

test('preview, cancellation, adoption, independent writes, undo and stale evidence', () => {
  const s = new StudioSession(initial)
  const cancelled = s.propose(s.begin(), { op: 'best' })
  assert.equal(s.shown.reading, 80)
  assert.equal(s.current.reading, 0)
  s.cancel()
  assert.throws(() => s.adopt(cancelled))
  assert.equal(s.current.reading, 0)
  const accepted = s.propose(s.begin(), { op: 'best' })
  s.adopt(accepted)
  assert.equal(s.current.reading, 80)
  assert.throws(() => s.apply({ op: 'set', id: 'i1', fields: { a: 21 } }))
  assert.throws(() => s.apply({ op: 'set', id: 'i3', fields: { c: 1 } }))
  assert.equal(s.current.reading, 80)
  s.apply({ op: 'set', id: 'i1', fields: { a: 9 } })
  assert.equal(s.current.reading, 76)
  s.apply({ op: 'set', id: 'i2', fields: { b: 7 } })
  assert.equal(s.current.reading, 71)
  assert.equal(s.undo(), true)
  assert.equal(s.current.reading, 76)
  assert.equal(s.undo(), true)
  assert.equal(s.current.reading, 80)
  const old = s.propose(s.begin(), { op: 'best' })
  const next = reviseInput(s.current.project, 'doubleScore', 7)
  assert.equal('examples' in next, false)
  const pending = s.preview(s.begin(), next)
  assert.throws(() => s.adopt(old))
  assert.equal(s.shown.result?.tested, 441)
  assert.equal(s.shown.result?.best?.score, 98)
  s.adopt(pending)
  const candidate = s.propose(s.begin(), { op: 'best' })
  assert.equal(s.shown.reading, 98)
  s.adopt(candidate)
  assert.equal(s.current.reading, 98)
  assert.equal(s.undo(), true)
  assert.equal(s.undo(), true)
  assert.equal(s.current.reading, 80)
  assert.equal(
    s.current.project.kind === 'experiment' && s.current.project.plan.plan.inputs.doubleScore.value,
    5,
  )
})
