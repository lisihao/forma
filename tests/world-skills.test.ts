import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig, homeSchema } from '../plugins/world-co-built-home/config'
import { mountHomeRoom } from '../plugins/world-co-built-home/room'
import { readHabitat, type HabitatView } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import {
  applyHomePatch,
  bindLampRemote,
  changeHome,
  nightLaw,
  roomRegistry,
  runHomeAction,
  shareHome,
} from '../src/habitat/home-runtime'
import { desk } from '../src/spatial/desk'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { planIntent } from '../src/world-planner/planner'
import { queryWorld } from '../src/world-query'
import {
  compileSkill,
  deleteSkill,
  invokeSkill,
  saveSkill,
  skillActivity,
  skillBookSchema,
  toggleSkill,
} from '../src/world-skills'
import { publicHub } from '../tools/world-compiler'

const source = parseWorldIR(world)
const action = (target: string, name: string, params = {}) => ({
  op: 'act',
  target,
  action: name,
  params,
})
const lamp = (on: boolean) => action('desk_lamp', 'toggle_light', { on })
const remote = (on: boolean) => action('desk_cup', 'lamp_remote', { on })
const night = { type: 'time_changed', to: 'night' } as const
const book = { type: 'entity_state_changed', target: 'desk_book', field: 'open', to: true } as const
async function setup(ir = source) {
  const { session } = openHabitat((await assembleAssets(ir, publicHub)).spec)
  const view = () => readHabitat(session.current)
  const config = () => homeConfig(view().spec)!
  const snapshot = () => roomRegistry(view()).snapshot()
  const activity = () => skillActivity(session)
  const plan = (text: string) => planIntent(session, ir, text, { hub: publicHub })
  async function preview(text: string) {
    const result = await plan(text)
    assert.equal(result.status, 'ok', result.status === 'ok' ? '' : result.reason)
    return result
  }
  return { session, view, config, snapshot, activity, plan, preview }
}

function mount(view: HabitatView) {
  const root = new THREE.Group()
  const lighting = {
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    fill: new THREE.DirectionalLight(),
    lamp: new THREE.PointLight(),
    sky: new THREE.Color(),
    fog: new THREE.Fog(0, 1, 10),
  }
  const home = mountHomeRoom({
    root,
    desk,
    view,
    signal: new AbortController().signal,
    request() {},
    lighting,
    furnish: () => ({
      group: new THREE.Group(),
      room: new THREE.Group(),
      table: new THREE.Group(),
      garden: new THREE.Group(),
      balance: new THREE.Group(),
    }),
  })
  return { root, lighting, home }
}

test('time proposal saves a grant and rule, not a lamp effect; live Three object survives move, trigger and undo', async (t) => {
  const { session, view, config, snapshot, activity, preview } = await setup()
  const { root, lighting, home } = mount(view())
  t.after(() => home.dispose())
  const cup = root.getObjectByName('desk_cup')!
  const uuid = cup.uuid
  const mesh = cup.getObjectByName('glazed-tea-cup')!
  const original = session.save()
  const draft = await preview('天黑时用茶杯把桌灯关掉')
  assert.deepEqual(draft.trigger, night)
  assert.deepEqual(session.save(), original)
  // The caller only owns a copy of the reviewed plan and event.
  draft.steps.length = 0
  Object.assign(draft.trigger!, { to: 'day' })
  const saved = draft.accept()
  assert.equal(session.revision, 1)
  assert.throws(() => draft.accept(), /过期/)
  const [rule] = config().skills!.items
  assert.deepEqual(rule.trigger, night)
  assert.deepEqual(rule.steps, [remote(false)])
  assert.deepEqual(config().entities?.remotes, ['desk_cup'])
  assert.equal(config().entities?.lampOn, true)
  assert.equal(activity().count, 0)
  const redo = saved.inverse!.apply().inverse
  assert.deepEqual(session.save(), original)
  redo.apply()
  const manual = saveSkill(session, { steps: [remote(true)] })
  const sync = () => {
    home.sync!(view())
    const rows = queryWorld(snapshot(), { kind: 'cup' })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, 'desk_cup')
    assert.deepEqual(
      root.getObjectsByProperty('name', 'desk_cup').map((node) => node.uuid),
      [uuid],
    )
    assert.deepEqual(
      root.getObjectsByProperty('name', 'glazed-tea-cup').map((node) => node.uuid),
      [mesh.uuid],
    )
    assert.deepEqual(cup.position.toArray(), rows[0].position)
  }
  const start = cup.position.toArray()
  ;(await preview('把陶杯搬到窗边矮柜')).accept()
  sync()
  assert.notDeepEqual(cup.position.toArray(), start)
  const moved = snapshot()
  changeHome(session, { time: 'dusk' })
  assert.deepEqual(snapshot(), moved)
  assert.equal(activity().count, 0)
  const beforeNight = session.save()
  changeHome(session, { time: 'night' })
  sync()
  assert.equal(lighting.lamp.intensity, 0)
  assert.equal(activity().count, 1)
  assert.deepEqual(activity().traces[0].steps, [
    { target: 'desk_cup', action: 'lamp_remote', on: 'window_shelf' },
  ])
  const dark = session.save()
  changeHome(session, { time: 'night' })
  assert.equal(activity().count, 1)
  assert.deepEqual(session.save(), dark)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), beforeNight)
  assert.ok(session.redo())
  assert.deepEqual(session.save(), dark)
  assert.equal(activity().count, 1)
  assert.equal(invokeSkill(session, manual.id).steps[0].on, 'window_shelf')
  sync()
  assert.ok(lighting.lamp.intensity > 0)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), dark)
  sync()
  assert.ok(session.redo())
  const beforeDay = snapshot()
  changeHome(session, { time: 'day' })
  assert.deepEqual(snapshot(), beforeDay)
  assert.equal(activity().count, 2)
})

test('strict public v1 grammar rejects coordinates, authority, duplicate IDs and malformed archived rules', async () => {
  const { config, session } = await setup()
  assert.equal(config().skills, undefined)
  const valid = compileSkill('switch', { steps: [remote(false)] }, { trigger: night })
  const invalid = [
    { ...valid, extra: true },
    { ...valid, timeGuard: 'morning' },
    { ...valid, guards: [{ id: 'desk_cup', near: { position: [0, 0, 0], radius: 2 } }] },
    { ...valid, trigger: { ...night, to: 'morning' } },
    { ...valid, trigger: { ...night, from: 'night' } },
    { ...valid, trigger: { ...book, field: 'lod' } },
    { ...valid, trigger: { ...book, field: 'appearance' } },
    { ...valid, trigger: { ...book, actor: 'stranger' } },
    { ...valid, trigger: { ...book, to: { script: 'bad' } } },
    ...[
      { ...remote(false), params: { apiKey: 'private' } },
      { ...remote(false), params: { position: [1, 2, 3] } },
      { ...remote(false), params: { origin: 'room' } },
      { ...remote(false), params: { on: true, settings: {} } },
      { ...remote(false), target: { kind: 'cup', limit: 1 } },
      { ...remote(false), target: { near: { position: [0, 0, 0], radius: 1 } } },
      { ...remote(false), reach: false },
      { ...remote(false), effect: {} },
      { op: 'attach_capability', target: 'desk_cup', capability: 'lamp_remote' },
      { op: 'assemble_asset', asset: 'asset://forma/star-lantern@1' },
      { op: 'clarify', question: 'which?' },
    ].map((step) => ({ ...valid, steps: [step] })),
  ]
  for (const item of invalid)
    assert.equal(skillBookSchema.safeParse({ version: 1, items: [item] }).success, false)
  for (const skills of [
    { version: 2, items: [valid] },
    { version: 1, items: [valid, valid] },
    { version: 1, items: invalid },
  ]) {
    assert.equal(homeSchema.safeParse({ ...config(), skills }).success, false)
    const ir = structuredClone(world)
    Object.assign(ir.objects[0].config, { skills })
    assert.throws(() => parseWorldIR(ir), /World IR/)
  }
  const archive = session.save()
  assert.throws(
    () =>
      saveSkill(session, {
        get steps() {
          throw Error('unsafe read')
        },
      }),
    /访问器/,
  )
  assert.throws(() =>
    saveSkill(session, { steps: [remote(true), { op: 'propose_creation', item: 'x' }] }),
  )
  assert.throws(() =>
    saveSkill(session, {
      steps: [{ op: 'attach_capability', target: 'desk_cup', capability: 'lamp_remote' }],
    }),
  )
  assert.deepEqual(session.save(), archive)
  assert.equal(session.revision, 0)
})

test('night reading requires the book opening edge, preserves the original cup and accepts legacy archives', async () => {
  const { session, config, snapshot, activity, preview } = await setup()
  const old = compileSkill('legacy', { steps: [lamp(false)] }, { trigger: night })
  assert.deepEqual(skillBookSchema.parse({ version: 1, items: [old] }).items[0], old)
  assert.throws(() =>
    compileSkill('bad', { steps: [lamp(false)] }, { timeGuard: 'morning' as 'night' }),
  )
  assert.throws(() =>
    compileSkill(
      'bad',
      { steps: [lamp(false)] },
      {
        trigger: { ...book, timeGuard: 'morning' } as typeof book,
      },
    ),
  )
  assert.throws(
    () =>
      compileSkill(
        'bad',
        { steps: [lamp(false)] },
        {
          trigger: { ...book, timeGuard: 'day' } as typeof book,
          timeGuard: 'night',
        },
      ),
    /时间条件冲突/,
  )
  const initial = snapshot()
  const draft = await preview('以后晚上我翻开书，就用这只杯子把灯点亮')
  assert.deepEqual(draft.trigger, {
    ...book,
    actor: 'userAvatar',
    timeGuard: 'night',
    executor: 'aiCompanion',
  })
  assert.deepEqual(snapshot(), initial)
  draft.accept()
  const rule = config().skills!.items[0]
  assert.deepEqual(rule.trigger, { ...book, actor: 'userAvatar' })
  assert.equal(rule.timeGuard, 'night')
  assert.deepEqual(rule.steps, [action('desk_cup', 'approach'), remote(true)])
  assert.deepEqual(snapshot().entities.find((e) => e.id === 'desk_lamp')?.state.on, true)
  assert.equal(activity().count, 0)
  runHomeAction(session, { target: 'desk_lamp', action: 'toggle_light', params: { on: false } })
  for (const time of ['day', 'dusk'] as const) {
    changeHome(session, { time })
    const revision = session.revision
    assert.equal(runHomeAction(session, { target: 'desk_book', action: 'open_book' }).status, 'ok')
    assert.equal(session.revision, revision + 1)
    assert.equal(activity().count, 0)
    assert.equal(config().entities?.lampOn, false)
    if (time === 'day') runHomeAction(session, { target: 'desk_book', action: 'close_book' })
  }
  changeHome(session, { time: 'night' })
  assert.equal(activity().count, 0)
  assert.equal(config().entities?.lampOn, false)
  editHabitat(session, (spec) => {
    spec.character.actor = 'vrm'
  })
  assert.equal(
    runHomeAction(session, {
      target: 'desk_cup',
      action: 'move_to_surface',
      params: { surfaceId: 'window_shelf' },
    }).status,
    'ok',
  )
  const archive = shareHome(session, 'co-built-home', source)
  const reopened = openHabitat(archive).session
  const restored = () => homeConfig(readHabitat(reopened.current).spec)!
  assert.equal(restored().entities?.lampOn, false)
  assert.equal(skillActivity(reopened).count, 0)
  assert.equal(runHomeAction(reopened, { target: 'desk_book', action: 'approach' }).status, 'ok')
  assert.equal(runHomeAction(reopened, { target: 'desk_book', action: 'close_book' }).status, 'ok')
  assert.equal(runHomeAction(reopened, { target: 'desk_book', action: 'open_book' }).status, 'ok')
  assert.equal(skillActivity(reopened).count, 1)
  assert.equal(skillActivity(reopened).traces[0].status, 'ok')
  assert.equal(skillActivity(reopened).traces[0].steps[1].on, 'window_shelf')
  assert.deepEqual(
    skillActivity(reopened).traces[0].steps.map((step) => [step.target, step.action]),
    [
      ['desk_cup', 'approach'],
      ['desk_cup', 'lamp_remote'],
    ],
  )
  assert.equal(restored().entities?.lampOn, true)
  runHomeAction(reopened, { target: 'desk_book', action: 'open_book' })
  assert.equal(skillActivity(reopened).count, 1)
})

test('only enabled, present rules match an exact edge; lifecycle edits have independent history', async () => {
  const { session, config, snapshot, activity, preview, plan } = await setup()
  const cancelled = await preview('黄昏时关掉桌灯')
  assert.ok(cancelled.cancel())
  assert.throws(() => cancelled.accept(), /过期/)
  assert.equal((await plan('当茶杯神秘变化时关掉桌灯')).status, 'precondition_failed')
  assert.equal((await plan('天黑时不要打开桌灯')).status, 'precondition_failed')
  assert.equal(session.revision, 0)
  const saved = saveSkill(session, { steps: [lamp(false)] }, { trigger: { ...night, from: 'dusk' } })
  const installed = session.save()
  assert.ok(session.undo())
  assert.equal(config().skills, undefined)
  assert.ok(session.redo())
  assert.deepEqual(session.save(), installed)
  toggleSkill(session, saved.id)
  assert.equal(config().skills!.items[0].enabled, false)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), installed)
  assert.ok(session.redo())
  const start = snapshot()
  const thruNight = () => {
    changeHome(session, { time: 'dusk' })
    changeHome(session, { time: 'night' })
    assert.equal(activity().count, 0)
    assert.deepEqual(snapshot(), start)
    changeHome(session, { time: 'day' })
  }
  thruNight()
  toggleSkill(session, saved.id)
  const enabled = session.save()
  deleteSkill(session, saved.id)
  assert.equal(config().skills, undefined)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), enabled)
  assert.ok(session.redo())
  thruNight()
  saveSkill(session, { steps: [lamp(false)] }, { trigger: { ...night, from: 'dusk' } })
  changeHome(session, { time: 'night' })
  assert.equal(activity().count, 0)
  assert.deepEqual(snapshot(), start)
  changeHome(session, { time: 'dusk' })
  changeHome(session, { time: 'night' })
  assert.equal(activity().count, 1)
  assert.equal(config().entities?.lampOn, false)
})

test('undo of a grant never re-grants it, and later failed steps discard earlier changes and movement', async () => {
  const { session, snapshot, activity } = await setup()
  const plan = {
    steps: [action('desk_book', 'approach'), action('desk_book', 'open_book'), remote(false)],
  }
  const manual = saveSkill(session, plan)
  saveSkill(session, plan, { trigger: night })
  bindLampRemote(session, 'desk_cup')
  assert.ok(session.undo())
  const before = session.save()
  const old = snapshot()
  const revision = session.revision
  const trace = invokeSkill(session, manual.id)
  assert.equal(trace.status, 'missing_capability')
  assert.deepEqual(trace.changed, [])
  assert.deepEqual(snapshot(), old)
  assert.deepEqual(session.save(), before)
  assert.equal(session.revision, revision)
  assert.equal(session.canRedo, true)
  changeHome(session, { time: 'night' })
  assert.deepEqual(snapshot(), old)
  assert.equal(activity().traces[0].status, 'missing_capability')
  assert.deepEqual(activity().traces[0].changed, [])
  assert.equal(session.status, 'idle')
  const far = saveSkill(session, { steps: [action('reading_chair', 'sit')] })
  const prior = session.save()
  assert.equal(invokeSkill(session, far.id).status, 'unreachable')
  assert.deepEqual(session.save(), prior)
  assert.deepEqual(snapshot(), old)
})

test('steps query their preceding draft; a missing or ambiguous selector never picks the first result', async () => {
  const { session, config, snapshot } = await setup()
  bindLampRemote(session, 'desk_cup')
  const skill = saveSkill(session, {
    steps: [
      action('desk_cup', 'move_to_surface', { surfaceId: 'window_shelf' }),
      { op: 'query', target: { kind: 'cup', near: { id: 'window_shelf', radius: 0.5 } } },
      { ...remote(false), target: { kind: 'cup', relation: { kind: 'on', targetId: 'window_shelf' } } },
    ],
  })
  const initial = session.save()
  const ok = invokeSkill(session, skill.id)
  assert.equal(ok.status, 'ok')
  assert.deepEqual(
    ok.steps.map((s) => s.on),
    ['study_desk', 'window_shelf', 'window_shelf'],
  )
  assert.equal(config().entities?.lampOn, false)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), initial)
  assert.ok(session.redo())
  const before = snapshot()
  for (const [target, status] of [
    [{ kind: 'surface' }, 'ambiguous'],
    [{ kind: 'cup', relation: { targetId: 'study_desk' } }, 'not_found'],
  ] as const) {
    const example = saveSkill(session, { steps: [{ op: 'query', target }] })
    assert.equal(invokeSkill(session, example.id).status, status)
    assert.deepEqual(snapshot(), before)
  }
})

test('entity edges from query, planner and manual skills settle once, including cyclic rules and programmatic undo', async () => {
  const { session, config, snapshot, activity, preview } = await setup()
  const rule = await preview('当书本翻开时关掉桌灯')
  assert.deepEqual(rule.trigger, book)
  rule.accept()
  saveSkill(
    session,
    { steps: [lamp(true)] },
    { trigger: { type: 'entity_state_changed', target: 'desk_lamp', field: 'on', to: false } },
  )
  saveSkill(
    session,
    { steps: [lamp(false)] },
    { trigger: { type: 'entity_state_changed', target: 'desk_lamp', field: 'on', to: true } },
  )
  const use = saveSkill(session, { steps: [action('desk_book', 'open_book')] })
  const before = snapshot()
  const after = () => {
    assert.equal(config().entities?.open, true)
    assert.equal(config().entities?.lampOn, false)
    const batch = activity().traces
    assert.equal(new Set(batch.map((t) => t.id)).size, batch.length)
    assert.deepEqual(
      batch.slice(-3).map((t) => t.steps[0].action),
      ['toggle_light', 'toggle_light', 'toggle_light'],
    )
  }
  const request = { target: 'desk_book', action: 'open_book' }
  const result = runHomeAction(session, request)
  assert.equal(result.status, 'ok')
  after()
  assert.equal(activity().count, 3)
  applyHomePatch(session, result.inverse)
  assert.deepEqual(snapshot(), before)
  assert.equal(activity().count, 3)
  const draft = await preview('翻开书本')
  assert.equal(activity().count, 3)
  const accepted = draft.accept()
  after()
  assert.equal(activity().count, 6)
  assert.equal(accepted.readback.find((e) => e.id === 'desk_lamp')?.state.on, false)
  accepted.inverse!.apply()
  assert.deepEqual(snapshot(), before)
  const revision = session.revision
  assert.equal(invokeSkill(session, use.id).status, 'ok')
  after()
  assert.equal(session.revision, revision + 1)
  assert.equal(activity().count, 10)
  assert.ok(session.undo())
  assert.deepEqual(snapshot(), before)
  assert.ok(session.redo())
  after()
  assert.equal(activity().count, 10)
})

test('the original night law, new rules and shareable IR round-trip together without local history or appearance', async () => {
  const ir = structuredClone(source)
  ir.objects.push({
    kind: 'asset',
    id: 'window_hook',
    asset: 'asset://forma/star-lantern@1',
    position: [0, 0],
  })
  ir.laws.push({ ...nightLaw })
  const { session, view, config, activity, preview } = await setup(ir)
  editHabitat(session, (s) => {
    s.character.actor = 'vrm'
    s.character.appearance = { outfit: 'maple', iris: '#123456' }
  })
  ;(await preview('入夜时用杯子关灯')).accept()
  saveSkill(
    session,
    { steps: [action('desk_book', 'open_book')] },
    {
      trigger: { type: 'entity_state_changed', target: 'window_keepsake', field: 'glowing', to: true },
    },
  )
  changeHome(session, { time: 'night' })
  assert.equal(activity().count, 2)
  assert.equal(config().entities?.lampOn, false)
  assert.equal(config().entities?.open, true)
  assert.equal(view().environment.lampGlow, 1)
  assert.equal(view().spec.envBindings.filter((b) => b.id === nightLaw.id).length, 1)
  const shared = shareHome(session, 'co-built-home', ir)
  assert.doesNotMatch(
    JSON.stringify(shared),
    /#123456|maple|入夜时用杯子|sharedMemory|apiKey|elapsedMs|inputTokens|outputTokens/,
  )
  const opened = openHabitat(shared)
  assert.equal(opened.session.canUndo, false)
  assert.equal(skillActivity(opened.session).count, 0)
  const restored = homeConfig(readHabitat(opened.session.current).spec)!
  assert.deepEqual(restored, config())
  const rebuilt = await assembleAssets(parseWorldIR(shared.worldIR), publicHub)
  assert.deepEqual(homeConfig(rebuilt.spec), restored)
  assert.equal(rebuilt.spec.character.actor, 'anime-code')
  assert.equal(rebuilt.spec.character.appearance, undefined)
  changeHome(opened.session, { time: 'day' })
  assert.equal(readHabitat(opened.session.current).environment.lampGlow, 0)
  assert.equal(skillActivity(opened.session).count, 0)
})

test('rule authoring validates the contract now and checks changing preconditions only at the event', async () => {
  const { session, preview, config, activity, snapshot } = await setup()
  const ordinary = await preview('同时查看书本')
  assert.equal(ordinary.trigger, undefined)
  ordinary.accept()
  assert.equal(config().skills, undefined)
  const open = await preview('打开书本')
  open.accept()
  const before = snapshot()
  const rule = await preview('当书本合上时，翻开书本')
  assert.deepEqual(rule.trigger, { ...book, to: false })
  rule.accept()
  assert.deepEqual(snapshot(), before)
  assert.equal(activity().count, 0)
  const saved = session.save()
  const result = runHomeAction(session, { target: 'desk_book', action: 'close_book' })
  assert.equal(result.status, 'ok')
  assert.equal(activity().count, 1)
  assert.equal(config().entities?.open, true)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), saved)
  const bad = await planIntent(session, source, '天黑时关掉桌灯', {
    mode: {
      source: 'replay',
      plan: { steps: [action('desk_lamp', 'toggle_light', { on: 'invalid' })] },
    },
  })
  assert.equal(bad.status, 'precondition_failed')
  assert.deepEqual(session.save(), saved)
  const outOfReach = await preview('入夜时坐到休闲椅上')
  outOfReach.accept()
  changeHome(session, { time: 'night' })
  assert.equal(activity().traces[0].status, 'unreachable')
  assert.deepEqual(snapshot(), before)
})

test('qualified clauses tolerate punctuation but an incomplete personal edge is never a clock action', async () => {
  const { preview, plan, session } = await setup()
  for (const [text, timeGuard, actor] of [
    ['以后晚上，我翻开书，就用杯子把桌灯打开', 'night', 'userAvatar'],
    ['以后傍晚我翻开书本时，就用茶杯把灯点亮。', 'dusk', 'userAvatar'],
    ['白天当书本翻开时用茶杯打开桌灯', 'day', undefined],
    ['以后晚上翻开书，就用这只杯子把灯点亮', 'night', undefined],
    ['以后晚上伴侣翻开书，就用这只杯子把灯点亮', 'night', 'aiCompanion'],
    ['夜晚我翻开书就用这只杯子把灯点亮', 'night', 'userAvatar'],
  ] as const) {
    const draft = await preview(text)
    assert.deepEqual(draft.trigger, {
      ...book,
      ...(actor && { actor }),
      timeGuard,
      executor: 'aiCompanion',
    })
    assert.equal('actor' in draft.trigger!, actor !== undefined)
    assert.deepEqual(
      draft.steps.filter((s) => s.op === 'act').map((s) => s.action),
      ['approach', 'lamp_remote'],
    )
    draft.cancel()
  }
  for (const text of [
    '以后晚上我翻开书',
    '以后晚上伴侣翻开书',
    '晚上我翻开书，',
    '晚上我翻开矮柜，就开灯',
  ]) {
    const result = await plan(text)
    assert.notEqual(result.status, 'ok')
    assert.equal(session.status, 'idle')
  }
  const clock = await preview('天黑时翻开书本，然后关灯')
  assert.deepEqual(clock.trigger, night)
  clock.cancel()
  assert.equal(session.revision, 0)
})

test('manual time and entity guards are conjunctive, and neither refusal creates history', async () => {
  const { session, config } = await setup()
  const rule = saveSkill(
    session,
    { steps: [lamp(false)] },
    {
      timeGuard: 'dusk',
      guards: [{ id: 'desk_book', state: { open: true } }],
    },
  )
  const refused = () => {
    const before = session.save(),
      revision = session.revision
    const trace = invokeSkill(session, rule.id)
    assert.equal(trace.status, 'precondition_failed')
    assert.deepEqual(trace.changed, [])
    assert.deepEqual(session.save(), before)
    assert.equal(session.revision, revision)
  }
  refused()
  changeHome(session, { time: 'dusk' })
  refused()
  runHomeAction(session, { target: 'desk_book', action: 'open_book' })
  changeHome(session, { time: 'day' })
  refused()
  changeHome(session, { time: 'dusk' })
  assert.equal(invokeSkill(session, rule.id).status, 'ok')
  assert.equal(config().entities?.lampOn, false)
})

test('trigger actor is separate from executor; companion opening the book never fires user-authored "I open"', async () => {
  // 1. User-specific night reading rule ("我翻开书"): companion opening book must NOT fire it.
  {
    const { session, config, activity, preview } = await setup()
    changeHome(session, { time: 'night' })
    runHomeAction(session, { target: 'desk_lamp', action: 'approach' })
    runHomeAction(session, { target: 'desk_lamp', action: 'toggle_light', params: { on: false } })
    const draft = await preview('以后晚上我翻开书，就用这只杯子把灯点亮')
    assert.deepEqual(draft.trigger, {
      ...book,
      actor: 'userAvatar',
      timeGuard: 'night',
      executor: 'aiCompanion',
    })
    draft.accept()
    saveSkill(
      session,
      {
        steps: [
          action('desk_book', 'approach'),
          action('desk_book', 'open_book'),
        ],
      },
      {
        executor: 'aiCompanion',
        trigger: { type: 'entity_state_changed', target: 'turntable_player', field: 'playing', to: true },
      },
    )
    assert.equal(runHomeAction(session, { target: 'turntable_player', action: 'approach' }).status, 'ok')
    assert.equal(
      runHomeAction(session, {
        target: 'turntable_player',
        action: 'toggle_turntable',
        params: { playing: true },
      }).status,
      'ok',
    )
    assert.equal(config().entities?.open, true)
    assert.equal(config().entities?.lampOn, false)
    assert.equal(activity().count, 1)
    assert.equal(activity().traces[0].executor, 'aiCompanion')
    assert.equal(activity().traces[0].status, 'ok')

    // User closing and reopening the book at night DOES fire the rule once.
    assert.equal(runHomeAction(session, { target: 'desk_book', action: 'approach' }).status, 'ok')
    assert.equal(runHomeAction(session, { target: 'desk_book', action: 'close_book' }).status, 'ok')
    assert.equal(activity().count, 1)
    assert.equal(runHomeAction(session, { target: 'desk_book', action: 'open_book' }).status, 'ok')
    assert.equal(config().entities?.lampOn, true)
    assert.equal(activity().count, 2)
    const fired = activity().traces.at(-1)!
    assert.deepEqual(fired.trigger, { ...book, actor: 'userAvatar' })
    assert.equal(fired.executor, 'aiCompanion')
    assert.equal(fired.status, 'ok')
  }

  // 2. Subjectless rule (omitting "我") stays wildcard and matches companion-opened book.
  {
    const { session, config, activity, preview } = await setup()
    changeHome(session, { time: 'night' })
    runHomeAction(session, { target: 'desk_lamp', action: 'approach' })
    runHomeAction(session, { target: 'desk_lamp', action: 'toggle_light', params: { on: false } })
    const draft = await preview('以后晚上翻开书，就用这只杯子把灯点亮')
    assert.equal('actor' in draft.trigger!, false)
    draft.accept()
    assert.equal('actor' in config().skills!.items[0].trigger, false)
    saveSkill(
      session,
      {
        steps: [
          action('desk_book', 'approach'),
          action('desk_book', 'open_book'),
        ],
      },
      {
        executor: 'aiCompanion',
        trigger: { type: 'entity_state_changed', target: 'turntable_player', field: 'playing', to: true },
      },
    )
    runHomeAction(session, { target: 'turntable_player', action: 'approach' })
    runHomeAction(session, {
      target: 'turntable_player',
      action: 'toggle_turntable',
      params: { playing: true },
    })
    assert.equal(config().entities?.open, true)
    assert.equal(config().entities?.lampOn, true)
    assert.equal(activity().count, 2)
    assert.ok(activity().traces.every((t) => t.executor === 'aiCompanion' && t.status === 'ok'))
  }

  // 3. Explicit aiCompanion trigger (timed and untimed) ignores user edges and matches companion edges.
  {
    const { session, config, activity, preview } = await setup()
    changeHome(session, { time: 'night' })
    runHomeAction(session, { target: 'desk_lamp', action: 'approach' })
    runHomeAction(session, { target: 'desk_lamp', action: 'toggle_light', params: { on: false } })
    const timed = await preview('以后晚上伴侣翻开书，就用这只杯子把灯点亮')
    assert.deepEqual(timed.trigger, {
      ...book,
      actor: 'aiCompanion',
      timeGuard: 'night',
      executor: 'aiCompanion',
    })
    timed.accept()
    const untimedUser = await preview('当我翻开书时关掉桌灯')
    assert.deepEqual(untimedUser.trigger, { ...book, actor: 'userAvatar' })
    untimedUser.cancel()
    const untimedCompanion = await preview('当伴侣翻开书时关掉桌灯')
    assert.deepEqual(untimedCompanion.trigger, { ...book, actor: 'aiCompanion' })
    untimedCompanion.accept()

    // User opens book: neither aiCompanion rule fires.
    runHomeAction(session, { target: 'desk_book', action: 'approach' })
    runHomeAction(session, { target: 'desk_book', action: 'open_book' })
    assert.equal(activity().count, 0)
    assert.equal(config().entities?.lampOn, false)
    runHomeAction(session, { target: 'desk_book', action: 'close_book' })

    // Move user to the lamp so the user-executed untimedCompanion rule is in reach when it cascades.
    runHomeAction(session, { target: 'desk_lamp', action: 'approach' })

    // Companion manually invokes a skill opening the book: both aiCompanion rules fire in order.
    const companionOpen = saveSkill(
      session,
      { steps: [action('desk_book', 'approach'), action('desk_book', 'open_book')] },
      { executor: 'aiCompanion' },
    )
    assert.equal(invokeSkill(session, companionOpen.id).status, 'ok')
    assert.equal(activity().count, 3)
    assert.ok(activity().traces.every((t) => t.status === 'ok'))
    assert.deepEqual(
      activity().traces.slice(1).map((t) => t.trigger),
      [
        { ...book, actor: 'aiCompanion' },
        { ...book, actor: 'aiCompanion' },
      ],
    )
    assert.equal(config().entities?.lampOn, false)
  }

  // 4. Environment-driven state change (night law lighting window keepsake) ignores userAvatar trigger.
  {
    const ir = structuredClone(source)
    ir.objects.push({
      kind: 'asset',
      id: 'window_hook',
      asset: 'asset://forma/star-lantern@1',
      position: [0, 0],
    })
    ir.laws.push({ ...nightLaw })
    const { session, view, snapshot, activity } = await setup(ir)
    saveSkill(
      session,
      { steps: [action('desk_book', 'open_book')] },
      {
        trigger: {
          type: 'entity_state_changed',
          target: 'window_keepsake',
          field: 'glowing',
          to: true,
          actor: 'userAvatar',
        },
      },
    )
    changeHome(session, { time: 'night' })
    assert.equal(view().environment.lampGlow, 1)
    assert.equal(activity().count, 0)
    assert.equal(snapshot().entities.find((e) => e.id === 'desk_book')?.state.open, false)
  }
})
