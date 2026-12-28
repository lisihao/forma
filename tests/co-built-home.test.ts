import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import { FERRY_ROUNDS, FERRY_ROUND_MS, ferryReduce, initialFerry } from '../src/habitat/ferry-logic'
import {
  changeHome,
  emptyMemories,
  HomeVisit,
  memoryKey,
  nightLaw,
  party,
  previewWindow,
  publicHomeCharacter,
  requestText,
  resolveReward,
  retainHomeLook,
  shareHome,
} from '../src/habitat/home-runtime'
import { loadMemories, reopenHome, saveWorld, storeMemories } from '../src/habitat/home-save'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { publicHub } from '../tools/world-compiler'

const storage = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
    removeItem: (key: string) => {
      storage.delete(key)
    },
    clear: () => storage.clear(),
  },
})
const source = () => parseWorldIR(structuredClone(world))
const view = (s: ReturnType<typeof openHabitat>['session']) => readHabitat(s.current)
async function setup(ir = source()) {
  const compiled = await assembleAssets(ir, publicHub)
  return { ir, compiled, session: openHabitat(compiled.spec).session }
}
function win(ticks: boolean) {
  let state = ferryReduce(initialFerry(), { type: 'start', at: 100 })
  for (let i = 0; i < FERRY_ROUNDS.length; i++) {
    const at = 100 + i * FERRY_ROUND_MS + 100
    if (ticks) state = ferryReduce(state, { type: 'tick', at: at - 10 })
    state = ferryReduce(state, { type: 'catch', at, lane: FERRY_ROUNDS[i] })
    assert.deepEqual(ferryReduce(state, { type: 'tick', at: at - 1 }), state)
  }
  state = ferryReduce(state, {
    type: 'tick',
    at: 100 + FERRY_ROUNDS.length * FERRY_ROUND_MS + (ticks ? 12000 : 0),
  })
  assert.equal(state.phase, 'won')
  return state
}
async function earned(s: ReturnType<typeof openHabitat>['session'], ticks = false) {
  const spec = view(s).spec
  const config = homeConfig(spec)!
  const visit = new HomeVisit()
  const trip = visit.enter(config, config.cartridges[0].id)
  assert.equal(visit.control(trip, config, 'companion-guided'), true)
  assert.equal(party(config, spec, trip).control, 'companion-guided')
  const game = win(ticks)
  const reward = await resolveReward(config.cartridges[0].reward, publicHub)
  const profile = visit.leave(
    trip,
    { outcome: 'won', score: game.score },
    config,
    reward,
    emptyMemories(),
  )
  assert.deepEqual(visit.current, { place: 'home', control: 'user' })
  assert.deepEqual(
    visit.leave(trip, { outcome: 'won', score: game.score }, config, reward, profile),
    profile,
  )
  return { config, visit, trip, reward, profile }
}
function projection(s: ReturnType<typeof openHabitat>['session']) {
  const { spec, facts, environment } = view(s)
  return {
    night: facts.home_console_night,
    glow: environment.lampGlow,
    hook: spec.widgets?.find((w) => w.id === 'window_hook'),
    law: spec.envBindings.find((b) => b.id === nightLaw.id),
    ledger: spec.ledger,
    tasks: spec.tasks,
  }
}
async function install(
  s: ReturnType<typeof openHabitat>['session'],
  ir: ReturnType<typeof source>,
  profile: ReturnType<typeof emptyMemories>,
) {
  const before = s.save()
  const proposal = await previewWindow(
    s,
    ir,
    profile,
    requestText(profile.earned[0]),
    undefined,
    publicHub,
  )
  assert.deepEqual(s.save(), before)
  assert.equal(
    view(s).spec.widgets?.some((w) => w.id === 'window_hook'),
    false,
  )
  assert.equal(
    readHabitat(s.shown).spec.widgets?.some((w) => w.id === 'window_hook'),
    true,
  )
  proposal.accept()
  assert.throws(() => proposal.accept(), /失效/)
  return proposal
}

test('same home loop across four actors and three styles, with different tick schedules', async () => {
  let baseline: unknown
  for (const actor of ['anime-code', 'vrm', 'turntable', 'splat-gnm']) {
    for (const style of ['anime', 'cinema', 'glamour'] as const) {
      storage.clear()
      const { ir, session } = await setup()
      editHabitat(session, (spec) => {
        spec.character.actor = actor
      })
      changeHome(session, { style })
      const { profile, config } = await earned(session, style !== 'anime')
      const key = memoryKey(ir.world.id!, config)
      storeMemories(key, profile)
      assert.deepEqual(loadMemories(key), profile)
      await install(session, ir, profile)
      changeHome(session, { time: 'night' })
      const actual = projection(session)
      assert.equal(actual.night, 1)
      assert.equal(actual.glow, 1)
      assert.equal(actual.hook?.asset, config.cartridges[0].reward)
      assert.deepEqual((actual.hook?.config as { position: number[] }).position, [0, 0])
      assert.equal(actual.law?.when, nightLaw.when)
      saveWorld(session, ir)
      const reopened = reopenHome()!
      assert.deepEqual(projection(reopened.session), actual)
      const outcome = { profile: loadMemories(key), ...actual }
      if (!baseline) baseline = outcome
      else assert.deepEqual(outcome, baseline)
    }
  }
})

test('style history, capability and distance gates, stale visits and previews, and atomic installation', async () => {
  storage.clear()
  const { ir, session } = await setup()
  changeHome(session, { style: 'cinema' })
  assert.equal(homeConfig(view(session).spec)?.style, 'cinema')
  assert.equal(session.undo(), true)
  assert.equal(homeConfig(view(session).spec)?.style, 'anime')
  assert.equal(session.redo(), true)
  assert.equal(homeConfig(view(session).spec)?.style, 'cinema')
  const config = homeConfig(view(session).spec)!
  const visit = new HomeVisit()
  const noActivate = structuredClone(config)
  noActivate.userAvatar.capabilities.skills = ['catch']
  assert.throws(() => visit.enter(noActivate, 'starlight'), /能力/)
  const far = structuredClone(config)
  far.userAvatar.home.origin = [30, 0, 0]
  assert.throws(() => visit.enter(far, 'starlight'), /够不到/)
  await assert.rejects(
    previewWindow(session, ir, emptyMemories(), '挂到窗边', undefined, publicHub),
    /先从/,
  )
  const { profile } = await earned(session)
  const turn = visit.propose()
  assert.throws(() => visit.enter(config, 'starlight'), /回到/)
  visit.reset(turn)
  const trip = visit.enter(config, 'starlight')
  const noGuide = structuredClone(config)
  noGuide.aiCompanion.capabilities.skills = ['propose']
  assert.throws(() => visit.control(trip, noGuide, 'companion-guided'), /协作方式/)
  assert.throws(() => visit.control(trip, config, 'autonomous'), /协作方式/)
  visit.reset(turn)
  assert.equal(visit.current, trip)
  visit.reset(trip)
  assert.equal(visit.control(trip, config, 'user'), false)
  const noHang = structuredClone(profile)
  const blocked = structuredClone(config)
  blocked.userAvatar.capabilities.skills = ['activate', 'catch', 'carry']
  editHabitat(session, (spec) => {
    spec.widgets!.find((w) => w.id === 'home_console')!.config = blocked
  })
  await assert.rejects(
    previewWindow(session, ir, noHang, requestText(profile.earned[0]), undefined, publicHub),
    /能力/,
  )
  session.undo()
  const rejected = await previewWindow(
    session,
    ir,
    profile,
    requestText(profile.earned[0]),
    undefined,
    publicHub,
  )
  saveWorld(session, ir)
  assert.equal(reopenHome(), undefined)
  session.cancel()
  assert.throws(() => rejected.accept(), /失效/)
  assert.equal(projection(session).hook, undefined)
  await install(session, ir, profile)
  // Previewing several times of day belongs to the installation. A single
  // undo must still free the hook and remove the law without erasing the win.
  changeHome(session, { time: 'night' })
  changeHome(session, { time: 'day' })
  changeHome(session, { time: 'dusk' })
  changeHome(session, { time: 'night' })
  assert.equal(projection(session).glow, 1)
  assert.equal(session.undo(), true)
  assert.equal(projection(session).hook, undefined)
  assert.equal(projection(session).law, undefined)
  assert.equal(session.redo(), true)
  assert.equal(projection(session).hook?.asset, profile.earned[0].asset)
  assert.equal(projection(session).law?.when, nightLaw.when)
  assert.equal(projection(session).glow, 1)
  await assert.rejects(
    previewWindow(session, ir, profile, requestText(profile.earned[0]), undefined, publicHub),
    /占用/,
  )
  saveWorld(session, ir)
  assert.deepEqual(projection(reopenHome()!.session), projection(session))
  changeHome(session, { time: 'day' })
  assert.equal(projection(session).night, 0)
  assert.equal(projection(session).glow, 0)
  changeHome(session, { time: 'dusk' })
  assert.equal(projection(session).night, 0)
  assert.equal(projection(session).glow, 0)
})

test('World IR cartridge swap compiles and runs the same S8 path for moon chime', async () => {
  const ir = source()
  const console = ir.objects.find((o) => o.id === 'home_console')!
  assert.equal(console.kind, 'widget')
  if (console.kind !== 'widget') throw Error('missing console')
  const config = homeConfig({
    widgets: [{ id: console.id, type: console.type, config: console.config }],
  })!
  config.cartridges[0].title = '月铃渡口'
  config.cartridges[0].reward = 'asset://forma/moon-chime@1'
  console.config = config
  const { session } = await setup(ir)
  const { profile } = await earned(session, true)
  assert.equal(profile.earned[0].asset, 'asset://forma/moon-chime@1')
  assert.match(profile.sharedMemory, /月铃渡口/)
  await install(session, ir, profile)
  changeHome(session, { time: 'night' })
  assert.equal(projection(session).hook?.asset, 'asset://forma/moon-chime@1')
  assert.equal(projection(session).glow, 1)
})

test('pickup requires a valid win, the declared item, reach and carry skill exactly once', async () => {
  const { session } = await setup()
  const config = homeConfig(view(session).spec)!
  const card = config.cartridges[0]
  const lamp = await resolveReward(card.reward, publicHub)
  const moon = await resolveReward('asset://forma/moon-chime@1', publicHub)
  const visit = new HomeVisit()
  const profile = emptyMemories()
  const won = { outcome: 'won', score: 6 } as const
  const start = () => visit.enter(config, card.id)
  const far = structuredClone(config)
  far.anchors.ferry_pickup = [0, far.userAvatar.capabilities.reach + 0.01, 0]
  const noCarry = structuredClone(config)
  noCarry.userAvatar.capabilities.skills = ['catch', 'activate', 'hang']
  for (const restricted of [far, noCarry]) {
    assert.throws(() => visit.leave(start(), won, restricted, lamp, profile), /携带能力/)
    assert.deepEqual(visit.current, { place: 'home', control: 'user' })
  }
  for (const score of [5, 9, NaN, 6.5]) {
    assert.throws(() => visit.leave(start(), { ...won, score }, config, lamp, profile), /不符/)
  }
  assert.throws(() => visit.leave(start(), won, config, moon, profile), /不符/)
  const old = start()
  assert.equal(visit.leave(old, { outcome: 'exit', score: 8 }, config, lamp, profile), profile)
  const trip = start()
  assert.equal(visit.leave(old, won, config, lamp, profile), profile)
  assert.equal(visit.current, trip)
  assert.deepEqual(profile, emptyMemories())
  const earned = visit.leave(trip, won, config, lamp, profile)
  assert.equal(earned.earned.length, 1)
  assert.equal(visit.leave(trip, won, config, lamp, earned), earned)
  assert.deepEqual(visit.leave(start(), won, config, lamp, earned), earned)
})

test('the private key separates both roles, world and file even for hyphenated IDs', async () => {
  const { session } = await setup()
  const first = homeConfig(view(session).spec)!
  first.userAvatar.id = 'me-one'
  first.aiCompanion.id = 'friend'
  const other = structuredClone(first)
  other.userAvatar.id = 'me'
  other.aiCompanion.id = 'one-friend'
  const key = memoryKey('co-built-home', first)
  assert.notEqual(key, memoryKey('co-built-home', other))
  assert.notEqual(key, memoryKey('elsewhere', first))
  assert.notEqual(key, memoryKey('offline-copy/co-built-home', first))
})

test('an editable public role hides the local wardrobe without replacing the same pair on recompile', async () => {
  const { session } = await setup()
  const next = view(session).spec
  const initial = structuredClone(next)
  initial.character.actor = 'vrm'
  initial.character.appearance = { outfit: 'maple', iris: '#123456' }
  const publicRole = publicHomeCharacter(initial.character)
  assert.equal(publicRole.actor, 'anime-code')
  assert.equal(publicRole.appearance, undefined)
  assert.equal(initial.character.appearance.outfit, 'maple')
  next.meta.title = '另一种摆设'
  const live = retainHomeLook(initial, next)
  assert.equal(live.meta.title, next.meta.title)
  assert.equal(live.character.actor, 'vrm')
  assert.deepEqual(live.character.appearance, initial.character.appearance)
  assert.notEqual(live.character.appearance, initial.character.appearance)
  assert.equal(next.character.appearance, undefined)
  for (const role of ['userAvatar', 'aiCompanion'] as const) {
    const other = structuredClone(next)
    const config = homeConfig(other)!
    config[role].id = 'friend'
    other.widgets!.find((w) => w.id === 'home_console')!.config = config
    assert.equal(retainHomeLook(initial, other), other)
  }
  next.character.actor = 'turntable'
  assert.equal(retainHomeLook(initial, next), next)
})

test('default sharing drops personal appearance and business data while retaining the world keepsake', async () => {
  storage.clear()
  const { ir, session } = await setup()
  editHabitat(session, (spec) => {
    spec.character.actor = 'splat-gnm'
    spec.character.appearance = { preset: 'mint', outfit: 'breeze', iris: '#123456' }
    spec.ledger.push({
      id: 'private_bill',
      name: 'private-coffee',
      amount: 7,
      included: true,
      category: 'drink',
    })
  })
  const { profile, config } = await earned(session)
  storeMemories(memoryKey(ir.world.id!, config), profile)
  storage.set('private-wardrobe', 'wardrobe-secret')
  storage.set('private-binding', 'binding-secret')
  storage.set('private-model', 'private-model-secret')
  await install(session, ir, profile)
  const shared = shareHome(session, 'co-built-home', ir)
  const text = JSON.stringify(shared)
  assert.doesNotMatch(
    text,
    /private-coffee|private_bill|#123456|breeze|splat-gnm|sharedMemory|earned|wardrobe-secret|binding-secret|private-model-secret|apiKey/,
  )
  const opened = openHabitat(shared)
  const spec = view(opened.session).spec
  assert.equal(spec.character.actor, 'anime-code')
  assert.equal(spec.character.appearance, undefined)
  assert.deepEqual(spec.ledger, [])
  assert.equal(spec.widgets?.find((w) => w.id === 'window_hook')?.asset, profile.earned[0].asset)
  assert.equal(spec.envBindings.find((b) => b.id === nightLaw.id)?.when, nightLaw.when)
})
