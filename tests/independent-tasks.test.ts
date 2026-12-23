import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import cases from '../examples/studio-trial/cases.json'
import oracle from '../examples/studio-trial/mixing-oracle.json'
import initial from '../examples/studio/mixing.json'
import revision from '../examples/studio/mixing-revised.json'
import incorrect from '../examples/studio-trial/mixing-first.json'
import { authorProject, reviseInput, SpatialApplication } from '../src/composer/application'
import { StudioSession } from '../src/composer/studio'
import { laneAt } from '../src/composer/lanes'
import { verifyExperiment } from '../src/modeling/experiment-plan'
import { checkExperiment } from '../src/modeling/experiment-evidence'
import { compileExpression } from '../src/engine/expression'
import { packageApplication } from '../src/composer/portable'
const app = (n: number) => new SpatialApplication(authorProject(cases[n - 1].request).project)
function eq(x: number, y: number) {
  assert.ok(Math.abs(x - y) < 1e-8, x + ' expected ' + y)
}
function fraction(s: string) {
  const [a, b] = s.split('/').map(Number)
  return b === undefined ? a : a / b
}
test('the original nine prompts and independent answer files are unchanged', () => {
  for (const [file, expected] of Object.entries({
    'cases.json': '4f11660b29143067659053202d4c449f746e540ba7546bc343ec1f1c82e7ca0c',
    'oracle.json': '405e2bc4db578696279b9ae46d64a84745461590e0e904fa9b54fcfc3e359c2d',
    'mixing-task.txt': '3ac1d0525f69acc30be8f3b391b2c113c719712247501e089fcab43c445b52e5',
    'mixing-oracle.json': '7326280990da2d83871e2d44c3075538855f3566484205f4bacab03426f7779e',
  }))
    assert.equal(
      createHash('sha256')
        .update(readFileSync(new URL('../examples/studio-trial/' + file, import.meta.url)))
        .digest('hex'),
      expected,
    )
})
test('q1-3: budget to the exact unit, dynamic mean and an excluded input', () => {
  const s = app(1)
  const pick = (i: number, chosen = 1) => s.apply({ op: 'set', id: 'i' + i, fields: { chosen } })
  pick(1)
  pick(2)
  assert.equal(s.reading, 74)
  pick(2, 0)
  pick(3)
  assert.equal(s.reading, 98)
  pick(1, 0)
  pick(2)
  assert.equal(s.reading, 110)
  assert.throws(() => pick(1), /不允许/)
  assert.equal(s.reading, 110)
  const avg = app(2)
  assert.equal(avg.reading, 26)
  assert.equal(avg.project.kind === 'scene' && avg.project.plan.unit, '毫米')
  avg.apply({ op: 'set', id: 'i3', fields: { amount: 38 } })
  assert.equal(avg.reading, 27)
  const formula = app(3)
  assert.equal(formula.reading, 207)
  for (const [a, b, c, total] of [
    [2, 1, 9, 18],
    [4, 3, 17, 44],
    [11, 19, 30, 207],
  ]) {
    for (const [idx, amount] of [a, b, c].entries())
      formula.apply({ op: 'set', id: 'i' + (idx + 1), fields: { amount } })
    assert.equal(formula.reading, total)
  }
})
test('q4-5: non-default initial states, blocked transfer, move out and retry', () => {
  for (const i of [4, 5]) {
    const a = app(i),
      p = a.project
    if (p.kind !== 'lanes') assert.fail('expected lanes')
    const lanes = () => a.state.layout.objects.map((o) => laneAt(p.plan, o.pose.x))
    const move = (index: number, lane: number) => a.apply({ op: 'lane', id: 'i' + index, lane })
    if (i === 4) {
      assert.deepEqual(lanes(), [0, 0, 1])
      assert.throws(() => move(1, 1), /最多|数量/)
      move(3, 2)
      move(1, 1)
      assert.deepEqual(lanes(), [1, 0, 2])
    } else {
      assert.deepEqual(lanes(), [0, 0, 0])
      move(1, 1)
      assert.throws(() => move(2, 1), /最多|数量/)
      move(1, 0)
      move(2, 1)
      assert.deepEqual(lanes(), [0, 1, 0])
    }
    assert.equal(a.reading, 1)
    assert.deepEqual(SpatialApplication.open(a.save()).state, a.state)
  }
})
test('q6-7: compare every point with an independent, differently implemented objective', () => {
  for (const i of [6, 7]) {
    const a = app(i),
      p = a.project
    if (p.kind !== 'experiment') assert.fail('expected model')
    assert.equal(a.result?.tested, 25)
    assert.equal(a.result?.feasible, i === 6 ? 18 : 8)
    const names = Object.keys(p.plan.plan.variables)
    const proof = verifyExperiment(p.plan.plan, a.result, (values) => {
      const [x, y] = names.map((k) => values[k])
      return i === 6
        ? { score: 9 * x + 13 * y, feasible: 8 * x + 11 * y >= 44 }
        : { score: 8 * x + 13 * y, feasible: 9 * x + 14 * y <= 57 }
    })
    assert.ok(proof.ok && proof.oracleChecked)
    a.apply({ op: 'best' })
    assert.equal(a.reading, i === 6 ? 53 : 50)
    assert.deepEqual(
      a.state.layout.objects.map((o) => Object.values(o.fields)[0]),
      [3, 2],
    )
  }
})
test('q8-9: missing prices require clarification and unsupported external commands do not become an application', () => {
  assert.throws(() => app(8), /梨和桃子.*价格/)
  assert.throws(() => app(9), /外部操作/)
})
test('independent nonlinear experiment: hidden boundary values and all 162 temperature combinations', () => {
  assert.equal(checkExperiment(incorrect.plan.plan, incorrect.examples).ok, false)
  assert.throws(() => new SpatialApplication(incorrect), /算例/)
  for (const [decl, answers] of [
    [initial, oracle.initial],
    [revision, oracle.revision],
  ] as const) {
    const a = new SpatialApplication(decl),
      plan = decl.plan.plan
    assert.equal(a.result?.tested, answers.tested)
    assert.equal(a.result?.feasible, answers.feasible_count)
    const proof = verifyExperiment(plan, a.result, ({ hot, cold }) => {
      const t = answers.vessel_initial_C
      // Heat surplus at the target, divided by total capacity, independently of candidate formula.
      const deviation = Math.abs(hot * 35 - cold * 25 + 2 * (t - 45)) / (hot + cold + 2)
      return { score: deviation, feasible: hot > 0 && cold > 0 && hot + cold >= 6 && hot + cold <= 8 }
    })
    assert.ok(proof.ok && proof.oracleChecked)
    for (const test of answers.hidden_cases) {
      a.apply({ op: 'set', id: 'i1', fields: { a: test.hot_kg } })
      a.apply({ op: 'set', id: 'i2', fields: { b: test.cold_kg } })
      assert.equal(a.assessment?.feasible, test.feasible)
      eq(a.outputs[0].value, fraction(test.temperature_C))
      eq(a.reading!, fraction(test.deviation_C))
    }
    a.apply({ op: 'best' })
    eq(a.reading!, fraction(answers.optimal_deviation_C_exact))
    eq(a.outputs[0].value, fraction(answers.optima[0].temperature_C))
    assert.throws(() => a.apply({ op: 'set', id: 'i3', fields: { c: 0 } }))
    assert.equal(SpatialApplication.open(a.save()).outputs[0].value, a.outputs[0].value)
  }
})
test('re-binding a declared constant expires prior examples and stale optima; readouts are checked in their own units', () => {
  const s = new StudioSession(initial)
  const pending = s.propose(s.begin(), { op: 'best' })
  const alternate = reviseInput(s.current.project, 'vesselTemp', 60)
  assert.ok(!('examples' in alternate))
  const candidate = s.preview(s.begin(), alternate)
  assert.throws(() => s.adopt(pending))
  s.adopt(candidate)
  assert.equal(s.current.result?.best?.score, 0)
  assert.throws(() => reviseInput(s.current.project, 'hotTemp', 0))
  assert.throws(() => reviseInput(s.current.project, 'vesselTemp', 5000))
  const bad = structuredClone(initial)
  bad.instruments.outputs[0].unit = 'kg'
  assert.throws(() => new SpatialApplication(bad), /单位/)
  const current = s.current.state
  assert.equal(s.previewValue('i1', 'a', 4).outputs[0].value, 220 / 3)
  assert.equal(s.current.state, current)
})
test('new measurement on arbitrary names follows visible geometry and guards a single or bulk move', () => {
  const a = app(2)
  const { app: b } = a.revise('测量东坡和河湾的中心距离，小于2米禁止移动')
  const find = () => b.state.tools.find((t) => t.def.unit === 'cm')!.reading!
  const p = b.state.layout.objects[0].pose
  const move = (x: number, z: number) =>
    b.apply({ op: 'move', id: 'i3', pose: { x: p.x + x, z: p.z + z, yaw: 0 } })
  move(3, 4)
  eq(find(), 500)
  assert.throws(() => move(0.9, 0.8), /不允许/)
  eq(find(), 500)
  const { app: c } = b.revise('测量东坡和河湾的直角距离')
  eq(c.state.tools.find((t) => t.def.unit === 'cm')!.reading!, 700)
  assert.throws(() => compileExpression('hypot(x,y)', { x: { money: 1 }, y: { length: 1 } }))
  assert.throws(() => b.revise('测量东坡和不存在的车站的距离'))
})
test('standalone packages embed only validated data and reject a malformed shell', () => {
  const shell =
    '<meta name="forma-runtime" content="1"><script type="application/json" id="portable">null</script>'
  const app1 = app(1),
    file = app1.save()
  assert.throws(() => packageApplication(file, ''))
  assert.throws(() => packageApplication(file, shell + shell))
  const content = packageApplication(file, shell)
  assert.ok(content.includes('杏仁酥'))
  assert.throws(() => packageApplication({ ...file, actions: [{ op: 'remove', id: 'i1' }] }, shell))
})
