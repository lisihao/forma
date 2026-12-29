import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig, homeSchema } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import {
  applyHomePatch,
  bindLampRemote,
  changeHome,
  roomRegistry,
  runHomeAction,
  shareHome,
} from '../src/habitat/home-runtime'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { queryWorld, type ActionRequest, type QueryFilter } from '../src/world-query'
import { publicHub } from '../tools/world-compiler'

const source = () => {
  const ir = parseWorldIR(structuredClone(world))
  ir.objects.push({
    kind: 'asset',
    id: 'window_hook',
    asset: 'asset://forma/star-lantern@1',
    position: [0, 0],
  })
  return ir
}

test('home query and actions agree across four actors and three styles', async () => {
  let baseline: unknown
  for (const actor of ['anime-code', 'vrm', 'turntable', 'splat-gnm']) {
    for (const style of ['anime', 'cinema', 'glamour'] as const) {
      const ir = source()
      const { spec } = await assembleAssets(ir, publicHub)
      const { session } = openHabitat(spec)
      editHabitat(session, (draft) => {
        draft.character.actor = actor
      })
      changeHome(session, { style })
      const snapshot = () => roomRegistry(readHabitat(session.current)).snapshot()
      const query = (filter: QueryFilter) => queryWorld(snapshot(), filter)
      const trace: unknown[] = []
      const action = (request: ActionRequest, status = 'ok') => {
        const result = runHomeAction(session, request)
        assert.equal(result.status, status, `${actor}/${style}: ${request.action}`)
        trace.push({ request, result })
        return result
      }
      const entity = (id: string) => {
        const matches = query({ id })
        assert.equal(matches.length, 1)
        return matches[0]
      }
      const ids = (filter: QueryFilter) => query(filter).map((e) => e.id)
      const oldCup = entity('desk_cup').position
      assert.deepEqual(ids({ alias: '杯子' }), ['desk_cup'])
      assert.ok(ids({ relation: { kind: 'on', targetId: 'study_desk' } }).includes('desk_cup'))
      assert.ok(ids({ near: { position: oldCup, radius: 0.1 } }).includes('desk_cup'))
      assert.ok(
        entity('desk_cup').relations.some((r) => r.kind === 'near' && r.targetId === 'desk_book'),
      )
      action({ target: 'reading_chair', action: 'approach' })
      action({ target: 'desk_lamp', action: 'toggle_light' }, 'unreachable')
      action({ target: 'desk_lamp', action: 'approach' })
      action({ target: 'desk_lamp', action: 'toggle_light' })
      assert.equal(entity('desk_lamp').state.on, false)
      action({ target: 'desk_book', action: 'approach' })
      action({ target: 'desk_book', action: 'open_book' })
      assert.equal(entity('desk_book').state.open, true)
      action({ target: 'desk_book', action: 'close_book' })
      assert.equal(entity('desk_book').state.open, false)
      action({ target: 'desk_cup', action: 'move_to_surface', params: { surfaceId: 'window_shelf' } })
      assert.deepEqual(ids({ relation: { kind: 'on', targetId: 'window_shelf' } }), ['desk_cup'])
      assert.ok(!ids({ relation: { kind: 'on', targetId: 'study_desk' } }).includes('desk_cup'))
      assert.ok(!ids({ near: { position: oldCup, radius: 0.1 } }).includes('desk_cup'))
      assert.equal(snapshot().entities.filter((e) => e.id === 'desk_cup').length, 1)
      assert.ok(
        !entity('desk_cup').relations.some((r) => r.kind === 'near' && r.targetId === 'desk_book'),
      )
      assert.ok(
        !entity('desk_book').relations.some((r) => r.kind === 'near' && r.targetId === 'desk_cup'),
      )
      bindLampRemote(session, 'desk_cup')
      assert.ok(entity('desk_cup').capabilities.includes('lamp_remote'))
      action({ target: 'desk_lamp', action: 'toggle_light' }, 'unreachable')
      const remote = action({ target: 'desk_cup', action: 'lamp_remote' })
      assert.equal(remote.status, 'ok')
      if (remote.status === 'ok')
        assert.deepEqual(remote.inverse.changes.find((c) => c.id === 'desk_lamp')?.state, { on: false })
      assert.equal(entity('desk_lamp').state.on, true)
      assert.equal(session.undo(), true)
      assert.equal(entity('desk_lamp').state.on, false)
      assert.equal(session.redo(), true)
      assert.equal(entity('desk_lamp').state.on, true)
      action({ target: 'reading_chair', action: 'approach' })
      action({ target: 'reading_chair', action: 'sit' })
      assert.equal(entity('reading_chair').state.occupied, true)
      action({ target: 'reading_chair', action: 'stand' })
      assert.equal(entity('reading_chair').state.occupied, false)
      action({ target: 'turntable_player', action: 'approach' })
      action({ target: 'turntable_player', action: 'toggle_turntable' })
      assert.equal(entity('turntable_player').state.playing, true)
      action({ target: 'turntable_player', action: 'toggle_turntable' })
      assert.equal(entity('turntable_player').state.playing, false)
      assert.deepEqual(ids({ relation: { kind: 'hangingAt', targetId: 'window_hook' } }), [
        'window_keepsake',
      ])
      const final = snapshot()
      const reopened = openHabitat(shareHome(session, 'co-built-home', ir)).session
      assert.deepEqual(roomRegistry(readHabitat(reopened.current)).snapshot(), final)
      const outcome = { trace, final }
      if (!baseline) baseline = outcome
      else assert.deepEqual(outcome, baseline, `${actor}/${style} must preserve logical behavior`)
    }
  }
})

test('invalid persisted home configuration is rejected', async () => {
  const { spec } = await assembleAssets(source(), publicHub)
  const config = homeConfig(spec)!
  const invalid = structuredClone(config)
  invalid.entities = {
    revision: 0,
    bookOn: 'window_shelf',
    cupOn: 'window_shelf',
    open: false,
    lampOn: true,
    playing: false,
    at: 'entry',
    remotes: [],
  }
  assert.equal(homeSchema.safeParse(invalid).success, false)
  const { session } = openHabitat(spec)
  const before = session.save()
  assert.throws(() =>
    editHabitat(session, (draft) => {
      draft.widgets!.find((w) => w.id === 'home_console')!.config = invalid
    }),
  )
  assert.deepEqual(session.save(), before)
})

test('published inverses survive reconstruction and reject stale replay', async () => {
  const { spec } = await assembleAssets(source(), publicHub)
  const { session } = openHabitat(spec)
  const scene = () => roomRegistry(readHabitat(session.current))
  const before = scene().snapshot()
  const move = runHomeAction(session, {
    target: 'desk_book',
    action: 'move_to_surface',
    params: { surfaceId: 'window_shelf' },
  })
  assert.equal(move.status, 'ok')
  const after = scene().snapshot()
  const reconstructed = scene()
  reconstructed.applyPatch(move.inverse)
  assert.deepEqual(reconstructed.snapshot(), before)
  const redo = applyHomePatch(session, structuredClone(move.inverse))
  assert.deepEqual(scene().snapshot(), before)
  assert.throws(() => applyHomePatch(session, move.inverse))
  applyHomePatch(session, redo)
  assert.deepEqual(scene().snapshot(), after)
  assert.throws(() => applyHomePatch(session, move.inverse))
  assert.deepEqual(scene().snapshot(), after)
})

test('an S0 contribution attaches to the live book without a new prop or a renderer dependency', async () => {
  const { plugins } = await import('../src/plugins/catalog')
  const { z } = await import('zod')
  const { spec } = await assembleAssets(source(), publicHub)
  const { session } = openHabitat(spec)
  const book = () =>
    queryWorld(roomRegistry(readHabitat(session.current)).snapshot(), { kind: 'book' })[0]
  const original = book()
  const id = 'test-reading'
  assert.ok(
    plugins.install({
      apiVersion: 1,
      version: '1.0.0',
      id,
      title: 'Reading',
      description: 'A new use for the book',
      register(host) {
        host.affordances.register({
          id,
          title: 'Read',
          world: spec.meta.id,
          install(registry) {
            registry.attachAffordance(original.id, {
              id: 'read',
              title: 'Read',
              reach: true,
              params: z.strictObject({ open: z.boolean() }),
              effect: ({ target }, { open }) => ({ changes: [{ id: target.id, state: { open } }] }),
            })
          },
        })
      },
    }),
  )
  try {
    const request = { target: original.id, action: 'read', params: { open: true } }
    assert.ok(book().capabilities.includes('read'))
    assert.equal(runHomeAction(session, request).status, 'ok')
    assert.equal(book().state.open, true)
    assert.ok(plugins.disable(id))
    assert.equal(runHomeAction(session, request).status, 'missing_capability')
    assert.equal(book().instanceOf, original.instanceOf)
    assert.deepEqual(book().capabilities, original.capabilities)
    assert.equal(book().state.open, true)
  } finally {
    plugins.uninstall(id)
  }
})
