import assert from 'node:assert/strict'
import test from 'node:test'
import island from '../examples/habitat/project-island.world.json'
import { publicHub } from '../tools/world-compiler'
import { assembleAssets, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { habitatSource, readHabitat, widgetRule } from '../src/composer/habitat'
import { ruleActive } from '../src/composer/behavior'
import {
  changeTask,
  editHabitat,
  FutureBranchController,
  openHabitat,
  saveHabitat,
  triggerTransfer,
} from '../src/composer/habitat-session'
import { desktopLabels } from '../src/habitat/layout'
import { createInteraction } from '../src/ecs/transfer'

const result = await assembleAssets(parseWorldIR(island), publicHub)
const open = () => openHabitat(result.spec).session
function check(session: ReturnType<typeof open>, completed: number, risks: number) {
  const view = readHabitat(session.current)
  const { spec, facts, projects, environment } = view
  assert.deepEqual([facts.completed, facts.pending, facts.totalTasks], [completed, 12 - completed, 12])
  assert.deepEqual(
    [facts.project_count, facts.project_risks, environment.lampGlow],
    [5, risks, Number(risks > 0)],
  )
  assert.equal(
    projects!.reduce((s, p) => s + p.completed, 0),
    completed,
  )
  assert.equal(projects!.filter((p) => p.atRisk.length).length, risks)
  for (const p of projects!) {
    const c = spec.ecs!.find((e) => e.id === p.id)!.container!
    assert.equal(c.level / c.capacity, p.completed / p.items.length)
    assert.equal(facts[p.id + '_level'], c.level)
  }
  const lamp = spec.widgets!.find((w) => w.id === 'beacon')!
  assert.equal(ruleActive(widgetRule(lamp, spec.widgets)!, facts), risks > 0)
  return view
}
test('one project per cup, all tasks retained and a targeted pour committed in one revision', () => {
  const session = open()
  const v = check(session, 5, 2)
  assert.deepEqual(desktopLabels(v), [])
  assert.equal(v.tasks.length, 12)
  assert.match(v.line, /视觉标杆延期，移动适配阻塞/)
  assert.equal(result.receipt.ai, null)
  assert.equal(result.assets.meshes.length, 3)
  const snapshot = changeTask(session, 'mobile_2', true)!
  const motion = createInteraction(snapshot)
  const actor = motion.query('motion', 'transfer')[0]
  assert.equal(actor.motion.target, 'mobile')
  motion.step(actor.transfer.durationMs)
  const next = check(session, 6, 1)
  assert.equal(next.facts.mobile_level, 1)
  assert.equal(next.facts.project_finished, 1)
  assert.deepEqual(motion.snapshot(), next.spec.ecs)
  assert.equal(changeTask(session, 'mobile_2', true), undefined)
  session.undo()
  assert.deepEqual(check(session, 5, 2).spec, v.spec)
  assert.equal(triggerTransfer(session, 'teapot')!.find((r) => r.motion)?.motion?.target, 'engine')
  assert.equal(check(session, 6, 2).facts.engine_level, 1)
})
test('two flagged tasks count once, recompile cannot change progress by forging a liquid level', async () => {
  const session = open()
  editHabitat(session, (s) => {
    s.tasks.find((t) => t.id === 'visual_3')!.risk = 'blocked'
  })
  check(session, 5, 2)
  changeTask(session, 'visual_2', true)
  assert.match(check(session, 6, 2).line, /视觉标杆阻塞/)
  changeTask(session, 'visual_3', true)
  changeTask(session, 'mobile_2', true)
  const v = check(session, 8, 0)
  assert.match(v.line, /没有风险/)
  const ir = liveWorldIR(result.ir, v.spec, v.spec.meta.skin)
  ir.objects.find((o) => o.id === 'mobile')!.ecs!.container!.level = 0
  const built = await recompileWorld(ir, v.spec)
  check(openHabitat(built.spec).session, 8, 0)
  const clean = openHabitat(
    saveHabitat(session, v.spec.meta.skin, { worldIR: ir, stripBusiness: true }),
  )
  assert.equal(readHabitat(clean.session.current).facts.project_risks, 0)
  assert.ok(readHabitat(clean.session.current).projects!.every((p) => !p.progress))
  assert.throws(
    () =>
      editHabitat(session, (s) => {
        s.tasks[0].project = 'missing'
      }),
    /关联/,
  )
  check(session, 8, 0)
})
test('resource plan, selective synthesis, adoption and undo keep all readings on the same branch', () => {
  const session = open()
  const original = session.save()
  const future = new FutureBranchController(session)
  check(future.branches[0].session, 5, 2)
  check(future.branches[1].session, 7, 0)
  assert.equal(future.transfer(1, 'task/visual_2'), true)
  check(future.branches[0].session, 6, 1)
  assert.deepEqual(session.save(), original)
  future.commit(0)
  check(session, 6, 1)
  session.undo()
  assert.deepEqual(session.save(), original)
  session.redo()
  check(session, 6, 1)
})

test('the live island law restores sunlight only when both risks and overspending clear', () => {
  const session = open()
  const weather = () => readHabitat(session.current).environment.weather
  assert.equal(weather(), 0)
  changeTask(session, 'visual_2', true)
  assert.equal(weather(), 0)
  changeTask(session, 'mobile_2', true)
  assert.equal(weather(), 1)
  editHabitat(session, (s) => {
    s.ledger.push({ id: 'extra', name: '临时排期', amount: 13, included: true, category: '研发' })
  })
  assert.equal(readHabitat(session.current).facts.over, 1)
  assert.equal(weather(), 0)
  session.undo()
  assert.equal(weather(), 1)
  session.undo()
  assert.equal(weather(), 0)
  session.redo()
  assert.equal(weather(), 1)
  assert.doesNotThrow(() => JSON.parse(habitatSource(result.spec, true)))
})
