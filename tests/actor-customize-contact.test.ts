import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import island from '../examples/habitat/project-island.world.json'
import { publicHub } from '../tools/world-compiler'
import { createLibrary } from '../plugins/forge-sculta/artifact'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, triggerTransfer } from '../src/composer/habitat-session'
import { widgetSurface } from '../src/habitat/widget-surface'
import { activePerformance } from '../src/plugins/actor-pose'
import { outlet } from '../src/ecs/transfer'
import { mountedPilot } from '../plugins/actor-anime-code/fixture'
import { checkWrist, checkWrap, glove } from './pilot-hand'

const appearance = {
  version: 1 as const,
  morphs: { cheekWidth: 0.8, jawContour: -0.75, eyeShape: 0.85, shoulderWidth: 0.85, waistCurve: 0.85 },
  garments: { outerwear: 'cropped-jacket' as const, accessory: 'hair-clip' as const },
}
const point = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3())

// The shortened coat is re-triangulated. Match the original right cuff by its
// rest position and skin weights, then measure the posed vertices in wrist
// space; a distant replacement or a sleeve that stops following the forearm
// cannot pass by merely keeping the hand's IK marker in the right place.
function cuffPairs(coat: THREE.SkinnedMesh, jacket: THREE.SkinnedMesh, wrist: THREE.Object3D) {
  const key = (mesh: THREE.SkinnedMesh, i: number) => {
    const a = mesh.geometry.attributes
    return ['position', 'skinIndex', 'skinWeight']
      .flatMap((name) =>
        Array.from({ length: a[name].itemSize }, (_, k) => a[name].getComponent(i, k).toFixed(6)),
      )
      .join(',')
  }
  const targets = new Map<string, number>()
  const pos = jacket.geometry.attributes.position
  for (let i = 0; i < pos.count; i++) targets.set(key(jacket, i), i)
  const source = coat.geometry.attributes.position
  const pairs: [number, number][] = []
  const at = point(wrist)
  for (let i = 0; i < source.count; i++) {
    if (source.getX(i) >= -0.28 || source.getY(i) >= 1.08) continue
    const vertex = coat.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(coat.matrixWorld)
    if (vertex.distanceTo(at) >= 0.12) continue
    const match = targets.get(key(coat, i))
    assert.notEqual(match, undefined, 'original right cuff vertex missing from short jacket')
    pairs.push([i, match!])
  }
  assert.ok(pairs.length > 100, 'expected a populated right cuff')
  return pairs
}
function checkCuff(
  coat: THREE.SkinnedMesh,
  jacket: THREE.SkinnedMesh,
  pairs: [number, number][],
  wrists: THREE.Object3D[],
) {
  const a = new THREE.Vector3(),
    b = new THREE.Vector3()
  const wa = point(wrists[0]),
    wb = point(wrists[1])
  let baseline = Infinity,
    custom = Infinity,
    deviation = 0
  for (const [i, j] of pairs) {
    coat.getVertexPosition(i, a).applyMatrix4(coat.matrixWorld).sub(wa)
    jacket.getVertexPosition(j, b).applyMatrix4(jacket.matrixWorld).sub(wb)
    baseline = Math.min(baseline, a.length())
    custom = Math.min(custom, b.length())
    deviation = Math.max(deviation, a.distanceTo(b))
  }
  assert.ok(custom > 0.005 && custom < 0.12, `cuff vertex to wrist distance ${custom} m`)
  assert.ok(Math.abs(custom - baseline) < 0.01, `cuff wrist distance changed ${custom - baseline} m`)
  assert.ok(deviation < 0.02, `cuff moved ${deviation} m relative to wrist`)
}

// Both actors receive the very same live grip callback and simulation time.
// This exercises the original island transfer, not a synthetic hand target.
test('customized pilot preserves the original kettle transfer and interruption', async (t) => {
  const { spec } = await assembleAssets(parseWorldIR(island), publicHub)
  const { session } = openHabitat(spec)
  const surface = widgetSurface({ scene: new THREE.Scene(), request() {}, watchCasters() {} }, () => {})
  t.after(() => surface.clear())
  const sync = () => surface.sync(readHabitat(session.current), session)
  sync()
  const baseline = await mountedPilot()
  const custom = await mountedPilot()
  t.after(baseline.dispose)
  t.after(custom.dispose)
  custom.body.paint(appearance)
  const jacket = custom.body.model.getObjectByName('cropped-jacket')
  assert.ok(
    jacket instanceof THREE.SkinnedMesh && jacket.visible,
    'custom jacket must be a visible skinned mesh',
  )
  const rigs = [baseline, custom]
  const view = readHabitat(session.current)
  baseline.actor.update(view)
  custom.actor.update({
    ...view,
    spec: { ...view.spec, character: { ...view.spec.character, appearance } },
  })
  for (const rig of rigs) rig.pose(0)
  assert.ok(jacket.visible, 'short jacket must survive the actor update')
  const clip = custom.body.model.getObjectByName('hair-clip')
  assert.ok(clip?.visible, 'accessory must survive the actor update')
  assert.deepEqual(custom.diagnostics().morphs, appearance.morphs)
  const initial = session.save()
  const original = surface.interaction()!.entities
  const board = readHabitat(session.current).spec.board!
  const action = triggerTransfer(session, board.source, board.cups[0])!
  sync()
  let hand = surface.play(action, true)!
  const cue = {
    id: 'transfer',
    intent: 'manipulate' as const,
    startedAt: 0,
    grip: hand.grip,
    target: hand.target,
  }
  const arm = rigs.map((rig) =>
    ['upperarm_r', 'lowerarm_r', 'hand_r'].map((name) => rig.mesh.skeleton.getBoneByName(name)!),
  )
  const lengths = arm.map(([s, e, w]) => [point(s).distanceTo(point(e)), point(e).distanceTo(point(w))])
  const coat = baseline.body.model.getObjectByName('Coat') as THREE.SkinnedMesh
  assert.ok(coat instanceof THREE.SkinnedMesh && coat.visible)
  for (const rig of rigs) rig.root.updateMatrixWorld(true)
  const customCoat = custom.body.model.getObjectByName('Coat')
  assert.ok(customCoat instanceof THREE.SkinnedMesh)
  const pairs = cuffPairs(customCoat, jacket, arm[1][2])
  const home = rigs.map((rig) => rig.root.position.clone())
  const joints = rigs.map((rig) =>
    rig.mesh.skeleton.bones
      .filter((b) => /^(hand|(?:index|middle|ring|pinky|thumb)_0[123])_r$/.test(b.name))
      .map((bone) => ({ bone, rest: bone.quaternion.clone().normalize() })),
  )
  const gloves = rigs.map((rig) => glove(rig.mesh))
  const asset = await publicHub.fetch('asset://forma/mist-teapot@2')
  const { asset: model } = await createLibrary().inspect(String(asset.widget!.config!.design))
  const scale = asset.size![0] / (model.source.bounds.max[0] - model.source.bounds.min[0])
  const positions = model.parts.find((part) => part.name === 'handle')!.primitives[0].positions
  const radius = new THREE.Box3().setFromArray(positions).max.z
  const axis: THREE.Vector3[] = []
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 2] !== radius) continue
    const v = new THREE.Vector3(positions[i], positions[i + 1], 0).multiplyScalar(scale)
    if (!axis.some((p) => p.equals(v))) axis.push(v)
  }
  assert.ok(axis.length >= 10)
  const curve = axis.slice(1).map((v, i) => new THREE.Line3(axis[i], v))
  const rail = [new THREE.Line3(new THREE.Vector3(0, -0.026, 0), new THREE.Vector3(0, 0.03, 0))]
  const phases = new Set<string>()
  let flow = 0
  let previous: THREE.Quaternion[][] | undefined
  const run = (interrupt: boolean) => {
    const start = performance.now()
    for (let frame = 1; frame < 325; frame++) {
      surface.step(start + frame * 20)
      const g = hand.grip()
      if (!g) break
      phases.add(g.phase)
      assert.ok(jacket.visible && clip.visible, 'custom garments must remain visible during transfer')
      for (const [i, rig] of rigs.entries()) {
        rig.pose(frame / 50)
        const label: string = `${i ? 'custom' : 'default'} ${g.phase} frame ${frame}`
        const angle = checkWrist(rig.root, rig.actor, g)
        assert.ok(angle <= (g.phase === 'grasp' ? 24 : 32), `${label} wrist ${angle}`)
        if (g.phase === 'grasp')
          assert.equal(rig.diagnostics().grip.reachable, true, label + ' unreachable')
        const [s, e, w] = arm[i].map(point)
        ;[s.distanceTo(e), e.distanceTo(w)].forEach((v, j) =>
          assert.ok(Math.abs(v - lengths[i][j]) < 1e-6, label + ' bone length'),
        )
        const rotations = arm[i].map((b) => b.getWorldQuaternion(new THREE.Quaternion()).normalize())
        if (previous?.[i]?.length)
          rotations.forEach((q, j) =>
            assert.ok(q.angleTo(previous![i][j]) < 0.4, label + ' joint flip'),
          )
        if (!previous) previous = [[], []]
        previous[i] = rotations
        rig.root.updateMatrixWorld(true)
        if (g.phase !== 'grasp' && g.weight > 0.7)
          gloves[i].checkTube(rail, 0.008, g.position, g.rotation.clone().invert(), false)
        if (g.phase === 'grasp') {
          assert.ok(
            new THREE.Vector3().fromArray(rig.diagnostics().grip.palm).distanceTo(g.position) < 1e-5,
            label + ' palm drift',
          )
          if (frame % 6 === 0) {
            checkWrap(rig.mesh, g)
            gloves[i].checkTube(
              curve,
              radius * scale,
              g.objectCenter,
              g.rotation.clone().invert(),
              true,
            )
            gloves[i].sample()
          }
        }
      }
      if (frame % 6 === 0)
        checkCuff(
          coat,
          jacket,
          pairs,
          arm.map((bones) => bones[2]),
        )
      assert.equal(baseline.diagnostics().grip.reachable, custom.diagnostics().grip.reachable)
      const state = surface.interaction()!
      if (state.stream) {
        phases.add('pour')
        const source = state.entities.find((e) => e.id === board.source)!
        const cup = state.entities.find((e) => e.id === board.cups[0])!
        const tip = outlet(source.transform!, source.transfer!)
        assert.ok(Math.hypot(tip.x - cup.transform!.x, tip.z - cup.transform!.z) < 1e-5)
        assert.ok(tip.y > cup.transform!.y + cup.container!.rim!)
        flow++
        if (interrupt) break
      }
    }
  }
  for (const rig of rigs) rig.perform(cue)
  run(false)
  assert.deepEqual([...phases], ['reach', 'grasp', 'pour', 'release'])
  assert.ok(flow > 20)
  assert.equal(surface.moving(), false)
  for (const rig of rigs) rig.perform(null)
  assert.ok(session.undo())
  sync()
  assert.deepEqual(session.save(), initial)

  const next = triggerTransfer(session, board.source, board.cups[0])!
  sync()
  const nextHand = surface.play(next, true)!
  // The same callback object is used for both actors in the interrupted run too.
  const interrupted = { ...cue, grip: nextHand.grip, target: nextHand.target }
  for (const rig of rigs) rig.perform(interrupted)
  // The first run's closure is intentionally replaced by the live second run's callbacks.
  hand = nextHand
  previous = undefined
  flow = 0
  run(true)
  assert.ok(flow > 0, 'interruption must occur during the pour')
  assert.ok(session.undo())
  surface.interrupt()
  for (const [i, rig] of rigs.entries()) {
    rig.perform(null)
    assert.ok(rig.root.position.distanceTo(home[i]) < 1e-6, 'stance restored immediately')
    for (const { bone, rest } of joints[i])
      assert.ok(rest.angleTo(bone.quaternion.clone().normalize()) < 1e-5, bone.name)
  }
  sync()
  assert.equal(interrupted.grip(), undefined)
  assert.equal(activePerformance(interrupted, 120), null)
  assert.equal(surface.interaction()!.stream, null)
  assert.deepEqual(surface.interaction()!.entities, original)
  assert.deepEqual(session.save(), initial)

  // Same raised-arm point gesture and target, including the moving sleeve.
  const target = new THREE.Vector3(0.7, 0.86, 1.52)
  const raised = {
    id: 'raise',
    intent: 'point' as const,
    startedAt: 1,
    durationMs: 4100,
    target: () => target,
  }
  for (const rig of rigs) rig.perform(raised)
  for (let frame = 12; frame <= 70; frame++) {
    assert.ok(
      jacket.visible && clip.visible,
      'custom garments must remain visible while raising the arm',
    )
    for (const rig of rigs) {
      rig.pose(1 + frame / 60)
      rig.root.updateMatrixWorld(true)
      assert.ok(rig.diagnostics().grip.wristAngleDeg <= 48.01, 'raised wrist limit')
    }
    if (frame % 6 === 0)
      checkCuff(
        coat,
        jacket,
        pairs,
        arm.map((bones) => bones[2]),
      )
  }
  for (const rig of rigs) {
    const state = rig.diagnostics()
    assert.equal(state.point, 1)
    const finger = new THREE.Vector3().fromArray(state.finger)
    const wrist = new THREE.Vector3().fromArray(state.wrist)
    assert.ok(finger.sub(wrist).angleTo(target.clone().sub(wrist)) < 0.035, 'raised hand misses target')
    rig.perform(null)
  }
})
