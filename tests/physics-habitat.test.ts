import assert from 'node:assert/strict'
import test from 'node:test'
import { physicsLayer } from '../src/habitat/physics-layer'
import { parseDocument } from 'htmlparser2'
import { selectAll, selectOne } from 'css-select'
import type { AnyNode, Element } from 'domhandler'
import workshop from '../examples/habitat/living-mechanics.world.json'
import { publicHub } from '../tools/world-compiler'
import { assembleAssets, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { readHabitat, ruleDomains } from '../src/composer/habitat'
import { openHabitat, saveHabitat, triggerPhysics } from '../src/composer/habitat-session'
import { physicsSceneFor, localDriver } from '../src/composer/mechanics'
import { exportAssetToURDF, exportWorldToURDF } from '../src/physics/urdf'
import { localEntry } from '../src/assets-hub/objects'

const result = await assembleAssets(parseWorldIR(workshop), publicHub)
const { spec, ir } = result
const scene = physicsSceneFor(spec)
const door = { type: 'joint', id: 'oven', joint: 'door', value: 105 } as const
const slide = { type: 'joint', id: 'drawer', joint: 'slide', value: 0.26 } as const
const place = { type: 'place', id: 'oven', slot: 'slot', item: 'cup' } as const

test('S8 assets are reusable, referenced by part and exported in metres', async () => {
  assert.equal(result.receipt.ai, null)
  assert.equal(result.assets.meshes.length, 3)
  assert.equal(spec.widgets![3].shared?.from, 'cup')
  assert.equal(localDriver().id, 'kinematic-ecs')
  assert.equal(localDriver('physics-dynamics').tier, 'browser-rigid')
  assert.deepEqual(scene.gravity, [0, -9.81, 0])
  assert.deepEqual(ruleDomains(spec).drawer_slide, { min: 0, max: 0.26 })
  const oven = await publicHub.fetch('asset://forma/smart-oven@1')
  assert.deepEqual(localEntry(spec, 'oven', oven).articulation, oven.articulation)
  const xml = { xmlMode: true }
  const asset = parseDocument(exportAssetToURDF(oven), xml)
  assert.equal(selectAll('joint[type="revolute"]', asset, xml).length, 2)
  const world = parseDocument(exportWorldToURDF(scene), xml)
  const joint = (selector: string) => selectOne<AnyNode, Element>(selector, world, xml)
  assert.equal(joint('joint[type="prismatic"] limit')?.attribs.upper, '0.26')
  assert.equal(Number(joint('joint[type="revolute"] limit')?.attribs.upper), 105 * (Math.PI / 180))
  assert.deepEqual(joint('joint[type="revolute"] axis')?.attribs.xyz, '0 -1 0')
  const unknown = structuredClone(ir)
  unknown.objects[0].articulation = structuredClone(oven.articulation!)
  unknown.objects[0].articulation.joints[0].part = 'gone'
  await assert.rejects(assembleAssets(unknown, publicHub), /未知部件/)
  const bad = structuredClone(ir)
  bad.laws[1].threshold = 200
  bad.laws[1].when = 'oven_door >= 200'
  await assert.rejects(assembleAssets(bad, publicHub), /超出/)
})

test('one Workshop action is one undo point, including light, guide and offline occupancy', async () => {
  const { session } = openHabitat(spec)
  const view = () => readHabitat(session.current)
  const before = session.save()
  assert.throws(() => triggerPhysics(session, place), /请先打开箱门/)
  assert.deepEqual(session.save(), before)
  assert.equal(session.canUndo, false)
  triggerPhysics(session, door)
  assert.equal(view().facts.oven_door, 105)
  triggerPhysics(session, place)
  assert.equal(view().facts.oven_slot, 1)
  assert.equal(view().environment.lampGlow, 0)
  const open = session.save()
  triggerPhysics(session, { ...door, value: 0 })
  assert.equal(view().environment.lampGlow, 1)
  assert.match(view().line, /暖杯灯已亮/)
  assert.throws(
    () => triggerPhysics(session, { type: 'take', id: 'oven', slot: 'slot' }),
    /请先打开箱门/,
  )
  assert.ok(session.undo())
  assert.deepEqual(session.save(), open)
  assert.ok(session.redo())
  const closed = view().spec.physicsState
  triggerPhysics(session, slide, 'physics-dynamics')
  assert.equal(view().facts.drawer_slide, 0.26)
  assert.deepEqual(view().spec.physicsState!.slots.oven_slot, closed!.slots.oven_slot)
  assert.ok(session.undo())
  assert.deepEqual(view().spec.physicsState, closed)
  assert.ok(session.redo())
  triggerPhysics(session, { ...place, id: 'drawer', item: 'ink' }, 'physics-dynamics')
  assert.equal(view().environment.fruitCount, 1)
  triggerPhysics(session, { ...slide, value: 0 }, 'physics-dynamics')
  assert.equal(view().facts.drawer_slot_closed, 1)
  const saved = saveHabitat(session, spec.meta.skin, { worldIR: ir })
  assert.equal(Object.keys(saved.models!).length, 3)
  const copy = openHabitat(JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(copy.worldIR, ir)
  assert.deepEqual(readHabitat(copy.session.current).spec.physicsState, view().spec.physicsState)
  assert.throws(
    () => triggerPhysics(copy.session, { type: 'take', id: 'drawer', slot: 'slot' }),
    /请先拉开抽屉/,
  )
  triggerPhysics(copy.session, slide)
  triggerPhysics(copy.session, { type: 'take', id: 'drawer', slot: 'slot' })
  assert.equal(readHabitat(copy.session.current).facts.drawer_slot, 0)
  const rebuilt = await recompileWorld(
    { ...ir, physics: { ...ir.physics, provider: 'physics-dynamics' } },
    view().spec,
  )
  assert.deepEqual(rebuilt.spec.physicsState, view().spec.physicsState)
  assert.deepEqual(physicsSceneFor(rebuilt.spec), scene)
})

test('input validation rejects ambiguous or impossible mechanics before publication', () => {
  const bad = structuredClone(spec)
  bad.widgets![0].articulation!.joints[0].axis = [0, 0, 0]
  assert.throws(() => openHabitat(bad), /关节轴/)
  const gate = structuredClone(spec)
  gate.widgets![0].articulation!.slots[0].requiresJoint!.id = 'unknown'
  assert.throws(() => openHabitat(gate), /门禁/)
  const { session } = openHabitat(spec)
  triggerPhysics(session, door)
  const forged = readHabitat(session.current).spec
  forged.physicsState!.slots.oven_slot = { item: 'absent', height: 0, velocity: 0 }
  assert.throws(() => openHabitat(forged), /物件无效/)
  assert.throws(() => parseWorldIR({ ...ir, physics: { gravity: [0, NaN, 0] } }))
})

test('rendering can change drivers during motion and never replays after undo', () => {
  const { session } = openHabitat(spec)
  const layer = physicsLayer(session, () => {})
  layer.sync(spec)
  const start = triggerPhysics(session, door)
  layer.sync(readHabitat(session.current).spec)
  layer.play(start)
  layer.step(performance.now() + 100)
  const before = layer.read().observation
  assert.ok(before.joints.oven_door > 0 && before.joints.oven_door < 105)
  layer.switch('physics-dynamics')
  assert.deepEqual(layer.read().observation, before)
  assert.throws(() => layer.switch('not-installed'), /未启用/)
  assert.equal(layer.read().id, 'physics-dynamics')
  assert.deepEqual(layer.read().observation, before)
  assert.ok(session.undo())
  layer.sync(readHabitat(session.current).spec)
  assert.equal(layer.read().id, 'physics-dynamics')
  assert.equal(layer.step(performance.now() + 1000), false)
  assert.equal(layer.read().observation.joints.oven_door, 0)
  layer.dispose()
})
