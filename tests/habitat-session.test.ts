import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileHabitat, readHabitat, desk } from '../src/composer/habitat'
import {
  changeTask,
  editHabitat,
  FutureBranchController,
  includeEntry,
  openHabitat,
  previewHabitat,
  previewLaw,
  replaceLedger,
  saveHabitat,
} from '../src/composer/habitat-session'

const fixture = (name = 'personal-study') =>
  JSON.parse(readFileSync(new URL(`../examples/habitat/${name}.json`, import.meta.url), 'utf8'))
const session = () => openHabitat(fixture()).session
const view = (s: ReturnType<typeof session>) => readHabitat(s.current)

test('both compact declarations compile to independent SceneScripts', () => {
  for (const name of ['personal-study', 'studio-ops']) {
    const raw = readFileSync(new URL(`../examples/habitat/${name}.json`, import.meta.url), 'utf8')
    assert.ok(raw.trimEnd().split('\n').length <= 90)
    const spec = JSON.parse(raw),
      script = compileHabitat(spec)
    assert.equal(script.version, 1)
    assert.equal(script.definition.space, spec.meta.id)
    assert.equal(script.definition.catalogue.length, spec.ledger.length + spec.tasks.length)
    assert.equal(view(openHabitat(spec).session).facts.budget, spec.meta.budget)
  }
})

test('budget preview is isolated until adoption and undo restores it', () => {
  const s = session(),
    next = view(s).spec
  next.meta.budget = 6000
  const approval = previewHabitat(s, s.begin(), next)
  assert.equal(view(s).facts.budget, 8000)
  assert.equal(readHabitat(s.shown).facts.budget, 6000)
  s.adopt(approval)
  assert.equal(view(s).facts.budget, 6000)
  assert.equal(s.undo(), true)
  assert.equal(view(s).facts.budget, 8000)
})

test('table and spatial actions operate on the same ledger and task workspace', () => {
  const s = session(),
    initial = view(s),
    camera = initial.ledger.find((x) => x.id === 'camera')!,
    task = initial.tasks[0]
  includeEntry(s, camera.id, false)
  assert.equal(view(s).facts.spent, initial.facts.spent - camera.amount)
  assert.equal(
    s.current.state.basket.some((x) => x.id === camera.instance),
    false,
  )
  s.apply({ op: 'basket', id: camera.instance, include: true })
  assert.equal(view(s).ledger.find((x) => x.id === camera.id)!.included, true)
  changeTask(s, task.id, true)
  assert.equal(s.current.state.layout.objects.find((x) => x.id === task.instance)!.fields.done, 1)
  s.apply({ op: 'set', id: task.instance, fields: { done: 0 } })
  assert.equal(view(s).tasks.find((x) => x.id === task.id)!.done, false)
})

test('moving same-tag books changes links through workspace poses', () => {
  const s = session(),
    a = view(s).tasks[0],
    b = view(s).tasks[1]
  changeTask(s, a.id, [-1, -0.4])
  changeTask(s, b.id, [1, 0.4])
  assert.equal(
    view(s).links.some((pair) => pair.includes(a.id) && pair.includes(b.id)),
    false,
  )
  s.apply({ op: 'move', id: b.instance, pose: { x: desk.x - 0.9, z: desk.z - 0.4, yaw: 0 } })
  assert.equal(
    view(s).links.some((pair) => pair.includes(a.id) && pair.includes(b.id)),
    true,
  )
  assert.equal(view(s).tasks.find((x) => x.id === b.id)!.x, -0.9)
})

test('CSV replacement preserves cents and invalid imports leave the workspace unchanged', () => {
  const s = session()
  replaceLedger(s, '名称,金额,类别,计入\n早餐,0.01,餐饮,是\n午餐,12.34,餐饮,是')
  assert.equal(view(s).facts.spent, 12.35)
  assert.deepEqual(
    view(s).ledger.map((x) => x.amount),
    [0.01, 12.34],
  )
  const before = s.save(),
    revision = s.revision
  assert.throws(() => replaceLedger(s, '名称,金额\n早餐,1.001'))
  assert.deepEqual(s.save(), before)
  assert.equal(s.revision, revision)
})

test('surplus rule checks cases, takes effect and can be undone', () => {
  const s = session(),
    before = view(s).environment
  const law = previewLaw(s, s.begin(), '月结余超过3000时，窗外雨停天晴，院里柿子树多结一颗果子')
  assert.deepEqual(
    law.checks.map((c) => c.expected),
    [false, false, true],
  )
  assert.deepEqual(
    law.checks.map((c) => c.observed),
    [false, false, true],
  )
  s.adopt(law.approval)
  assert.equal(view(s).environment.weather, 0)
  includeEntry(s, 'camera', false)
  assert.equal(view(s).environment.weather, 1)
  assert.equal(view(s).environment.fruitCount, 1)
  s.undo()
  s.undo()
  assert.deepEqual(view(s).environment, before)
})

test('pending rule blocks additions and undo restores editing', () => {
  const s = session()
  const law = previewLaw(s, s.begin(), '未完成任务超过3本时桌面起雾禁止新增')
  assert.deepEqual(
    law.checks.map((c) => c.observed),
    [false, false, true],
  )
  s.adopt(law.approval)
  assert.equal(view(s).environment.deskFog, 1)
  assert.equal(view(s).environment.blockNewTasks, 1)
  const add = () =>
    editHabitat(s, (draft) => {
      draft.tasks.push({ id: 'new_task', name: '新任务', urgency: 1, done: false, tags: [] })
    })
  assert.throws(add, /禁止新增/)
  assert.equal(s.undo(), true)
  add()
  assert.ok(view(s).tasks.some((t) => t.id === 'new_task'))
})

test('stale model turn cannot replace the running world or newer turn', () => {
  const s = session(),
    old = s.begin(),
    newer = s.begin(),
    before = s.save()
  assert.throws(() => previewLaw(s, old, '月结余超过3000时天晴'), /过期/)
  assert.deepEqual(s.save(), before)
  assert.equal(s.awaiting(newer), true)
  const law = previewLaw(s, newer, '月结余超过3000时天晴')
  s.adopt(law.approval)
  assert.equal(
    view(s).spec.envBindings.some((b) => b.id === 'law-weather'),
    true,
  )
})

test('future branches are independent and adoption is one undo; stale forks fail', () => {
  const s = session(),
    before = s.save(),
    fork = new FutureBranchController(s)
  assert.equal(fork.branches.length, 2)
  editHabitat(fork.branches[0].session, (d) => {
    d.meta.budget = 7000
  })
  editHabitat(fork.branches[1].session, (d) => {
    d.meta.budget = 6000
  })
  assert.equal(view(s).facts.budget, 8000)
  assert.equal(view(fork.branches[0].session).facts.budget, 7000)
  assert.equal(view(fork.branches[1].session).facts.budget, 6000)
  fork.commit(1)
  assert.equal(view(s).facts.budget, 6000)
  assert.equal(s.undo(), true)
  assert.deepEqual(s.save(), before)
  assert.equal(s.undo(), false)
  assert.throws(() => fork.commit(0), /关闭|分叉/)
  const stale = new FutureBranchController(s)
  includeEntry(s, 'camera', false)
  assert.throws(() => stale.commit(0), /分叉/)
})

test('skin is envelope-only and round trip preserves workspace', () => {
  const s = session()
  includeEntry(s, 'camera', false)
  const a = saveHabitat(s, 'jiangnan-study'),
    b = saveHabitat(s, 'modern-studio')
  assert.deepEqual(a.app, b.app)
  assert.notEqual(a.skin, b.skin)
  const restored = openHabitat(b)
  assert.equal(restored.skin, 'modern-studio')
  assert.deepEqual(restored.session.save(), s.save())
})

test('rejects out-of-authority rule and forged archive', () => {
  const s = session(),
    before = s.save()
  assert.throws(() =>
    previewLaw(s, s.begin(), '月结余超过3000时天晴', {
      metric: 'surplus',
      op: '>',
      threshold: 3000,
      weather: 'rain',
      fruitDelta: 0,
      fog: false,
      blockNewTasks: false,
    }),
  )
  assert.deepEqual(s.save(), before)
  const envelope = saveHabitat(s, 'jiangnan-study')
  assert.throws(() => openHabitat({ ...envelope, unauthorized: true }))
  assert.throws(() => openHabitat({ ...envelope, app: { ...envelope.app, format: 'forged' } }))
})

test('a harvest rule adds to an existing fruit binding without accumulating across reads', () => {
  const s = session()
  editHabitat(s, (spec) =>
    spec.envBindings.push({
      id: 'already-ripe',
      title: '已有果实',
      when: '1',
      target: 'fruitCount',
      value: '2',
    }),
  )
  const law = previewLaw(s, s.begin(), '结余超过3000时，柿子树多结一颗果子')
  s.adopt(law.approval)
  assert.equal(view(s).environment.fruitCount, 2)
  includeEntry(s, 'camera', false)
  assert.equal(view(s).environment.fruitCount, 3)
  assert.equal(view(s).environment.fruitCount, 3)
  assert.equal(view(openHabitat(saveHabitat(s, 'modern-studio')).session).environment.fruitCount, 3)
  s.undo()
  assert.equal(view(s).environment.fruitCount, 2)
})
