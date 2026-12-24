import { test } from 'node:test'
import assert from 'node:assert/strict'
import fixture from '../examples/optics/studio.json'
import { compileRoomKit } from '../src/composer/room-kit'
import { StudioSession } from '../src/composer/studio'
import { SpatialApplication } from '../src/composer/application'
import {
  comparisonRequest,
  discoverModel,
  readModelFrame,
  type SpatialModel,
} from '../src/composer/spatial-model'
import { goalOptions, goalRequest } from '../src/composer/goal-choice'

function model(s: StudioSession): SpatialModel {
  const project = s.current.project
  if (project.kind !== 'script' || !project.model) throw Error('no model')
  return project.model
}
function session(kit: unknown = structuredClone(fixture), install = true) {
  const s = new StudioSession(compileRoomKit(kit).project)
  if (install) s.adopt(s.installModel(s.begin(), discoverModel(model(s), s.current).program))
  return s
}
const frame = (s: StudioSession) => readModelFrame(model(s), s.current)

test('comparison requires an installed authorized program and an offered id', () => {
  const uninstalled = session(undefined, false)
  const initial = uninstalled.save()
  assert.throws(() => uninstalled.compareGoal(uninstalled.begin(), 'c1'))
  assert.deepEqual(uninstalled.save(), initial)
  assert.throws(() => comparisonRequest(model(uninstalled), uninstalled.current, '换个目标'))
  const disabled = structuredClone(fixture) as any
  delete disabled.model.goal.compare
  const s = session(disabled)
  const before = s.save()
  assert.throws(() => s.compareGoal(s.begin(), 'c1'))
  assert.deepEqual(s.save(), before)
  const enabled = session()
  const snapshot = enabled.save()
  for (const id of ['c4', 'peak', '', 'original']) {
    assert.throws(() => enabled.compareGoal(enabled.begin(), id, 'model'))
    assert.deepEqual(enabled.save(), snapshot)
  }
})

test('model choice is preview only, requires explicit confirmation and expires on a newer turn', () => {
  const s = session()
  const before = s.save()
  const approval = s.compareGoal(s.begin(), 'c1', 'model')
  assert.equal(approval.pending.length, 1)
  assert.equal(approval.pending[0].field, 'model.comparison')
  assert.equal(approval.pending[0].value, 'peak')
  assert.equal(model(s).comparison, undefined)
  assert.equal(s.shown.project.kind, 'script')
  if (s.shown.project.kind === 'script') assert.equal(s.shown.project.model?.comparison, 'peak')
  assert.throws(() => s.adopt(approval))
  assert.deepEqual(s.save(), before)
  assert.throws(() => s.adopt({ ...approval }, true))
  assert.deepEqual(s.save(), before)
  s.begin()
  assert.throws(() => s.adopt(approval, true))
  assert.deepEqual(s.save(), before)
  const fresh = s.compareGoal(s.begin(), 'c1', 'model')
  s.adopt(fresh, true)
  assert.equal(model(s).comparison, 'peak')
})

test('peak objective checks every point independently, preserves source evidence and supports undo, redo and replay', () => {
  const s = session()
  const original = structuredClone(model(s))
  const sum = s.solveModel(s.begin())
  assert.equal(sum.report.result.best?.score, 100)
  const sumValues = sum.report.result.best!.values
  s.cancel()
  s.adopt(s.compareGoal(s.begin(), 'c1', 'model'), true)
  assert.deepEqual(model(s).program, original.program)
  assert.deepEqual(model(s).examples, original.examples)
  assert.deepEqual(model(s).calibration, original.calibration)
  assert.equal(frame(s).formula, 'max(a,b)')
  const inputs = frame(s).inputs
  let best = Infinity
  const bestPairs: string[] = []
  for (let a = 0; a <= 80; a += 5)
    for (let b = 0; b <= 80; b += 5) {
      if (
        (inputs.k.value * a) / inputs.u.value ** 2 + (inputs.k.value * b) / inputs.v.value ** 2 <
        inputs.t.value
      )
        continue
      const score = Math.max(a, b)
      if (score < best) {
        best = score
        bestPairs.length = 0
      }
      if (score === best) bestPairs.push(`${a},${b}`)
    }
  const seen = new Set<string>()
  const peak = s.solveModel(s.begin(), (v, i) => {
    seen.add(`${v.a},${v.b}`)
    return {
      feasible: (i.k * v.a) / i.u ** 2 + (i.k * v.b) / i.v ** 2 >= i.t,
      score: Math.max(v.a, v.b),
    }
  })
  assert.equal(peak.report.result.tested, 289)
  assert.equal(seen.size, 289)
  assert.equal(peak.report.verification.oracleChecked, true)
  assert.equal(peak.report.result.best?.score, best)
  const chosen = peak.report.result.best!.values
  assert.ok(bestPairs.includes(`${chosen.a},${chosen.b}`))
  assert.notDeepEqual(chosen, sumValues)
  assert.ok(peak.approval)
  s.adopt(peak.approval)
  assert.equal(frame(s).current?.score, best)
  assert.ok(s.undo())
  assert.equal(model(s).comparison, 'peak')
  assert.ok(s.undo())
  assert.equal(model(s).comparison, undefined)
  assert.ok(s.redo())
  assert.equal(model(s).comparison, 'peak')
  assert.ok(s.redo())
  const reopened = StudioSession.reopen(JSON.parse(JSON.stringify(s.save())))
  assert.equal(model(reopened).comparison, 'peak')
  assert.deepEqual(model(reopened).program, original.program)
  assert.deepEqual(model(reopened).examples, original.examples)
  assert.equal(frame(reopened).current?.score, best)
  const tampered = structuredClone(reopened.save()) as any
  tampered.project.model.examples[1].score += 1
  assert.throws(() => SpatialApplication.open(tampered), /样例/)
  const badFormula = structuredClone(reopened.save()) as any
  badFormula.project.model.program.objective = 'a+b+5'
  assert.throws(() => SpatialApplication.open(badFormula))
  reopened.adopt(reopened.compareGoal(reopened.begin(), 'original'))
  assert.equal(model(reopened).comparison, undefined)
  assert.equal(frame(reopened).formula, original.program!.objective)
  assert.deepEqual(model(reopened).program, original.program)
})

test('three controls use generic aggregates with matching dimensions; selection request exposes only menu and prompt', () => {
  const kit = structuredClone(fixture) as any
  const third = structuredClone(kit.objects[2])
  third.key = 'thirdLight'
  third.name = '轮廓灯'
  third.pose = { x: 4, z: 4, yaw: 0 }
  third.fields.power = 10
  kit.objects.push(third)
  kit.model.variables.c = { key: 'thirdLight', field: 'power', label: '轮廓灯功率', step: 5 }
  for (const list of [kit.model.examples, kit.model.calibration])
    list.forEach((row: any, i: number) => {
      row.values.c = i * 5
      row.score += row.values.c
    })
  kit.model.program = { direction: 'min', objective: 'a+b+c', constraints: ['a*k/u/u+b*k/v/v>=t'] }
  const s = session(kit, false)
  const request = comparisonRequest(model(s), s.current, '让最大功率更小')
  assert.deepEqual(Object.keys(request).sort(), ['mode', 'options', 'prompt'])
  assert.equal(request.mode, 'choose')
  assert.equal(request.prompt, '让最大功率更小')
  assert.deepEqual(
    request.options.map((o) => o.id),
    ['c0', 'c1', 'c2', 'c3'],
  )
  for (const option of request.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'label'])
  const controls = frame(s).controls
  const options = goalOptions(controls, 'W')
  assert.deepEqual(
    options.map((o) => o.formula),
    ['a+b+c', 'max(a,b,c)', 'min(a,b,c)', 'max(a,b,c)-min(a,b,c)'],
  )
  assert.deepEqual(
    options.map((o) => o.reference({ a: 4, b: 9, c: 6 })),
    [19, 9, 4, 5],
  )
  assert.deepEqual(
    goalOptions({ a: { label: 'A', unit: 'W' }, b: { label: 'B', unit: 'kg' } }, 'W'),
    [],
  )
  assert.throws(() =>
    goalRequest({ a: { label: 'A', unit: 'W' }, b: { label: 'B', unit: 'kg' } }, 'W', '比较'),
  )
  s.adopt(s.compareGoal(s.begin(), 'c3'))
  assert.equal(frame(s).formula, 'max(a,b,c)-min(a,b,c)')
  const result = s.solveModel(s.begin(), (v, i) => ({
    feasible: (i.k * v.a) / i.u ** 2 + (i.k * v.b) / i.v ** 2 >= i.t,
    score: Math.max(v.a, v.b, v.c) - Math.min(v.a, v.b, v.c),
  }))
  assert.equal(result.report.result.tested, 17 ** 3)
  assert.equal(result.report.verification.oracleChecked, true)
})
