import assert from 'node:assert/strict'
import { test } from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { mountPilot } from '../plugins/actor-anime-code/index'
import { pilotFixture } from '../plugins/actor-anime-code/fixture'
import { plugins } from '../src/plugins/catalog'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { appearanceSchema, readLook, writeLook } from '../src/composer/appearance'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import {
  CompanionLooks,
  editableLook,
  fittingDraft,
  lookIdentity,
  lookScope,
} from '../src/habitat/companion-looks'
import { publicHomeCharacter, retainHomeLook, shareHome } from '../src/habitat/home-runtime'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { publicHub } from '../tools/world-compiler'

const legacy = {
  preset: 'mint',
  iris: '#123456',
  hair: '#abcdef',
  highlight: '#654321',
  outfit: 'breeze',
  pistol: true,
} as const
const look = {
  ...legacy,
  morphs: { cheekWidth: 0.5, waistCurve: -0.4 },
  garments: { outerwear: 'cropped-jacket', accessory: 'hair-clip' },
  profileId: 'privateProfile',
} as const
async function setup() {
  const ir = parseWorldIR(structuredClone(world))
  const { spec } = await assembleAssets(ir, publicHub)
  return { ir, session: openHabitat(spec).session }
}
const view = (session: Awaited<ReturnType<typeof setup>>['session']) =>
  readHabitat(session.current).spec

test('legacy fields, bounded extension, isolated adapters and private archive round-trip', async () => {
  assert.deepEqual(appearanceSchema.parse(legacy), legacy)
  for (const bad of [
    { version: 2 },
    { morphs: { cheekWidth: NaN } },
    { morphs: { cheekWidth: Infinity } },
    { garments: { outerwear: '../coat' } },
    { profileId: 'constructor' },
    { adapterData: { vrm: { unknown: true } } },
    { extra: 1 },
  ])
    assert.equal(appearanceSchema.safeParse(bad).success, false)
  assert.deepEqual(appearanceSchema.parse({ morphs: { cheekWidth: 9, waistCurve: -3 } }).morphs, {
    cheekWidth: 1,
    waistCurve: -1,
  })
  const isolated = { adapterData: { vrm: { parameters: { shading: 'paper', scale: 0.5 } } } }
  const updated = writeLook(isolated, { iris: '#abc012' }, 'vrm')
  assert.deepEqual(updated.adapterData?.vrm.parameters, isolated.adapterData.vrm.parameters)
  assert.deepEqual(readLook(updated, 'vrm'), { iris: '#abc012' })
  assert.deepEqual(readLook(updated), {})
  const first = writeLook(legacy, look)
  const switched = writeLook(first, { morphs: { other: 0.3 } }, 'vrm')
  assert.deepEqual(readLook(switched, 'vrm'), { morphs: { other: 0.3 } })
  assert.deepEqual(readLook(switched), look)
  const back = writeLook(switched, { ...look, morphs: { cheekWidth: -0.2 } })
  assert.deepEqual(readLook(back, 'vrm'), readLook(switched, 'vrm'))
  const { ir, session } = await setup()
  editHabitat(session, (spec) => {
    spec.character.appearance = back
  })
  const live = liveWorldIR(ir, view(session), 'co-built-home')
  assert.deepEqual(parseWorldIR(JSON.parse(JSON.stringify(live))).world.character.appearance, back)
  const reopened = openHabitat(
    JSON.parse(JSON.stringify(saveHabitat(session, 'co-built-home', { worldIR: live }))),
  )
  assert.deepEqual(view(reopened.session).character.appearance, back)
  assert.deepEqual(reopened.worldIR?.world.character.appearance, back)
})

test('registered actor descriptors expose actual controls and restricted actors expose no dead sliders', () => {
  const descriptor = editableLook(plugins.actors.get('anime-code')?.customize)!
  assert.deepEqual(
    descriptor.morphGroups.flatMap((group) => group.sliders.map((slider) => slider.id)),
    ['cheekWidth', 'jawContour', 'eyeShape', 'shoulderWidth', 'waistCurve'],
  )
  for (const slider of descriptor.morphGroups.flatMap((group) => group.sliders)) {
    assert.ok(slider.min < slider.default && slider.default < slider.max && slider.step > 0)
  }
  assert.deepEqual(
    descriptor.garmentSlots.map((slot) => slot.id),
    ['outerwear', 'accessory'],
  )
  assert.deepEqual(
    descriptor.garmentSlots[0].options.map((option) => option.id),
    ['long-coat', 'cropped-jacket'],
  )
  assert.deepEqual(
    descriptor.colors.map((color) => color.id),
    ['iris', 'hair', 'highlight'],
  )
  assert.equal(editableLook(plugins.actors.get('vrm')!.customize), undefined)
  assert.equal(editableLook(descriptor, false), undefined)
  assert.deepEqual(
    editableLook(descriptor, { ...descriptor.capabilities, morphs: false })?.morphGroups,
    [],
  )
  const limited = editableLook({
    ...descriptor,
    capabilities: { preview: true, morphs: false, garments: false, colors: false, presets: false },
  })!
  assert.deepEqual(
    [limited.morphGroups, limited.garmentSlots, limited.colors, limited.presets, limited.palette],
    [[], [], [], [], []],
  )
  assert.equal(
    editableLook({ ...descriptor, capabilities: { ...descriptor.capabilities, preview: false } }),
    undefined,
  )
})

test('fitting is ephemeral until one atomic commit; stale drafts cannot write', async () => {
  const { session } = await setup()
  const before = session.save(),
    revision = session.revision
  const previews: unknown[] = []
  const draft = fittingDraft(session, view(session).character.appearance, (value) =>
    previews.push(value),
  )
  draft.change({ morphs: { cheekWidth: 0.2 } })
  draft.change(look)
  draft.compare(true)
  assert.equal(draft.phase, 'original')
  assert.equal(draft.apply(), false)
  draft.compare(false)
  assert.equal(draft.phase, 'preview')
  assert.deepEqual(session.save(), before)
  assert.equal(session.revision, revision)
  draft.cancel()
  assert.deepEqual(session.save(), before)
  assert.equal(draft.apply(), false)
  draft.change(look)
  assert.equal(draft.apply(), true)
  assert.equal(session.revision, revision + 1)
  assert.deepEqual(readLook(view(session).character.appearance), look)
  assert.equal(session.undo(), true)
  assert.deepEqual(session.save(), before)
  assert.equal(session.redo(), true)
  assert.deepEqual(readLook(view(session).character.appearance), look)
  const stale = fittingDraft(session, view(session).character.appearance, (value) =>
    previews.push(value),
  )
  stale.change({ morphs: { cheekWidth: -1 } })
  editHabitat(session, (spec) => {
    spec.meta.title = 'new title'
  })
  const changed = session.save(),
    count = previews.length
  stale.change(look)
  stale.compare(false)
  stale.cancel()
  assert.equal(stale.apply(), false)
  assert.equal(previews.length, count)
  assert.deepEqual(session.save(), changed)
})

test('named local looks isolate roles, file contents and errors; switching survives reopen and deletion', async () => {
  const { session } = await setup()
  const identity = lookIdentity(view(session))
  const scope = await lookScope('file contents A', '/room.html')
  assert.equal(scope, await lookScope('file contents A', '/room.html'))
  assert.notEqual(scope, await lookScope('file contents B', '/room.html'))
  assert.notEqual(scope, await lookScope('file contents A', '/other.html'))
  assert.notEqual(
    await lookScope('same world', '/room.html', ['model A']),
    await lookScope('same world', '/room.html', ['model B']),
  )
  const map = new Map<string, string>()
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
  const companion = new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', storage)
  const avatar = new CompanionLooks(scope, identity, 'anime-code', 'userAvatar', storage)
  const a = companion.save('Long', { garments: { outerwear: 'long-coat' } })
  const b = companion.save('Short', look)
  avatar.save('Mine', { morphs: { cheekWidth: -0.8 } })
  companion.activate(a.look)
  companion.activate(b.look)
  const reopened = new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', storage)
  assert.deepEqual(reopened.active, b.look)
  assert.deepEqual(
    reopened.items.map((item) => item.name),
    ['Long', 'Short'],
  )
  assert.deepEqual(
    new CompanionLooks(scope, identity, 'anime-code', 'userAvatar', storage).items.map(
      (item) => item.name,
    ),
    ['Mine'],
  )
  reopened.remove(b.look.profileId)
  assert.deepEqual(
    new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', storage).items.map(
      (item) => item.name,
    ),
    ['Long'],
  )
  assert.equal(reopened.active?.profileId, undefined)
  const failing = new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', {
    getItem: storage.getItem,
    setItem() {
      throw Error('quota')
    },
  })
  assert.throws(() => failing.save('Failed', look), /保存失败/)
  assert.deepEqual(failing.items, reopened.items)
  assert.deepEqual(
    new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', storage).items,
    reopened.items,
  )
  const unreadable = new CompanionLooks(scope, identity, 'anime-code', 'aiCompanion', {
    getItem() {
      throw Error('denied')
    },
    setItem() {
      throw Error('unexpected')
    },
  })
  assert.match(unreadable.warning, /不可读/)
  unreadable.save('Memory only', look)
  assert.equal(unreadable.items.length, 1)
})

test('public projection strips private appearance everywhere while retaining matching identities locally', async () => {
  const { ir, session } = await setup()
  const privateAppearance = writeLook(
    writeLook(undefined, look),
    { morphs: { privateMarker: 0.6 }, profileId: 'secretAdapter' },
    'privateRig',
  )
  editHabitat(session, (spec) => {
    spec.character.actor = 'vrm'
    spec.character.appearance = privateAppearance
  })
  const initial = view(session)
  const publicRole = publicHomeCharacter(initial.character)
  assert.equal(publicRole.actor, 'anime-code')
  assert.equal(publicRole.appearance, undefined)
  const shared = shareHome(session, 'co-built-home', ir)
  const text = JSON.stringify(shared)
  assert.doesNotMatch(
    text,
    /privateProfile|privateMarker|secretAdapter|privateRig|cropped-jacket|#123456|"vrm"/,
  )
  const next = view(openHabitat(shared).session)
  const restored = retainHomeLook(initial, next)
  assert.deepEqual(restored.character.appearance, privateAppearance)
  assert.equal(restored.character.actor, 'vrm')
  assert.deepEqual(homeConfig(restored), homeConfig(initial))
  assert.notEqual(restored.character.appearance, initial.character.appearance)
  for (const role of ['aiCompanion', 'userAvatar'] as const) {
    const other = structuredClone(next)
    const config = homeConfig(other)!
    config[role].id = 'another_identity'
    other.widgets!.find((widget) => widget.id === 'home_console')!.config = config
    assert.equal(retainHomeLook(initial, other), other)
  }
})

test('a draft during decode, its cancellation and a later update share a single pilot and ink pass', async (t) => {
  const { session } = await setup()
  const { ctx, body, requests, errors } = await pilotFixture()
  const actor = mountPilot(ctx, async () => body)
  t.after(() => actor.dispose())
  const base = readHabitat(session.current)
  base.spec.character.appearance = { outfit: 'tide' }
  actor.update(base)
  actor.previewAppearance!(look)
  await Promise.resolve()
  assert.deepEqual(errors, [])
  assert.deepEqual(actor.capabilities!(), plugins.actors.get('anime-code')?.customize?.capabilities)
  assert.equal(ctx.root.children.length, 1)
  const visible = (name: string, value: boolean) => {
    for (const part of [name, name + ' outline'])
      assert.equal(ctx.root.getObjectByName(part)?.visible, value, part)
  }
  visible('Coat', false)
  visible('cropped-jacket', true)
  visible('hair-clip', true)
  visible('Pistol', true)
  actor.previewAppearance!({
    ...look,
    pistol: false,
    garments: { outerwear: 'cropped-jacket', accessory: 'none' },
  })
  visible('cropped-jacket', true)
  visible('hair-clip', false)
  visible('Pistol', false)
  actor.previewAppearance!(undefined)
  visible('Coat', true)
  visible('cropped-jacket', false)
  assert.equal(body.diagnostics().morphs.cheekWidth, 0)
  assert.equal(body.diagnostics().outfit, 'tide')
  const unknown = { garments: { outerwear: 'future-coat' } }
  actor.previewAppearance!(unknown)
  visible('Coat', true)
  assert.equal(unknown.garments.outerwear, 'future-coat')
  base.spec.character.appearance = look
  actor.update(base)
  actor.previewAppearance!({})
  actor.previewAppearance!(undefined)
  visible('hair-clip', true)
  assert.equal(body.diagnostics().morphs.cheekWidth, 0.5)
  actor.dispose()
  const count = requests.length
  actor.previewAppearance!(look)
  assert.equal(requests.length, count)
  assert.equal(ctx.root.children.length, 0)
})
