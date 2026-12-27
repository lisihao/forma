import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { assemblePreset } from '../src/world-ir/compiler'
import tea from '../examples/habitat/tea-ceremony.world.json'
import { MicroECS } from '../src/ecs'
import { createInteraction, outlet } from '../src/ecs/transfer'
import { entitiesFor } from '../src/composer/interaction'
import { habitatFor, parseWorldIR } from '../src/world-ir/ir'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, saveHabitat, triggerTransfer, changeTask } from '../src/composer/habitat-session'

test('ECS publishes component changes once, isolates snapshots and stops when systems settle', () => {
  const ecs = new MicroECS<{ score: number }>().registerComponent('score', Number.isFinite)
  const detach = ecs.registerSystem(({ query, set }, action) => {
    for (const { id, score } of query('score')) if (action?.id === id) set(id, 'score', score + 1)
  })
  ecs.restore([{ id: 'a', score: 0 }, { id: 'b' }])
  assert.ok(ecs.dispatch({ type: 'count', id: 'a' }))
  assert.ok(ecs.changed('a', 'score'))
  assert.equal(ecs.changed('b'), false)
  assert.equal(ecs.step(16), false)
  detach()
  assert.equal(ecs.dispatch({ type: 'count', id: 'a' }), false)
  const saved = JSON.parse(JSON.stringify(ecs.snapshot()))
  assert.throws(() => ecs.restore([{ id: 'a', score: NaN }]))
  assert.throws(() => ecs.restore([...saved, saved[0]]))
  assert.deepEqual(ecs.snapshot(), saved)
  saved[0].score = 42
  assert.equal(ecs.query('score')[0].score, 1)
})

const ir = parseWorldIR(tea)
const rows = entitiesFor(ir.objects)!
const trigger = { type: 'trigger', id: 'teapot' }
test('five independent cups fill in declaration order, including a mid-stream JSON restore', () => {
  const ecs = createInteraction(rows)
  const actor = ecs.query('transfer')[0]
  for (let i = 0; i < 5; i++) {
    assert.ok(ecs.dispatch(trigger))
    assert.equal(ecs.dispatch(trigger), false)
    const duration = actor.transfer.durationMs
    for (const [dt, phase] of [
      [0.16, 'approach'],
      [0.14, 'tilt'],
      [0.08, 'stream'],
      [0.2, 'fill'],
    ] as const) {
      assert.ok(ecs.step(dt * duration))
      assert.equal(ecs.query('motion')[0].motion.phase, phase)
    }
    const source = ecs.query('motion', 'transform')[0]
    const dest = ecs.query('container', 'transform')[i]
    assert.equal(source.motion.target, dest.id)
    const tip = outlet(source.transform, actor.transfer)
    assert.ok(
      Math.abs(tip.x - dest.transform.x) < 1e-6 && tip.y > dest.transform.y + dest.container.rim!,
    )
    assert.ok(dest.container.level > 0 && dest.container.level < 1)
    const saved = JSON.parse(JSON.stringify(ecs.snapshot()))
    ecs.restore(saved)
    ecs.step(0.25 * duration)
    assert.equal(ecs.query('motion')[0].motion.phase, 'return')
    ecs.step(duration)
    assert.equal(ecs.step(16), false)
    assert.deepEqual(ecs.query('transfer')[0].transform, actor.transform)
    assert.deepEqual(
      ecs.query('container').map((r) => r.container.level),
      [0, 1, 2, 3, 4].map((j) => Number(j <= i)),
    )
  }
  assert.equal(ecs.dispatch(trigger), false)
})

test('one serving round shares models, fits the portable limit and never absorbs a task edit', async () => {
  const assets = JSON.parse(readFileSync('public/habitat/tea-models.json', 'utf8'))
  const { spec } = await assemblePreset(ir, assets)
  assert.equal(spec.widgets?.filter((w) => w.shared?.from === 'cup1').length, 4)
  assert.ok(Buffer.byteLength(JSON.stringify(spec)) < 2_000_000)
  spec.tasks = [{ id: 'ready', name: '入席', urgency: 1, done: false, tags: [] }]
  const { session, skin } = openHabitat(spec)
  const before = session.save()
  for (let i = 0; i < 5; i++) assert.ok(triggerTransfer(session, 'teapot'))
  assert.equal(triggerTransfer(session, 'teapot'), undefined)
  const after = session.save()
  const wire = JSON.stringify(saveHabitat(session, skin))
  assert.ok(Buffer.byteLength(wire) < 2_000_000)
  const live = openHabitat(JSON.parse(wire)).session
  assert.deepEqual(live.save(), after)
  assert.equal(live.current.state.states?.cup5_level, 1)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.equal(session.canUndo, false)
  assert.ok(session.redo())
  assert.deepEqual(session.save(), after)
  session.undo()
  triggerTransfer(session, 'teapot')
  changeTask(session, 'ready', true)
  const edited = session.save()
  triggerTransfer(session, 'teapot')
  session.undo()
  assert.deepEqual(session.save(), edited)
  assert.ok(readHabitat(session.current).tasks[0].done)
})

test('a rule edge delivers a partial amount to a slot in the same undoable edit', () => {
  const next = parseWorldIR(tea)
  next.objects = next.objects.slice(0, 2)
  const source = next.objects[0].ecs!.transfer!
  Object.assign(source, { mode: 'deliver', amount: 0.35, when: 'completed >= 1' })
  const cup = next.objects[1].ecs!
  cup.slots = [{ offset: [0, 0, 0], container: cup.container! }]
  delete cup.container
  const spec = habitatFor(
    next,
    next.objects.map(({ id }) => ({ id, type: 'focus-dial' })),
  )
  spec.tasks = [{ id: 'ready', name: '确认', urgency: 1, done: false, tags: [] }]
  const { session } = openHabitat(spec)
  const before = session.save()
  assert.ok(changeTask(session, 'ready', true))
  assert.equal(session.current.state.states?.cup1_0_level, 0.35)
  session.undo()
  assert.deepEqual(session.save(), before)
})
