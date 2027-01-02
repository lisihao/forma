import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { mountedPilot, pilotFixture } from './fixture'
import { mountPilot } from './index'
import type { ActorLighting, ActorMood } from '../../src/plugins/types'
import { blinkAt, expressionAt } from '../../src/plugins/actor-expression'

test('shipped pilot has six complete skins, a shared bind palette, pose clips and matching ink passes', async (t) => {
  const { root, body, mesh, gltf, dispose } = await mountedPilot()
  t.after(dispose)
  assert.deepEqual(
    gltf.animations.map((c) => c.name),
    ['Idle_Loop', 'Walk_Loop'],
  )
  for (const clip of gltf.animations) assert.ok(clip.validate() && clip.tracks.length >= 53)
  assert.ok(body.diagnostics().triangles > 250000)
  assert.equal(mesh.skeleton.bones.length, 158)
  for (const name of [
    'pelvis',
    'spine_03',
    'neck_01',
    'Head',
    'upperarm_r',
    'lowerarm_r',
    'hand_r',
    'knee_l_1',
    'knee_r_1',
    'coat10_3',
    'hair8_4',
  ])
    assert.ok(mesh.skeleton.getBoneByName(name), name)
  for (const name of ['Torso', 'Legs', 'Coat', 'Face', 'Hair', 'Pistol']) {
    const part = root.getObjectByName(name),
      line = root.getObjectByName(name + ' outline')
    assert.ok(part instanceof THREE.SkinnedMesh && line instanceof THREE.SkinnedMesh)
    assert.equal(part.skeleton, mesh.skeleton)
    assert.equal(line.skeleton, part.skeleton)
    assert.equal(line.geometry, part.geometry)
    assert.equal(line.material.side, THREE.BackSide)
    assert.ok(part.material instanceof THREE.ShaderMaterial)
    assert.equal(part.visible, name !== 'Pistol')
    assert.equal(line.visible, part.visible)
    const { position, skinWeight, color, normal } = part.geometry.attributes
    assert.ok(position.array.every(Number.isFinite))
    assert.equal(color.itemSize, 4)
    const vertexNormal = new THREE.Vector3()
    for (let i = 0; i < skinWeight.count; i++) {
      assert.ok(vertexNormal.fromBufferAttribute(normal, i).lengthSq() > 0.99, name + ' missing normal')
      const w = skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i)
      assert.ok(Math.abs(w - 1) < 1e-5)
    }
  }
})

test('live presets update shared uniforms and the accessory without changing the rig', async (t) => {
  const { body, root, dispose } = await mountedPilot()
  t.after(dispose)
  const shader = (name: string) =>
    (root.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material
  const hair = shader('Hair'),
    coat = shader('Coat'),
    face = shader('Face')
  assert.equal(face.uniforms.uIris, body.look.face.uniforms.uIris)
  body.paint({ iris: '#9b6be8', hair: '#683237', highlight: '#11bbaa', outfit: 'breeze', pistol: true })
  assert.equal(hair, shader('Hair'))
  assert.equal(hair.uniforms.uHair.value.getHexString(), '683237')
  assert.equal(hair.uniforms.uHighlight.value.getHexString(), '11bbaa')
  assert.equal(face.uniforms.uIris.value.getHexString(), '9b6be8')
  assert.equal(coat.uniforms.uCoat.value.getHexString(), '29384f')
  assert.ok(root.getObjectByName('Pistol')!.visible && root.getObjectByName('Pistol outline')!.visible)
  body.paint({ outfit: 'maple' })
  assert.equal(coat.uniforms.uCoat.value.getHexString(), 'e9c5a4')
  assert.ok(
    !root.getObjectByName('Pistol')!.visible && !root.getObjectByName('Pistol outline')!.visible,
  )
  assert.equal(shader('Hair'), hair)
})

test('the five moods reshape the actual lid and brow curves, with independent host-clock speech and camera glints', async (t) => {
  const { body, ctx, dispose, pose, perform } = await mountedPilot()
  t.after(dispose)
  const u = body.look.face.uniforms
  const curves = new Set<string>()
  for (const mood of ['neutral', 'happy', 'concerned', 'focused', 'surprised'] as ActorMood[]) {
    const cue = { id: mood, startedAt: 1, intent: 'speak' as const, mood, line: '这里有新的消息。' }
    perform(cue)
    pose(1.57)
    const exp = expressionAt(cue, 1.57)
    assert.ok(u.uMouthOpen.value > 0)
    assert.equal(u.uMouthOpen.value, exp.jawOpen)
    assert.equal(body.diagnostics().mouthSmile, exp.mouthSmile)
    curves.add(JSON.stringify(u.uCurve.value))
    pose(1.265)
    assert.ok(u.uClosed.value > 0.9)
    perform(null)
    assert.equal(u.uMouthOpen.value, 0)
    assert.equal(u.uClosed.value, 0)
  }
  assert.equal(curves.size, 5)
  ctx.camera.position.set(1.25, 1.54, 0)
  body.syncView(ctx)
  assert.ok(u.uSide.value > 0.95 && u.uTurned.value > 0.95)
  const right = u.uSlant.value.x
  ctx.camera.position.x = -1.25
  body.syncView(ctx)
  assert.ok(u.uSide.value < -0.95 && u.uSlant.value.x < right - 1.5)
  assert.equal(blinkAt(0.08), 1)
  assert.ok(blinkAt(0.108) > blinkAt(0.163))
  assert.equal(blinkAt(0.235), 0)
})

test('rain, low sun and portrait drive isolated scene-linear air and reflected light', async (t) => {
  const a = await mountedPilot(),
    b = await mountedPilot()
  t.after(a.dispose)
  t.after(b.dispose)
  let snapshot: ActorLighting = {
    irradiance: [0.621, 0.671, 0.727],
    weather: 0,
    rain: 1,
    portrait: false,
    optical: false,
    gain: 1,
    exposureFactor: 1,
  }
  const sync = () => a.body.syncView({ ...a.ctx, lighting: () => snapshot })
  assert.equal(sync(), true)
  const rain = a.diagnostics().lighting
  assert.ok(rain.air[0] < rain.air[2] && rain.air[2] < 0.7 && rain.aura[2] > 0)
  assert.equal(sync(), false)
  snapshot = { ...snapshot, irradiance: [3.782, 2.966, 2.134], weather: 1, rain: 0 }
  sync()
  const warm = a.diagnostics().lighting
  assert.ok(warm.air[0] > warm.air[1] && warm.air[1] > warm.air[2] && warm.aura[0] > warm.aura[2])
  assert.deepEqual(b.diagnostics().lighting.aura, [0, 0, 0])
  snapshot = { ...snapshot, optical: true, gain: 1.8, exposureFactor: 1.25 }
  sync()
  assert.ok(Math.abs(a.diagnostics().lighting.air[0] * 2.25 - warm.air[0]) < 1e-6)
  snapshot = { ...snapshot, portrait: true }
  sync()
  assert.deepEqual(a.diagnostics().lighting, { portrait: true, air: [1, 1, 1], aura: [0, 0, 0] })
})

test('a still mount needs no animation frames, and slow frames advance the whole spring tail', async (t) => {
  const { requests, diagnostics, perform, body, ctx, dispose } = await mountedPilot()
  t.after(dispose)
  assert.equal(
    requests.some((r) => r?.animate),
    false,
  )
  assert.ok(diagnostics().maxSpeed < 0.006 && diagnostics().maxDisplacement < 0.00015)
  const cue = {
    id: 'reach',
    intent: 'point' as const,
    startedAt: 1,
    durationMs: 2300,
    target: () => new THREE.Vector3(0.73, 0.86, 1.4),
  }
  perform(cue)
  for (let i = 0; i < 35; i++) body.pose(1 + i / 60, cue, ctx)
  assert.ok(body.pose(1.6, null, ctx), 'motion should coast after release')
  assert.equal(body.pose(3.1, null, ctx), false)
  assert.ok(diagnostics().maxSpeed < 0.006 && diagnostics().maxDisplacement < 0.00015)
})

test('eyes lead the arm, a live point follows the target, then the spring tail actually settles', async (t) => {
  const { pose, perform, body, ctx, dispose, diagnostics, requests } = await mountedPilot()
  t.after(dispose)
  const target = new THREE.Vector3(0.7, 0.86, 1.52)
  perform({
    id: 'risk',
    intent: 'point',
    mood: 'concerned',
    line: '岛屿布光延期了。',
    durationMs: 4100,
    startedAt: 1,
    target: () => target,
  })
  pose(1.164)
  assert.ok(diagnostics().gaze[1] < 0)
  assert.equal(diagnostics().point, 0)
  for (let i = 12; i <= 70; i++) {
    pose(1 + i / 60)
    assert.ok(diagnostics().grip.wristAngleDeg <= 48.01, 'wrist bent while raising the index')
  }
  const held = diagnostics()
  assert.ok(held.pitch > 0.12 && held.yaw > 0.05 && held.point === 1)
  assert.ok(held.brow[0] > 0.9 && held.jawOpen > 0)
  const finger = new THREE.Vector3().fromArray(held.finger)
  const wrist = new THREE.Vector3().fromArray(held.wrist)
  assert.ok(finger.sub(wrist).angleTo(target.clone().sub(wrist)) < 0.035)
  target.x += 0.67
  pose(2.3)
  assert.ok(diagnostics().yaw > held.yaw)
  perform(null)
  assert.equal(diagnostics().point, 0)
  assert.equal(diagnostics().jawOpen, 0)
  let frames = 0
  while (frames < 240 && body.pose(2.3 + ++frames / 60, null, ctx)) {}
  assert.ok(frames > 1 && frames < 240, 'unbounded springs')
  assert.ok(diagnostics().maxSpeed < 0.006 && diagnostics().maxDisplacement < 0.00015)
  const count = requests.length
  pose(10)
  assert.equal(requests.length, count, 'a settled tick restarted the host')
})

test('every geometry, outline, shader, sheet and bone texture is released exactly once', async () => {
  const { root, body, sheets, actor, owner } = await mountedPilot()
  const tracked = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>(Object.values(sheets))
  const skeletons = new Set<THREE.Skeleton>()
  body.model.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) {
      tracked.add(obj.geometry)
      tracked.add(obj.material)
      skeletons.add(obj.skeleton)
    }
  })
  for (const skeleton of skeletons) {
    skeleton.computeBoneTexture()
    tracked.add(skeleton.boneTexture!)
  }
  const released: object[] = []
  for (const item of tracked) item.addEventListener('dispose', () => released.push(item))
  owner.abort()
  actor.dispose()
  assert.equal(released.length, tracked.size)
  assert.equal(new Set(released).size, tracked.size)
  assert.equal(root.children.length, 0)
  assert.equal(body.model.children.length, 0)
  assert.equal(actor.canManipulate!(), false)
})

test('a delayed load cannot resurrect a switched actor or request another frame', async () => {
  const { ctx, body, sheets, errors, requests } = await pilotFixture()
  let closed = 0
  sheets.coat.addEventListener('dispose', () => closed++)
  let finish!: (loaded: typeof body) => void
  const gate = new Promise<typeof body>((resolve) => {
    finish = resolve
  })
  const actor = mountPilot(ctx, () => gate)
  assert.equal(actor.pendingFrame!(), true)
  actor.dispose()
  finish(body)
  await gate
  assert.equal(actor.pendingFrame!(), false)
  assert.equal(closed, 1)
  assert.equal(ctx.root.children.length, 0)
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})

test('host locomotion drives real leg animation and returns to the declared rest pose', async (t) => {
  await import('../../src/plugins/catalog')
  const { actor, root, mesh, pose, dispose, owner, errors } = await mountedPilot()
  t.after(dispose)
  const loads: string[] = []
  for (const [key, value] of Object.entries({
    location: new URL('http://127.0.0.1/'),
    __formaResource: (path: string) => {
      loads.push(path)
      return readFile('public' + path)
    },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  assert.equal(actor.motionCaps!()?.gaits[0], 'captured')
  await actor.prepareMotion!(['accad-walk-cycle'], owner.signal)
  const thigh = mesh.skeleton.getBoneByName('thigh_l')!
  actor.locomote!({ position: [1, 0, 2], yaw: 0.4, walking: true })
  pose(1)
  const first = thigh.quaternion.clone()
  actor.locomote!({ position: [1.15, 0, 2.2], yaw: 0.4, walking: true })
  pose(1.25)
  assert.ok(first.angleTo(thigh.quaternion) > 0.01, 'walk animates the leg bones')
  assert.equal(actor.motionReport!()?.gait?.id, 'accad-walk-cycle')
  assert.deepEqual(loads, ['/plugins/actor-anime-code/motion/accad-walk-cycle.fpm'])
  assert.deepEqual(errors, [])
  assert.deepEqual(root.position.toArray(), [1.15, 0, 2.2])
  actor.locomote!({ position: [1.15, 0, 2.2], yaw: 0.4, walking: false })
  actor.locomote!(undefined)
  assert.deepEqual(root.position.toArray(), [0, 0, 0])
})
