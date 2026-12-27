import assert from 'node:assert/strict'
import test from 'node:test'
import island from '../examples/habitat/island-beacon.world.json'
import { AssetHub } from '../src/assets-hub/store'
import { objectRule, ruleActive } from '../src/composer/behavior'
import { readHabitat, widgetRule } from '../src/composer/habitat'
import {
  changeTask,
  includeEntry,
  openHabitat,
  saveHabitat,
  triggerTransfer,
} from '../src/composer/habitat-session'
import { packageHabitat } from '../src/composer/portable'
import { habitatResourcePaths } from '../src/composer/world-resources'
import { applyWorld, assembleAssets, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR, readWorldEdit } from '../src/world-ir/source'
import { publicHub } from '../tools/world-compiler'

const runtime =
  '<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"></head>' +
  '<script type="application/json" id="portable">null</script>' +
  '<script type="application/json" id="forma-world-resources">null</script>'
const resources = Object.fromEntries(habitatResourcePaths().map((path) => [path, new Uint8Array([1])]))
const tea = assembleAssets(
  parseWorldIR({
    ...island,
    domain: {
      budget: 100,
      ledger: [
        { id: 'private_bill', name: 'private-coffee', amount: 7, included: true, category: 'drink' },
      ],
      tasks: [{ id: 'private_task', name: 'private-errand', urgency: 2, done: false, tags: [] }],
    },
  }),
  publicHub,
)

test('sharing strips the script, log and IR together without mutating the creator', async () => {
  const { spec, ir } = await tea
  const { session, skin } = openHabitat({
    ...spec,
    portals: [
      { title: 'private-include', ledgerId: 'private_bill', included: true },
      { title: 'private-exclude', ledgerId: 'private_bill', included: false },
    ],
  })
  includeEntry(session, 'private_bill', false)
  changeTask(session, 'private_task', true)
  const before = session.save()
  const worldIR = liveWorldIR(ir, readHabitat(session.current).spec, skin)
  const shared = saveHabitat(session, skin, { worldIR, stripBusiness: true })
  const html = packageHabitat(shared, runtime, resources)
  assert.doesNotMatch(html, /private[_-]/)
  const payload = JSON.parse(html.match(/id="portable">([^<]+)</)![1])
  assert.deepEqual(payload.app.actions, [])
  assert.equal(Object.keys(payload.models).length, 3)
  const opened = openHabitat(payload)
  const restored = readHabitat(opened.session.current).spec
  assert.deepEqual(restored.ledger, [])
  assert.deepEqual(restored.tasks, [])
  assert.deepEqual(restored.portals, [])
  assert.deepEqual(restored.widgets, spec.widgets)
  assert.deepEqual(restored.envBindings, spec.envBindings)
  assert.deepEqual(opened.worldIR, { ...ir, domain: { budget: 100, ledger: [], tasks: [] } })
  assert.deepEqual(session.save(), before)
  assert.equal(worldIR.domain.tasks[0].done, true)
  assert.equal(worldIR.domain.ledger[0].included, false)
  assert.equal(openHabitat(saveHabitat(session, skin)).worldIR, undefined)
})

test('a recipient recompiles packed geometry without any store, pours twice and undoes', async () => {
  const { spec, ir } = await tea
  const first = openHabitat(spec)
  const { session, worldIR } = openHabitat(
    JSON.parse(
      JSON.stringify(saveHabitat(first.session, first.skin, { worldIR: ir, stripBusiness: true })),
    ),
  )
  assert.ok(worldIR)
  const base = session.save()
  const edited = readWorldEdit(
    JSON.stringify(worldIR)
      .replace('山海茶会', '薄荷茶会')
      .replaceAll('cup5_level >= 1', 'cup2_level >= 1')
      .replace('amber', 'mint'),
    worldIR,
  )
  const result = await recompileWorld(
    edited,
    readHabitat(session.current).spec,
    undefined,
    new AssetHub([]),
  )
  assert.equal(result.receipt.ai, null)
  assert.equal(result.assets.meshes.length, 3)
  applyWorld(session, result.spec)
  const rule = objectRule.parse(widgetRule(result.spec.widgets!.at(-1)!, result.spec.widgets))
  assert.equal(rule.when, 'cup2_level >= 1')
  assert.equal(rule.color, 'mint')
  assert.equal(session.revision, 1)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), base)
  assert.ok(session.redo())
  const active = () => ruleActive(rule, readHabitat(session.current).facts)
  triggerTransfer(session, 'teapot')
  assert.equal(active(), false)
  triggerTransfer(session, 'teapot')
  assert.equal(active(), true)
  const live = readHabitat(session.current)
  assert.equal(live.environment.lampGlow, 1)
  const remixed = liveWorldIR(result.ir, live.spec, live.spec.meta.skin)
  const next = openHabitat(saveHabitat(session, live.spec.meta.skin, { worldIR: remixed }))
  assert.equal(next.worldIR!.world.title, '薄荷茶会')
  assert.equal(next.worldIR!.objects[1].ecs?.container?.level, 1)
  assert.equal(readHabitat(next.session.current).facts.cup3_level, 0)
  assert.ok(session.undo())
  assert.equal(active(), false)
})
