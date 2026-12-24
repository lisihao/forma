import { test } from 'node:test'
import assert from 'node:assert/strict'
import fixture from '../examples/optics/studio.json'
import { compileRoomKit } from '../src/composer/room-kit'
import { StudioSession } from '../src/composer/studio'
import { SpatialApplication } from '../src/composer/application'
import {
  discoverModel,
  modelRequest,
  objectiveRequest,
  readModelFrame,
  readSpatialModel,
  type SpatialModel,
} from '../src/composer/spatial-model'

function modelOf(s: StudioSession): SpatialModel {
  const p = s.current.project
  if (p.kind !== 'script' || !p.model) throw Error('fixture has no model')
  return p.model
}
function unprogrammed() {
  return new StudioSession(compileRoomKit(structuredClone(fixture)).project)
}
function installed() {
  const s = unprogrammed()
  const found = discoverModel(modelOf(s), s.current)
  assert.ok(found.examined > 0)
  const approval = s.installModel(s.begin(), found.program)
  s.adopt(approval)
  return { s, found }
}
const inspect = (s: StudioSession) => readModelFrame(modelOf(s), s.current)

test('room recipe binds observed geometry and discovery proposes a verified program before adoption', () => {
  const s = unprogrammed()
  assert.equal(s.current.project.kind, 'script')
  assert.equal(s.current.state.layout.objects.length, 3)
  const before = s.save()
  const frame = inspect(s)
  assert.deepEqual(frame.values, { a: 30, b: 15 })
  assert.ok(frame.inputs.u.value > 0 && frame.inputs.v.value > 0)
  assert.equal(frame.current, undefined)
  const found = discoverModel(modelOf(s), s.current)
  assert.ok(found.examined > 0)
  const approval = s.installModel(s.begin(), found.program)
  assert.deepEqual(s.save(), before)
  assert.equal(s.status, 'preview')
  assert.equal(modelOf(s).program, undefined)
  assert.equal(s.shown.project.kind, 'script')
  if (s.shown.project.kind === 'script') assert.deepEqual(s.shown.project.model?.program, found.program)
  s.adopt(approval)
  assert.deepEqual(modelOf(s).program, found.program)
  assert.deepEqual(
    s.current.state,
    before.project.kind === 'script' ? SpatialApplication.open(before).state : null,
  )
})

test('independent reverse oracle checks every grid point and one atomic tune can be undone and reopened', () => {
  const { s } = installed()
  const before = structuredClone(s.current.state)
  let visited = 0
  const outcome = s.solveModel(s.begin(), (values, inputs) => {
    visited++
    const light =
      (inputs.k * values.a) / (inputs.u * inputs.u) + (inputs.k * values.b) / (inputs.v * inputs.v)
    return { feasible: light >= inputs.t, score: values.a + values.b }
  })
  assert.equal(outcome.report.verification.oracleChecked, true)
  assert.equal(outcome.report.verification.ok, true)
  assert.equal(outcome.report.result.tested, 289)
  assert.equal(visited, 289)
  assert.equal(outcome.report.result.status, 'optimal')
  assert.equal(outcome.report.result.best?.score, 100)
  assert.ok(outcome.approval)
  assert.deepEqual(s.current.state, before)
  assert.ok(inspect(s).current && !inspect(s).current!.feasible)
  s.adopt(outcome.approval)
  const after = structuredClone(s.current.state)
  assert.equal(inspect(s).current?.feasible, true)
  assert.equal(inspect(s).current?.score, 100)
  assert.equal(s.save().actions.at(-1)?.op, 'tune')
  assert.ok(s.undo())
  assert.deepEqual(s.current.state, before)
  assert.ok(s.redo())
  assert.deepEqual(s.current.state, after)
  const reopened = StudioSession.reopen(JSON.parse(JSON.stringify(s.save())))
  assert.deepEqual(reopened.current.state, after)
  assert.deepEqual(inspect(reopened).current, inspect(s).current)
})

test('a cancelled proposal and an old request cannot be adopted after the world changes', () => {
  const { s } = installed()
  const turn = s.begin()
  const { approval } = s.solveModel(turn)
  assert.ok(approval)
  s.cancel()
  s.apply({ op: 'move', id: 'i2', pose: { x: 1.8, z: 2.6, yaw: -2.33 } })
  assert.throws(() => s.adopt(approval), /失效|过期/)
  assert.throws(() => s.solveModel(turn), /过期/)
  const newTurn = s.begin()
  s.apply({ op: 'set', id: 'i2', fields: { power: 25 } })
  assert.throws(() => s.solveModel(newTurn), /过期/)
})

test('moving an object remeasures the geometry and changes the optimum', () => {
  const { s } = installed()
  const original = s.solveModel(s.begin())
  assert.equal(original.report.result.best?.score, 100)
  const distance = original.report.inputs.u.value
  s.cancel()
  s.apply({ op: 'move', id: 'i2', pose: { x: 1.8, z: 2.6, yaw: -2.33 } })
  const moved = s.solveModel(s.begin())
  assert.ok(moved.report.inputs.u.value < distance)
  assert.equal(moved.report.result.best?.score, 65)
  assert.ok(moved.approval)
  s.adopt(moved.approval)
  assert.equal(inspect(s).current?.score, 65)
})

test('a higher target invalidates the old solution and an infeasible grid makes no proposal', () => {
  const { s } = installed()
  const old = s.solveModel(s.begin())
  assert.ok(old.approval)
  s.cancel()
  s.apply({ op: 'setState', name: 'target', value: 1500 })
  assert.throws(() => s.adopt(old.approval!), /失效|过期/)
  const before = s.save()
  const result = s.solveModel(s.begin())
  assert.equal(result.report.result.status, 'infeasible')
  assert.equal(result.approval, undefined)
  assert.equal(s.status, 'idle')
  assert.deepEqual(s.save(), before)
})

test('model requests expose symbols and natural language, never examples or observed values', () => {
  const s = unprogrammed()
  const model = modelOf(s)
  const request = modelRequest(model, s.current, '请最小化两个功率之和')
  assert.deepEqual(Object.keys(request).sort(), [
    'inputs',
    'mode',
    'objectiveUnit',
    'prompt',
    'variables',
  ])
  assert.equal(request.mode, 'optimize')
  for (const entry of [...request.variables, ...request.inputs])
    assert.deepEqual(Object.keys(entry).sort(), ['label', 'name', 'unit'])
  assert.deepEqual(
    request.variables.map((v) => v.name),
    ['a', 'b'],
  )
  assert.deepEqual(
    request.inputs.map((v) => v.name),
    ['k', 'u', 'v', 't'],
  )
  assert.ok(!JSON.stringify(request).includes('readings'))
  assert.ok(!JSON.stringify(request).includes('checks'))
  const objective = objectiveRequest(model, s.current, '主灯功率加辅灯功率')
  assert.deepEqual(
    objective.variables.map((v) => v.name),
    ['a', 'b'],
  )
  assert.deepEqual(Object.keys(objective).sort(), ['mode', 'prompt', 'variables'])
  // The proposal is forbidden even if the extra input cancels out numerically.
  assert.throws(() => discoverModel(model, s.current, 'a+b+(u-u)*a/u'), /未授权/)
  const valid = discoverModel(model, s.current).program
  assert.throws(() => s.installModel(s.begin(), { ...valid, objective: 'a+b+(u-u)*a/u' }), /未授权/)
  assert.throws(
    () => s.installModel(s.begin(), { ...valid, constraints: ['a*k/u/u+b*k/v/v>=t+t-t'] }),
    /参照量/,
  )
})

test('discovery cannot fit against held-out review data or install a falsely proposed objective', () => {
  const original = unprogrammed()
  const expected = discoverModel(modelOf(original), original.current)
  const edited = structuredClone(fixture) as any
  edited.model.examples[1].score += 1
  const s = new StudioSession(compileRoomKit(edited).project)
  const candidate = discoverModel(modelOf(s), s.current)
  assert.deepEqual(candidate, expected)
  const initial = s.save()
  assert.throws(() => s.installModel(s.begin(), candidate.program), /独立样例/)
  assert.equal(s.status, 'idle')
  assert.deepEqual(s.save(), initial)
  const bad = discoverModel(modelOf(original), original.current, 'a')
  assert.throws(() => original.installModel(original.begin(), bad.program), /独立样例/)
  assert.equal(modelOf(original).program, undefined)
})

test('rejects evidence leakage, hallucinated fields and untrusted archive mutation', () => {
  const kit = structuredClone(fixture)
  const leaked = structuredClone(kit) as any
  leaked.model.calibration[0] = structuredClone(leaked.model.examples[0])
  assert.throws(() => compileRoomKit(leaked), /重合|重复/)
  const altered = structuredClone(kit) as any
  altered.model.variables.a.field = 'unapproved'
  assert.throws(() => compileRoomKit(altered), /字段/)
  const { s } = installed()
  const before = s.save()
  assert.throws(() => s.apply({ op: 'tune', values: { a: 20, b: 10, stolen: 1 } }), /全部|调节/)
  assert.throws(() =>
    s.installModel(s.begin(), {
      direction: 'min',
      objective: 'a+b',
      constraints: ['a*k/u/u+b*k/v/v>=t'],
      execute: 'network',
    }),
  )
  assert.deepEqual(s.save(), before)
  const archive = structuredClone(before) as any
  archive.project.model.program.objective = 'a+b+stolen'
  assert.throws(() => SpatialApplication.open(archive))
  assert.deepEqual(s.save(), before)
})

test('raw recipes and saved projects cannot hide prototype-key or accessor pollution in model evidence', () => {
  for (const path of ['inputs', 'variables', 'example-values', 'example-inputs'] as const) {
    const polluted = structuredClone(fixture) as any
    const target =
      path === 'inputs'
        ? polluted.model.inputs
        : path === 'variables'
          ? polluted.model.variables
          : path === 'example-values'
            ? polluted.model.examples[0].values
            : polluted.model.examples[0].inputs
    Object.defineProperty(target, '__proto__', { value: { wrong: true }, enumerable: true })
    assert.throws(() => compileRoomKit(polluted), path)
  }
  const raw = JSON.parse(JSON.stringify(compileRoomKit(fixture).project))
  Object.defineProperty(raw.model.examples[0].values, '__proto__', { value: 123, enumerable: true })
  assert.throws(() => new StudioSession(raw))
  const accessor = structuredClone(fixture) as any
  let ran = false
  Object.defineProperty(accessor.model.examples[0].values, 'a', {
    get() {
      ran = true
      return 0
    },
    enumerable: true,
  })
  assert.throws(() => compileRoomKit(accessor))
  assert.equal(ran, false, 'reject accessors without invoking them')
  const s = unprogrammed()
  let accessed = false
  const program = { direction: 'min', constraints: ['a*k/u/u+b*k/v/v>=t'] }
  Object.defineProperty(program, 'objective', {
    get() {
      accessed = true
      return 'a+b'
    },
    enumerable: true,
  })
  assert.throws(() => s.installModel(s.begin(), program))
  assert.equal(accessed, false, 'model output must be plain data')
  assert.equal(s.status, 'idle')
})

test('two independent controls on one object are adopted and undone as one operation', () => {
  const kit = structuredClone(fixture) as any
  kit.measurements.heat = { unit: 'W', min: 0, max: 80, integer: true }
  kit.objects[1].fields.heat = 15
  kit.model.variables.b.key = 'keyLight'
  kit.model.variables.b.field = 'heat'
  const s = new StudioSession(compileRoomKit(kit).project)
  const found = discoverModel(modelOf(s), s.current)
  s.adopt(s.installModel(s.begin(), found.program))
  const before = structuredClone(s.current.state)
  const preview = s.propose(s.begin(), { op: 'tune', values: { a: 20, b: 25 } })
  assert.deepEqual(s.current.state, before)
  s.adopt(preview)
  const controls = inspect(s).controls
  assert.equal(controls.a.id, controls.b.id)
  assert.deepEqual(inspect(s).values, { a: 20, b: 25 })
  assert.ok(s.undo())
  assert.deepEqual(s.current.state, before)
  assert.ok(s.redo())
  assert.deepEqual(inspect(s).values, { a: 20, b: 25 })
})

test('a separate inventory allocation model uses the same data-driven runtime', () => {
  const kit = structuredClone(fixture) as any
  kit.title = '纸张分配'
  kit.objects = kit.objects.slice(1).map((item: any, i: number) => ({
    key: i ? 'large' : 'small',
    name: i ? '大幅' : '小幅',
    asset: 'plinth',
    pose: item.pose,
    fields: { quantity: i ? 1 : 0 },
  }))
  kit.measurements = { quantity: { unit: 'scalar', min: 0, max: 4, integer: true } }
  kit.states = { paper: { unit: 'kg', min: 1, max: 30, value: 8 } }
  const example = (a: number, b: number, pa: number, pb: number, limit: number) => ({
    values: { a, b },
    inputs: { pa, pb, limit },
    score: a + b,
    readings: [a * pa + b * pb],
    checks: [a * pa + b * pb <= limit],
  })
  kit.model = {
    format: 'forma.model/1',
    title: '纸张分配',
    prompt: '使用纸张时尽量多做作品',
    assumption: '每份用纸固定',
    variables: {
      a: { key: 'small', field: 'quantity', label: '小幅份数', step: 1 },
      b: { key: 'large', field: 'quantity', label: '大幅份数', step: 1 },
    },
    inputs: {
      pa: { label: '小幅用纸', source: 'constant', unit: 'kg', value: 1 },
      pb: { label: '大幅用纸', source: 'constant', unit: 'kg', value: 3 },
      limit: { label: '纸张', source: 'state', state: 'paper' },
    },
    goal: { label: '作品数量', unit: '1', direction: 'max' },
    limits: [{ label: '纸张用量', unit: 'kg', bound: 'limit', op: '<=' }],
    examples: [example(0, 0, 1, 3, 8), example(2, 3, 1, 3, 8), example(3, 1, 2, 1, 9)],
    calibration: [
      example(1, 3, 1, 2, 8),
      example(4, 0, 3, 2, 8),
      example(2, 2, 2, 2, 8),
      example(3, 4, 1, 1, 8),
    ],
    program: { direction: 'max', objective: 'a+b', constraints: ['a*pa+b*pb<=limit'] },
  }
  const s = new StudioSession(compileRoomKit(kit).project)
  let calls = 0
  const outcome = s.solveModel(s.begin(), (v, i) => {
    calls++
    return { feasible: v.a * i.pa + v.b * i.pb <= i.limit, score: v.a + v.b }
  })
  assert.equal(calls, 25)
  assert.ok(outcome.approval)
  assert.equal(outcome.report.result.best?.score, 5)
  s.adopt(outcome.approval)
  assert.equal(inspect(s).current?.score, 5)
})

test('all model entry points reject malformed raw data before parsing', () => {
  const s = unprogrammed()
  const found = discoverModel(modelOf(s), s.current)
  const kit = () => structuredClone(fixture) as any
  const project = () => structuredClone(s.save().project) as any
  const archive = () => structuredClone(s.save()) as any
  const program = () => structuredClone(found.program) as any
  const tunable = installed().s
  const action = () => ({ op: 'tune', values: { a: 20, b: 25 } }) as any
  assert.doesNotThrow(() => SpatialApplication.open(tunable.save()).apply(action()))
  let getterCalls = 0
  const mutations: Array<(value: any) => void> = [
    (value) =>
      Object.defineProperty(value, 'extra', {
        enumerable: true,
        get() {
          getterCalls++
          return 1
        },
      }),
    (value) => Object.defineProperty(value, '__proto__', { enumerable: true, value: 1 }),
    (value) => Object.defineProperty(value, 'constructor', { enumerable: true, value: 1 }),
    (value) => Object.defineProperty(value, 'prototype', { enumerable: true, value: 1 }),
    (value) => Object.setPrototypeOf(value, { polluted: true }),
    (value) => {
      value.extra = [, 1]
    },
  ]
  const entries = [
    (mutate: (value: any) => void) => {
      const value = kit()
      mutate(value.model)
      compileRoomKit(value)
    },
    (mutate: (value: any) => void) => {
      const value = kit().model
      mutate(value)
      readSpatialModel(value, s.current)
    },
    (mutate: (value: any) => void) => {
      const value = program()
      mutate(value)
      s.installModel(s.begin(), value)
    },
    (mutate: (value: any) => void) => {
      const value = project()
      mutate(value.model)
      new StudioSession(value)
    },
    (mutate: (value: any) => void) => {
      const value = archive()
      mutate(value.project.model)
      SpatialApplication.open(value)
    },
    (mutate: (value: any) => void) => {
      const value = action()
      mutate(value.values)
      SpatialApplication.open(tunable.save()).apply(value)
    },
  ]
  for (const entry of entries) for (const mutate of mutations) assert.throws(() => entry(mutate))
  assert.equal(getterCalls, 0)
  assert.equal(s.status, 'idle')
})

test('plain frozen recipes and explicitly undefined optional fields remain valid', () => {
  const value = structuredClone(fixture) as any
  value.guideName = undefined
  const freeze = (x: any): any => {
    if (x && typeof x === 'object') {
      for (const v of Object.values(x)) freeze(v)
      Object.freeze(x)
    }
    return x
  }
  const session = new StudioSession(compileRoomKit(freeze(value)).project)
  const found = discoverModel(modelOf(session), session.current)
  session.adopt(session.installModel(session.begin(), freeze(found.program)))
  assert.doesNotThrow(() => SpatialApplication.open(freeze(session.save())))
})
