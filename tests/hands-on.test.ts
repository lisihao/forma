import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import island from '../examples/habitat/project-island.world.json'
import workshop from '../examples/habitat/living-mechanics.world.json'
import { publicHub } from '../tools/world-compiler'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, triggerPhysics, triggerTransfer } from '../src/composer/habitat-session'
import { widgetSurface } from '../src/habitat/widget-surface'
import { gateEdge } from '../src/habitat/hands-on'
import { anchorPose } from '../src/physics/geometry'
import { presence } from '../src/habitat/presence'
import type { ActorPerformance } from '../src/plugins/types'
import type { PhysicsCommand } from '../src/physics/types'
import { activePerformance } from '../src/plugins/actor-pose'
import { desk } from '../src/spatial/desk'
import { kettleContact } from './kettle-contact'

async function fixture(input: unknown) {
  const { spec } = await assembleAssets(parseWorldIR(input), publicHub)
  const { session } = openHabitat(spec)
  const surface = widgetSurface({ scene: new THREE.Scene(), request() {}, watchCasters() {} }, () => {})
  const sync = () => surface.sync(readHabitat(session.current), session)
  sync()
  let now = performance.now()
  const advance = (ms: number) => {
    now = Math.max(now, performance.now())
    for (let i = 0; i < ms; i += 20) surface.step((now += 20))
  }
  const issue = (command: PhysicsCommand) => {
    const before = surface.physics()!
    const motion = triggerPhysics(session, command, before.id)
    sync()
    return surface.playPhysics(motion, command, before.observation)
  }
  return { surface, session, sync, advance, issue }
}

test('reach leaves tea on the table, grasp follows the live tilt, undo cancels the hand and stream', async () => {
  const { session, surface, sync, advance } = await fixture(island)
  const initial = session.save()
  const original = surface.interaction()!.entities
  const action = triggerTransfer(session, 'teapot', 'engine')!
  sync()
  const hand = surface.play(action, true)!
  const calls: (ActorPerformance | null)[] = []
  const actor = presence(
    () => 0,
    () => undefined,
    (c) => calls.push(c),
    () => {},
  )
  actor.manipulate(hand)
  actor.cue({ id: 'transfer', intent: 'look' }, { id: 'late', intent: 'point' })
  const cue = calls[0]!
  assert.equal(cue.intent, 'manipulate')
  advance(500)
  assert.equal(hand.grip()?.phase, 'reach')
  assert.equal(hand.grip()?.objectCenter.y, desk.top)
  assert.equal(surface.interaction()!.stream, null)
  advance(2050)
  const grip = hand.grip()!
  assert.equal(grip.phase, 'grasp')
  assert.equal(grip.closure, 1)
  assert.equal(activePerformance(cue, 120), cue, 'a suspended tab cannot drop a live pot')
  assert.ok(surface.interaction()!.stream)
  const pot = surface.interaction()!.entities.find((e) => e.id === 'teapot')!
  const h = pot.transform!
  assert.ok(h.tilt! < -0.7)
  const physical = new THREE.Vector3(-0.23925, 0.07637, 0)
    .applyEuler(new THREE.Euler(0, h.yaw, h.tilt, 'YXZ'))
    .add(new THREE.Vector3(desk.x + h.x, desk.top + h.y, desk.z + h.z))
  assert.ok(physical.distanceTo(grip.position) < 1e-6)
  assert.ok(session.undo())
  surface.interrupt()
  actor.clear()
  sync()
  advance(6000)
  actor.step(8, false)
  assert.equal(cue.grip?.(), undefined)
  assert.equal(activePerformance(cue, 120), null)
  assert.equal(cue.target?.(), undefined)
  assert.deepEqual(
    calls.map((c) => c?.id),
    ['grip:teapot', undefined],
  )
  assert.equal(surface.interaction()!.stream, null)
  assert.deepEqual(surface.interaction()!.entities, original)
  assert.equal(surface.moving(), false)
  assert.deepEqual(session.save(), initial)
  surface.clear()
})

test('the lifted kettle and the hand clear the signal lamp on every project route', async () => {
  const { session, surface, advance, sync } = await fixture(island)
  const { widgets, board } = readHabitat(session.current).spec
  const lamp = island.objects.find((o) => o.id === board!.signal)!
  const signal = widgets!.find((w) => w.id === lamp.id)!
  const nearEdge = desk.x + lamp.position[0] - signal.size![0] / 2
  const [width, height, depth] = widgets!.find((w) => w.id === board!.source)!.size!
  const rotation = new THREE.Matrix4()
  for (const project of board!.cups) {
    const action = triggerTransfer(session, board!.source, project)!
    sync()
    const hand = surface.play(action, true)!
    let gap = Infinity
    for (let t = 0; t < 6500; t += 20) {
      advance(20)
      const grip = hand.grip()
      if (!grip) break
      // Project the whole rotated box onto X. The model origin is on
      // the bottom face. Also reserve 90 mm around the gripping hand.
      const e = rotation.makeRotationFromQuaternion(grip.rotation).elements
      const right =
        grip.objectCenter.x +
        Math.abs(e[0]) * width * 0.5 +
        Math.max(0, e[4]) * height +
        Math.abs(e[8]) * depth * 0.5
      gap = Math.min(gap, nearEdge - Math.max(right, grip.position.x + 0.09))
    }
    assert.equal(surface.moving(), false)
    assert.ok(Number.isFinite(gap) && gap > 0.02, project + ' lamp clearance in m: ' + gap)
    assert.ok(session.undo())
    sync()
  }
  surface.clear()
})

test('the same hand follows the live hinge across driver handoff and both directions of tray transport', async () => {
  const { session, surface, issue, advance, sync } = await fixture(workshop)
  const initial = session.save()
  const hand = issue({ type: 'joint', id: 'oven', joint: 'door', value: 105 })!
  const start = hand.grip()!.position
  advance(1780)
  const mid = hand.grip()!
  assert.equal(mid.phase, 'grasp')
  const angle = surface.physics()!.observation.joints.oven_door
  assert.ok(angle > 0 && angle < 105)
  const hinge = new THREE.Vector3(desk.x - 0.36 - 0.318, desk.top + 0.23, desk.z - 0.045 + 0.193)
  assert.ok(Math.abs(mid.position.distanceTo(hinge) - start.distanceTo(hinge)) < 1e-7)
  surface.switchPhysics('physics-dynamics')
  assert.ok(hand.grip()!.position.distanceTo(mid.position) < 1e-7)
  advance(5200)
  assert.equal(surface.physics()!.observation.joints.oven_door, 105)
  assert.equal(surface.moving(), false)
  const carried = issue({ type: 'place', id: 'oven', slot: 'slot', item: 'cup' })!
  const original = carried.grip()!.objectCenter
  advance(2050)
  assert.equal(carried.grip()!.phase, 'grasp')
  assert.ok(carried.grip()!.objectCenter.y > original.y + 0.08)
  advance(5300)
  const remove = issue({ type: 'take', id: 'oven', slot: 'slot' })!
  assert.ok(Math.abs(remove.grip()!.objectCenter.y - desk.top - 0.093) < 1e-6)
  advance(2110)
  assert.ok(remove.grip()!.objectCenter.y > desk.top + 0.12)
  assert.ok(session.undo())
  surface.interrupt()
  sync()
  advance(5500)
  assert.equal(surface.physics()!.observation.slots.oven_slot, 'cup')
  assert.equal(surface.physics()!.id, 'physics-dynamics')
  assert.equal(surface.moving(), false)
  assert.ok(session.undo() && session.undo())
  assert.deepEqual(session.save(), initial)
  surface.clear()
})

test('an explicit automatic operator and a handless actor never hold up ECS playback', async () => {
  for (const automatic of [false, true]) {
    const raw = parseWorldIR(island)
    if (automatic) raw.objects[0].operator = 'auto'
    const { surface, session, sync, advance } = await fixture(raw)
    const action = triggerTransfer(session, 'teapot')!
    sync()
    assert.equal(surface.play(action, automatic), undefined)
    advance(3000)
    assert.equal(surface.moving(), false)
    assert.equal(surface.interaction()!.stream, null)
    surface.clear()
  }
})

// Transform real skinned vertices into the open slab's frame. This catches
// a sleeve or skirt cutting through the door despite an accurate palm marker.
function intersectsDoor(
  mesh: THREE.SkinnedMesh,
  gate: NonNullable<import('../src/plugins/types').ActorGrip['door']>,
  height: number,
) {
  const x = gate.to.clone().sub(gate.from)
  const width = x.length()
  const up = new THREE.Vector3(0, 1, 0)
  x.normalize()
  const frame = new THREE.Matrix4()
    .makeBasis(x, up, x.clone().cross(up))
    .setPosition(gate.from)
    .invert()
  const box = new THREE.Box3(
    new THREE.Vector3(0, -height / 2, -gate.thickness / 2),
    new THREE.Vector3(width, height / 2, gate.thickness / 2),
  )
  const transform = frame.multiply(mesh.matrixWorld)
  const vertices = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(transform),
  )
  const index = mesh.geometry.index!
  const triangle = new THREE.Triangle()
  for (let i = 0; i < index.count; i += 3) {
    triangle.set(vertices[index.getX(i)], vertices[index.getX(i + 1)], vertices[index.getX(i + 2)])
    if (box.intersectsTriangle(triangle)) return true
  }
  return false
}

async function mountAnime() {
  const { plugins } = await import('../src/plugins/catalog')
  const root = new THREE.Group()
  const actor = plugins.actors.get('anime-code')!.mount({
    root,
    desk,
    signal: new AbortController().signal,
    request() {},
    camera: new THREE.PerspectiveCamera(),
    daylight: { center: new THREE.Vector3(), radius: 2 },
    assets: {} as import('../src/plugins/types').ActorContext['assets'],
    error: assert.fail,
  })
  return { root, actor }
}

// Read the rendered bones independently of the capture tool's palm marker.
// A marker locked exactly to the handle used to hide up to 149° of wrist bend.
test('Linlan pours all five cups without a bent-back wrist, stretch or a one-frame flip', async () => {
  const { session, surface, sync, advance } = await fixture(island)
  const { root, actor } = await mountAnime()
  try {
    const view = readHabitat(session.current)
    actor.update(view)
    const mesh = root.getObjectByName('Linlan') as THREE.SkinnedMesh
    const bone = (name: string) => mesh.skeleton.getBoneByName('Right' + name)!
    const position = (name: string) => bone(name).getWorldPosition(new THREE.Vector3())
    const rotation = (name: string) => bone(name).getWorldQuaternion(new THREE.Quaternion())
    const initial = root.position.clone()
    const lengths = () => [
      position('Shoulder').distanceTo(position('Elbow')),
      position('Elbow').distanceTo(position('Wrist')),
      position('Wrist').distanceTo(position('Hand')),
    ]
    const checkContact = await kettleContact(mesh)
    const rest = lengths()
    const neutral = bone('Wrist').quaternion.clone()
    const projects = view.spec.board!.cups
    assert.equal(projects.length, 5)
    for (const project of projects) {
      const action = triggerTransfer(session, 'teapot', project)!
      sync()
      const hand = surface.play(action, true)!
      actor.perform!({
        id: project,
        intent: 'manipulate',
        startedAt: 0,
        grip: hand.grip,
        target: hand.target,
      })
      const phases = new Set<string>()
      const started = performance.now()
      let fixed: THREE.Quaternion | undefined
      let previous: THREE.Quaternion[] | undefined
      for (let frame = 1; frame < 330 && surface.moving(); frame++) {
        surface.step(started + frame * 20)
        actor.tick!(frame / 50)
        const grip = hand.grip()
        if (!grip) break
        root.updateMatrixWorld(true)
        phases.add(grip.phase)
        if (surface.interaction()?.stream) phases.add('pour')
        const wrist = position('Wrist')
        const bend = wrist.clone().sub(position('Elbow')).angleTo(position('Hand').sub(wrist))
        const label = project + ' ' + grip.phase + ' frame ' + frame
        assert.ok(THREE.MathUtils.radToDeg(bend) < 32, label + ' elbow–wrist–palm bend')
        assert.ok(
          THREE.MathUtils.radToDeg(bone('Wrist').quaternion.angleTo(new THREE.Quaternion())) < 36,
          label + ' wrist joint rotation',
        )
        lengths().forEach((v, i) => assert.ok(Math.abs(v - rest[i]) < 1e-6, label + ' bone ' + i))
        const now = ['Shoulder', 'Elbow', 'Wrist'].map(rotation)
        if (previous)
          for (const [i, q] of now.entries())
            assert.ok(q.angleTo(previous[i]) < 0.4, label + ' angular discontinuity at joint ' + i)
        previous = now
        // Reach and release share one stationary pot. During carriage the
        // hand is a rigid transform of the loop, checked on every route.
        if ((project === projects[0] && grip.phase !== 'grasp') || (grip.phase === 'grasp' && !fixed))
          checkContact(grip, label)
        if (grip.phase === 'grasp') {
          assert.ok(THREE.MathUtils.radToDeg(bend) < 24, label + ' loaded wrist bend')
          const relative = grip.rotation.clone().invert().multiply(now[2])
          fixed ??= relative
          assert.ok(relative.angleTo(fixed) < 1e-5, label + ' slipped around the loop')
          const contact = (actor.diagnostics!() as { grip: { palm: number[] } }).grip
          assert.ok(
            grip.position.distanceTo(new THREE.Vector3().fromArray(contact.palm)) < 1e-5,
            label + ' lost contact',
          )
        }
      }
      assert.deepEqual([...phases], ['reach', 'grasp', 'pour', 'release'])
      actor.perform!(null)
      assert.ok(root.position.distanceTo(initial) < 1e-6)
      assert.ok(neutral.angleTo(bone('Wrist').quaternion) < 1e-6)
      assert.ok(session.undo())
      sync()
    }
    // Interrupt the tilt before the return/release path can mask a stale pose.
    const action = triggerTransfer(session, 'teapot', projects.at(-1)!)!
    sync()
    const hand = surface.play(action, true)!
    actor.perform!({
      id: 'interrupt',
      intent: 'manipulate',
      startedAt: 0,
      grip: hand.grip,
      target: hand.target,
    })
    advance(2300)
    actor.tick!(2.3)
    assert.ok(surface.interaction()?.stream)
    assert.ok(root.position.distanceTo(initial) > 0.2)
    assert.ok(session.undo())
    surface.interrupt()
    actor.perform!(null)
    sync()
    assert.equal(hand.grip(), undefined)
    assert.equal(surface.interaction()!.stream, null)
    assert.ok(root.position.distanceTo(initial) < 1e-6)
    assert.ok(neutral.angleTo(bone('Wrist').quaternion) < 1e-6)
    assert.ok(bone('Cuff').position.length() < 1e-6)
  } finally {
    actor.dispose()
    surface.clear()
  }
})

test('a stationary handle cannot feed back into stance or gaze, and the moving panels stay clear', async () => {
  const { session, surface, advance, issue } = await fixture(workshop)
  const { root, actor } = await mountAnime()
  try {
    actor.update(readHabitat(session.current))
    const mesh = root.getObjectByName('Linlan') as THREE.SkinnedMesh
    for (const [id, joint, value] of [
      ['oven', 'door', 105],
      ['oven', 'door', 0],
      ['drawer', 'slide', 0.26],
      ['drawer', 'slide', 0],
    ] as const) {
      const hand = issue({ type: 'joint', id, joint, value })!
      actor.perform!({ id, intent: 'manipulate', startedAt: 0, grip: hand.grip, target: hand.target })
      const prop = surface.physics()!.scene.objects.find((o) => o.id === id)!
      const plate = prop.articulation!.colliders.find((c) =>
        id === 'oven' ? c.part === 'door' : c.part === 'drawer' && c.center[2] > 0,
      )!
      let previous: { point: THREE.Vector3; root: THREE.Vector3; yaw: number } | undefined
      let stoppedFrames = 0
      for (let frame = 1; frame < 320 && surface.moving(); frame++) {
        advance(20)
        actor.tick!(frame / 50)
        const grip = hand.grip()
        if (!grip) continue
        if (frame % 6 === 0) {
          root.updateMatrixWorld(true)
          const { observation } = surface.physics()!
          const panel = gateEdge(prop, joint, observation)
          const { position } = anchorPose(
            prop,
            { id, kind: 'handle', part: plate.part, position: plate.center },
            observation,
          )
          const center = new THREE.Vector3(...position).add(new THREE.Vector3(desk.x, desk.top, desk.z))
          const half = new THREE.Vector3(plate.size[0] / 2, 0, 0)
          const slab = panel ?? {
            from: center.clone().sub(half),
            to: center.add(half),
            thickness: plate.size[2],
          }
          assert.ok(!intersectsDoor(mesh, slab, plate.size[1]), id + ' crossed at frame ' + frame)
        }
        if (grip.phase !== 'grasp') continue
        const { yaw } = actor.diagnostics!() as { yaw: number }
        if (previous && grip.position.distanceTo(previous.point) < 1e-9) {
          assert.ok(root.position.distanceTo(previous.root) < 1e-5, id + ' stance oscillated')
          assert.ok(Math.abs(yaw - previous.yaw) < 1e-5, id + ' gaze oscillated')
          stoppedFrames++
        }
        previous = { point: grip.position, root: root.position.clone(), yaw }
      }
      assert.ok(stoppedFrames >= 6)
      actor.perform!(null)
    }
  } finally {
    actor.dispose()
    surface.clear()
  }
})

test('sleeve and skirt clear the open door and carried cup during placement and extraction', async () => {
  const { session, surface, advance, issue } = await fixture(workshop)
  const { root, actor } = await mountAnime()
  try {
    issue({ type: 'joint', id: 'oven', joint: 'door', value: 105 })
    advance(5500)
    const view = readHabitat(session.current)
    const height = view.spec
      .widgets!.find((w) => w.id === 'oven')!
      .articulation!.colliders.find((c) => c.part === 'door')!.size[1]
    actor.update(view)
    const mesh = root.getObjectByName('Linlan') as THREE.SkinnedMesh
    assert.ok(mesh.isSkinnedMesh)
    const { skinIndex, skinWeight } = mesh.geometry.attributes
    const outsideHand = Array.from({ length: skinIndex.count }, (_, i) => i).filter((i) => {
      const joint = skinWeight.getX(i) > 0.5 ? skinIndex.getX(i) : skinIndex.getY(i)
      return !/^Right(Hand|Knuckles|Fingers|Ring|Little|Index|Wrist|Thumb)/.test(
        mesh.skeleton.bones[joint].name,
      )
    })
    const [diameter, cupHeight] = view.spec.widgets!.find((w) => w.id === 'cup')!.size!
    const v = new THREE.Vector3()
    for (const command of [
      { type: 'place', id: 'oven', slot: 'slot', item: 'cup' },
      { type: 'take', id: 'oven', slot: 'slot' },
    ] as const) {
      const hand = issue(command)!
      actor.perform!({
        id: 'carry',
        intent: 'manipulate',
        mood: 'focused',
        startedAt: 0,
        durationMs: 10000,
        grip: hand.grip,
        target: hand.target,
      })
      let held = 0
      for (let frame = 1; frame < 320 && surface.moving(); frame++) {
        advance(20)
        actor.tick!(frame / 50)
        const grip = hand.grip()
        if (!grip?.door) continue
        // Attached SkinnedMesh updates its inverse bind matrix here, just
        // as in the renderer. Updating only its local matrix is insufficient.
        root.updateMatrixWorld(true)
        if (frame % 9 === 0)
          assert.ok(
            !intersectsDoor(mesh, grip.door, height),
            command.type + ' crossed the door at sample ' + frame,
          )
        if (grip.phase === 'grasp') {
          if (frame % 3 === 0) {
            for (const i of outsideHand) {
              mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).sub(grip.objectCenter)
              if (v.y < 0 || v.y > cupHeight) continue
              assert.ok(
                Math.hypot(v.x, v.z) > diameter / 2,
                mesh.skeleton.bones[skinWeight.getX(i) > 0.5 ? skinIndex.getX(i) : skinIndex.getY(i)]
                  .name +
                  ' crossed cup at sample ' +
                  frame,
              )
            }
          }
          const { palm } = (actor.diagnostics!() as { grip: { palm: number[] } }).grip
          assert.ok(
            new THREE.Vector3().fromArray(palm).distanceTo(grip.position) < 0.005,
            'held cup drift',
          )
          held++
        }
      }
      assert.ok(held > 50)
      actor.perform!(null)
    }
  } finally {
    actor.dispose()
    surface.clear()
  }
})
