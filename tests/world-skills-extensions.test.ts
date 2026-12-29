import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import { changeHome, roomRegistry, runHomeAction, shareHome } from '../src/habitat/home-runtime'
import { plugins } from '../src/plugins/catalog'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { planIntent } from '../src/world-planner/planner'
import { invokeSkill, saveSkill, skillActivity } from '../src/world-skills'
import { publicHub } from '../tools/world-compiler'

const source = parseWorldIR(world)
async function room() {
  const { session } = openHabitat((await assembleAssets(source, publicHub)).spec)
  const view = () => readHabitat(session.current)
  const snapshot = () => roomRegistry(view()).snapshot()
  async function accept(request: string) {
    const review = await planIntent(session, source, request, { hub: publicHub })
    assert.equal(review.status, 'ok', review.status === 'ok' ? '' : review.reason)
    return review.accept()
  }
  return { session, view, snapshot, accept }
}
const entity = (snapshot: ReturnType<ReturnType<typeof roomRegistry>['snapshot']>, id: string) =>
  snapshot.entities.find((row) => row.id === id)!

test('saved multi-step night rule rebinds the moved cup and remains one undo across appearances and styles', async () => {
  let baseline: unknown
  for (const actor of ['anime-code', 'vrm', 'turntable', 'splat-gnm']) {
    for (const style of ['anime', 'cinema', 'glamour'] as const) {
      const { session, snapshot, accept } = await room()
      editHabitat(session, (spec) => {
        spec.character.actor = actor
      })
      changeHome(session, { style })
      const accepted = await accept('先走近茶杯，然后用茶杯关掉台灯')
      assert.ok(accepted.steps.some((step) => step.op === 'attach_capability'))
      const rule = saveSkill(
        session,
        { steps: accepted.steps },
        {
          trigger: { type: 'time_changed', to: 'night' },
          guards: [{ id: 'desk_lamp', state: { on: true } }],
        },
      )
      const manual = saveSkill(
        session,
        { steps: accepted.steps },
        {
          guards: [{ id: 'desk_lamp', state: { on: true } }],
        },
      )
      assert.deepEqual(
        rule.steps.map((step) => step.op),
        ['act', 'act'],
      )
      assert.equal(
        runHomeAction(session, { target: 'desk_cup', action: 'lamp_remote', params: { on: true } })
          .status,
        'ok',
      )
      assert.equal(
        runHomeAction(session, {
          target: 'desk_cup',
          action: 'move_to_surface',
          params: { surfaceId: 'window_shelf' },
        }).status,
        'ok',
      )
      const moved = snapshot()
      assert.equal(
        entity(moved, 'desk_cup').relations.find((r) => r.kind === 'on')?.targetId,
        'window_shelf',
      )
      const count = skillActivity(session).count
      changeHome(session, { time: 'dusk' })
      assert.equal(skillActivity(session).count, count)
      assert.equal(entity(snapshot(), 'desk_lamp').state.on, true)
      // Approaching the book leaves the cup out of reach until the first skill step.
      assert.equal(runHomeAction(session, { target: 'desk_book', action: 'approach' }).status, 'ok')
      const before = snapshot()
      changeHome(session, { time: 'night' })
      const after = snapshot()
      assert.equal(skillActivity(session).count, count + 1)
      assert.equal(entity(after, 'desk_lamp').state.on, false)
      assert.equal(entity(after, 'desk_cup').id, entity(moved, 'desk_cup').id)
      assert.equal(after.actor.at, 'shelf')
      const rejectedBefore = snapshot()
      const rejected = invokeSkill(session, manual.id)
      assert.equal(rejected.status, 'precondition_failed')
      assert.deepEqual(rejected.changed, [])
      assert.deepEqual(snapshot(), rejectedBefore)
      assert.equal(session.undo(), true)
      assert.deepEqual(snapshot(), before)
      assert.equal(homeConfig(readHabitat(session.current).spec)!.time, 'dusk')
      const invoked = invokeSkill(session, manual.id)
      assert.equal(invoked.status, 'ok')
      assert.deepEqual(snapshot(), after)
      assert.equal(invoked.steps.at(-1)?.on, 'window_shelf')
      assert.ok(session.undo())
      assert.deepEqual(snapshot(), before)
      const trace = {
        steps: rule.steps,
        manual: invoked.steps,
        moved,
        before,
        after,
        rejected: rejected.status,
        restored: snapshot(),
      }
      if (!baseline) baseline = trace
      else assert.deepEqual(trace, baseline, actor + '/' + style)
    }
  }
})

test('external plugin skill and rule survive sharing, refuse while disabled and recover on enable', async () => {
  const pluginId = 'skill-reader-extension'
  assert.ok(
    plugins.install({
      apiVersion: 1,
      version: '1.0.0',
      id: pluginId,
      title: 'Reading',
      description: 'Reading plugin',
      register(host) {
        host.affordances.register({
          id: pluginId,
          title: 'Reading',
          world: 'co-built-home',
          install(registry) {
            registry.register({
              id: 'leaf_through',
              title: '随手翻阅',
              verbs: ['浏览', 'leaf through'],
              attachTo: ['desk_book'],
              reach: true,
              params: z.strictObject({}),
              effect: ({ target }) => ({
                changes: [{ id: target.id, state: { ...target.state, open: true } }],
              }),
            })
          },
        })
      },
    }),
  )
  try {
    const { session, accept } = await room()
    const accepted = await accept('leaf through the notebook')
    assert.deepEqual(
      accepted.steps.map((step) => step.op),
      ['attach_capability', 'act'],
    )
    const skill = saveSkill(session, { steps: accepted.steps })
    const rule = saveSkill(
      session,
      { steps: accepted.steps },
      { trigger: { type: 'time_changed', to: 'night' } },
    )
    assert.deepEqual(
      skill.steps.map((step) => step.op),
      ['act'],
    )
    assert.deepEqual(
      rule.steps.map((step) => step.op),
      ['act'],
    )
    assert.equal(runHomeAction(session, { target: 'desk_book', action: 'close_book' }).status, 'ok')
    const shared = shareHome(session, 'co-built-home', source)
    assert.ok(plugins.disable(pluginId))
    const restored = openHabitat(shared).session
    const snapshot = () => roomRegistry(readHabitat(restored.current)).snapshot()
    assert.ok(
      homeConfig(readHabitat(restored.current).spec)!.skills?.items.some((row) => row.id === skill.id),
    )
    const before = snapshot()
    const manual = invokeSkill(restored, skill.id)
    assert.equal(manual.status, 'missing_capability')
    assert.deepEqual(manual.changed, [])
    assert.deepEqual(snapshot(), before)
    const count = skillActivity(restored).count
    changeHome(restored, { time: 'night' })
    assert.equal(skillActivity(restored).count, count + 1)
    assert.equal(skillActivity(restored).traces.at(-1)?.status, 'missing_capability')
    assert.deepEqual(skillActivity(restored).traces.at(-1)?.changed, [])
    assert.equal(entity(snapshot(), 'desk_book').state.open, false)
    assert.ok(plugins.enable(pluginId))
    assert.equal(invokeSkill(restored, skill.id).status, 'ok')
    assert.equal(entity(snapshot(), 'desk_book').state.open, true)
    assert.equal(runHomeAction(restored, { target: 'desk_book', action: 'close_book' }).status, 'ok')
    changeHome(restored, { time: 'day' })
    changeHome(restored, { time: 'night' })
    assert.equal(skillActivity(restored).traces.at(-1)?.status, 'ok')
    assert.equal(entity(snapshot(), 'desk_book').state.open, true)
  } finally {
    plugins.uninstall(pluginId)
  }
})
