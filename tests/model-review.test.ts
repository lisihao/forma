import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ModelFault,
  createReview,
  calibrate,
  observe,
  predict,
  type Pair,
  type Reading,
} from '../src/modeling'
import { createGallery, originalDemand, meter, type Curve } from '../src/lab/gallery'
const stale = (e: unknown) => e instanceof ModelFault && e.code === 'stale'
test('receipt identity, monotone revisions, adoption recheck and evidence that survives undo', () => {
  let allow = true
  const review = createReview<{ value: number }, number, number, number>({
    initial: { value: 1 },
    dependencies: 2,
    history: 2,
    decide(_w, d, x) {
      return x < 0
        ? { kind: 'blocked', report: 0 }
        : { kind: 'ready', next: { value: d * x }, report: d * x }
    },
    assert(next, d, x) {
      if (!allow || next.value !== d * x) throw Error('recheck failed')
    },
  })
  const before = review.revision
  const first = review.preview(10),
    active = review.preview(11)
  assert.throws(() => review.preview(9, before), stale)
  assert.throws(() => review.adopt(first), stale)
  assert.throws(() => review.adopt({ ...active }), stale)
  if (active.kind === 'ready') active.next.value = 10000
  assert.equal(review.adopt(active).value, 22)
  assert.throws(() => review.adopt(active), stale)
  assert.throws(() => review.adopt(review.preview(-1)), /未通过/)
  const old = review.preview(12)
  review.replaceDependencies(4)
  assert.throws(() => review.adopt(old), stale)
  const another = review.preview(12)
  assert.ok(review.undo())
  assert.equal(review.dependencies, 4)
  assert.equal(review.world.value, 1)
  assert.throws(() => review.adopt(another), stale)
  assert.equal(review.evidence, 'unverified')
  assert.equal(review.canRedo, false)
  assert.throws(() => review.redo(), stale)
  assert.equal(review.world.value, 1)
  review.adopt(review.preview(5.5))
  assert.equal(review.evidence, 'current')
  assert.ok(review.undo())
  allow = false
  assert.throws(() => review.redo(), /recheck failed/)
  assert.equal(review.world.value, 1)
  allow = true
  assert.ok(review.redo())
  const veto = review.preview(21)
  allow = false
  assert.throws(() => review.adopt(veto), /recheck failed/)
  assert.equal(review.world.value, 22)
  allow = true
  assert.throws(() => review.adopt(veto), stale)
  for (const x of [1, 2, 3]) review.adopt(review.preview(x))
  assert.equal(review.world.value, 12)
  assert.ok(review.undo())
  assert.ok(review.undo())
  assert.equal(review.undo(), false)
  review.adopt(review.preview(8))
  assert.equal(review.canRedo, false)
})
test('measurements distinguish equal endpoints, midpoint impostors and true superposition', () => {
  const rig = (curve: Curve) => ({ revision: 1, curve, cost: [12, 8] as Pair, offsets: [0, 0] as Pair })
  const run = (curve: Curve) => observe(1, 'virtual', (p) => meter(rig(curve), p))
  const { readings, result: linear } = run('linear')
  assert.equal(linear.kind, 'supported')
  if (linear.kind === 'supported') assert.deepEqual(predict(linear.fit, [0.5, 0.5]), [270, 220])
  assert.deepEqual(calibrate(1, readings.slice(0, 3)), {
    kind: 'missing',
    next: [0.5, 0],
    purpose: '区分第一路的线性与平方响应',
    revision: 1,
    samples: 3,
  })
  for (const c of ['square', 'mixed'] as const) {
    const { result } = run(c)
    assert.equal(result.kind, 'rejected')
    if (result.kind === 'rejected') {
      assert.equal(result.maxError, c === 'square' ? 100 : 10)
      assert.deepEqual(result.at, c === 'square' ? [0.5, 0] : [1, 0.5])
    }
  }
  assert.throws(() => calibrate(2, readings), stale)
  assert.throws(() => calibrate(1, [...readings, readings[0]]))
  for (const value of [[NaN, 2], [-1, 0], [1], [0, 0, 0]])
    assert.throws(() => calibrate(1, [{ ...readings[0], value } as Reading]))
})
test('a changed light invalidates pending writes, and changing costs never reuses a fixed optimum', () => {
  const app = createGallery(),
    demand = originalDemand()
  const a = app.preview(demand)
  if (a.kind !== 'ready') assert.fail()
  app.adopt(a)
  const pre = app.world
  const old = app.preview(demand)
  app.change({ offsets: [1, 0] })
  assert.throws(() => app.adopt(old), stale)
  assert.throws(() => app.preview(demand), /重新测量/)
  const now = meter(app.context.rig, app.world.controls)
  assert.ok(Math.abs(now[0] - 190.9090909) < 0.0001)
  assert.ok(Math.abs(now[1] - 232.7272727) < 0.0001)
  assert.equal(app.remeasure().kind, 'supported')
  const b = app.preview(demand)
  if (b.report.kind !== 'optimal') assert.fail()
  assert.deepEqual(b.report.controls, [1, 0.8])
  assert.equal(b.report.method, 'vertices')
  assert.equal(b.report.cost, 18.4)
  app.adopt(b)
  assert.equal(app.undo(), true)
  assert.deepEqual(app.world, pre)
  assert.equal(app.context.rig.revision, 1)
  assert.equal(app.evidence, 'stale')
  assert.ok(app.redo())
  assert.equal(app.evidence, 'current')
  for (const curve of ['mixed', 'square'] as const) {
    app.change({ curve })
    assert.equal(app.remeasure().kind, 'rejected')
    assert.throws(() => app.preview(demand))
  }
  app.change({ curve: 'linear', offsets: [0, 0] })
  app.remeasure()
  const fixed = app.preview(demand)
  assert.equal(fixed.report.method, 'program')
  app.change({ cost: [70, 8] })
  assert.throws(() => app.adopt(fixed), stale)
  const costly = app.preview(demand)
  if (costly.report.kind !== 'optimal') assert.fail()
  assert.equal(costly.report.method, 'vertices')
  assert.deepEqual(costly.report.controls, [0.45, 1])
  const impossible = app.preview({ ...demand, targets: [521, 260] })
  if (impossible.report.kind !== 'infeasible') assert.fail()
  assert.deepEqual(impossible.report.shortfall, [1, 0])
  assert.throws(() => app.adopt(impossible))
})
test('continuous, discrete, and stale edit sequences remain independent of the author', () => {
  const app = createGallery()
  for (let i = 0; i < 20; i++) {
    const q = originalDemand(),
      trial = app.preview({ ...q, targets: [240 + i, 270 - i] })
    app.adopt(trial)
    assert.throws(() => app.adopt(trial), stale)
    assert.ok(app.undo())
    assert.ok(app.redo())
  }
  const result = app.preview({ ...originalDemand(), reserve: [5, 5], steps: 100 }).report
  if (result.kind !== 'optimal') assert.fail()
  assert.deepEqual(result.controls, [0.56, 0.63])
  assert.ok(Math.abs(result.cost - 11.76) < 1e-7)
  assert.equal(app.model.uses, 20)
})

test('model alternatives distinguish useful measurements from indistinguishable observations', async () => {
  const { chooseProbe } = await import('../src/modeling')
  const models = [
    { name: 'linear', formula: '20+400*x' },
    { name: 'quadratic', formula: '20+400*x*x' },
  ]
  assert.equal(chooseProbe(models, [{ x: 0 }, { x: 1 }], 0).kind, 'indistinguishable')
  assert.equal(chooseProbe(models, [{ x: 0.5 }], 50).kind, 'indistinguishable')
  const selected = chooseProbe(
    models,
    [{ x: 0.05 }, { x: 0.4 }, { x: 0.5 }, { x: 0.55 }, { x: 0.9 }],
    0.5,
  )
  if (selected.kind !== 'request') assert.fail()
  assert.deepEqual(selected.at, { x: 0.5 })
  assert.deepEqual(selected.predictions, [220, 120])
  assert.equal(selected.gap, 99)
  let calls = 0
  assert.throws(
    () =>
      observe(
        1,
        'observed',
        (at) => {
          calls++
          return at
        },
        1e-5,
        () => [2, 3],
      ),
    /补测请求/,
  )
  assert.equal(calls, 3)
  const other = observe(
    1,
    'observed',
    (at) => at,
    1e-5,
    () => [0.7, 0.4],
  )
  assert.equal(other.readings.length, 9)
  assert.equal(other.result.kind, 'supported')
})
test('a gesture commits one calculator edit and a model change cannot recover invalid history', async () => {
  const { calculator } = await import('../src/lab/calculator')
  const { clockProblem, clockCard, pendulumInputs } = await import('../src/modeling')
  const calc = calculator(clockProblem, clockCard, pendulumInputs(120, 60))
  for (let i = 0; i < 10; i++) calc.apply(pendulumInputs(100 + i, 32), true)
  assert.equal(calc.canUndo, false)
  calc.commit()
  calc.undo()
  assert.equal(calc.state.bpm, 120)
  assert.equal(calc.canUndo, false)
  const bad = structuredClone(clockCard)
  bad.program.outputs.length += '+(bpm==109)*.05'
  calc.install(bad)
  assert.throws(() => calc.redo(), /偏差/)
  assert.equal(calc.state.bpm, 120)
})

test('an old successful lighting write cannot be replayed against different evidence', () => {
  for (const change of [
    (g: ReturnType<typeof createGallery>) => g.change({ offsets: [1, 1] }),
    (g: ReturnType<typeof createGallery>) => g.change({ cost: [80, 8] }),
    (g: ReturnType<typeof createGallery>) => g.install(g.model.card),
    (g: ReturnType<typeof createGallery>) => g.remeasure(),
  ]) {
    const g = createGallery()
    g.adopt(g.preview(originalDemand()))
    change(g)
    assert.equal(g.undo(), true)
    const before = g.world
    assert.throws(() => g.redo(), stale)
    assert.equal(g.canRedo, false)
    assert.deepEqual(g.world, before)
  }
})
