import assert from 'node:assert/strict'
import { test } from 'node:test'
import villa from '../examples/habitat/seaside-residence.world.json'
import speaker from '../examples/habitat/seaside-speaker.world.json'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { componentSnapshot } from '../src/world-query/components'
import { assemblyTarget, editAssembly, previewAssembly } from '../src/world-planner/assembly'

async function setup(raw: unknown = villa) {
  const { spec } = await assembleAssets(parseWorldIR(raw))
  const { session } = openHabitat(spec)
  const id = spec.widgets![0].id
  const live = () => readHabitat(session.current).spec
  const current = () => assemblyTarget(live(), id)!
  const shown = () => assemblyTarget(readHabitat(session.shown).spec, id)!
  return {
    session,
    id,
    current,
    shown,
    world: () => componentSnapshot(live()),
    ask: (text: string) => previewAssembly(session, id, text),
  }
}

test('dimensional commands preview real changes, combine edits and reject incompatible units without publishing', async () => {
  const { session, current, shown, ask, id, world } = await setup()
  const base = current()
  const identity = (steps: number, components: string[]) =>
    [id, ...base.steps.slice(0, steps).map(s=>id+'--'+s.id), ...components.map(c=>id+'--'+c)]
  assert.deepEqual(world().entities.map(e=>e.id), identity(base.steps.length,['window','door','sofa']))
  const request = '把宅邸宽度改为 1200 厘米，首层层高调到 3.6 米，搭建到第 4 步'
  const review = ask(request)
  assert.deepEqual(current(), base)
  assert.equal(review.diff.length, 3)
  assert.equal(shown().progress, 4)
  assert.equal(shown().values.width, 12)
  review.cancel()
  assert.equal(session.canUndo, false)
  const approved = ask(request)
  approved.accept()
  assert.deepEqual(world().entities.map(e=>e.id), identity(4,['door']))
  assert.equal(current().values.height, 3.6)
  assert.equal(world().entities.find((e) => e.id === id)?.state.width, 12)
  assert.throws(approved.accept)
  session.undo()
  assert.deepEqual(current(), base)
  session.redo()
  const before = session.save()
  for (const bad of [
    '宽度为15m',
    '宅邸宽度改成 15 片',
    '把首层层高调到 3.65 米',
    '木格栅数量调到 100 片',
    '回到第 99 步',
    '首层层高=3m，木格栅数量=8，木格栅数量=9',
    '宅邸宽度=14m，首层层高=0',
    '不要把宅邸宽度改为16m',
  ]) {
    assert.throws(() => ask(bad), bad)
    assert.deepEqual(session.save(), before)
    assert.equal(session.status, 'idle')
  }
})

test('grouped construction is reversible across an intervening user edit, including an empty initial step', async () => {
  const { session, id, current, world } = await setup()
  const original = current()
  for (const progress of [0, 1, 2, 3]) editAssembly(session, id, { progress }, 'segment-1')
  assert.equal(world().entities.length, 4)
  editAssembly(session, id, { values: { width: 16 } })
  for (const progress of [4, 5, 6]) editAssembly(session, id, { progress }, 'segment-2')
  session.undo()
  assert.equal(current().progress, 3)
  assert.equal(current().values.width, 16)
  session.undo()
  assert.equal(current().values.width, 14)
  session.undo()
  assert.deepEqual(current(), original)
  for (let i = 0; i < 3; i++) session.redo()
  assert.equal(current().progress, 6)
  assert.equal(current().values.width, 16)
})

test('industrial design uses identical planner and unit conversion, cancel invalidates old proposals', async () => {
  const { session, current, ask } = await setup(speaker)
  const draft = ask('把箱体宽度改为 80 厘米，格栅数量调到 7 根')
  draft.cancel()
  const next = ask('箱体宽度 = 1 m')
  assert.throws(draft.accept)
  next.accept()
  assert.equal(current().values.cabinet_width, 1)
  session.undo()
  assert.equal(current().values.cabinet_width, 0.92)
})
