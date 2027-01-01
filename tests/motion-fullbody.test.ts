import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Scene, Vector3 as V, Quaternion as Q } from 'three'
import '../src/plugins/catalog'
import { clipKey, packSchema, eligible } from '../src/motion/community'
import { MotionDirector } from '../src/habitat/motion-director'
import { seating } from '../plugins/world-coastal-valley/seats'
import { mapping, maskAllows, isDigit } from '../src/motion/pose/clips'
import { decodeVrma, selectPackTracks } from '../src/motion/pose/vrma'
import { bodyPath } from '../src/motion/pose/full-body'
import installed from '../tools/motion/installed'

const pack = (id: string) => installed.find((p) => p.id === id)!
const read = (name: string) => readFileSync('public/plugins/motion-packs/' + name + '/clip.vrma')

test('Ajian dense rows preserve signed axes, time endpoints, T basis and 51 finite unit joint curves', async () => {
  const { convertAjian } = await import(
    new URL('../tools/motion/ajian-to-vrma.mjs', import.meta.url).href
  )
  const row = (x: number, sign: number) => [
    x,
    0.91,
    0.2,
    ...Array.from({ length: 51 }, () => [0, 0, 0, sign]).flat(),
  ]
  const src = { duration: 2, poses: [row(0.1, 1), row(0.2, -1), row(0.3, 1)] }
  const { bytes } = convertAjian(src)
  const clip = await decodeVrma(bytes)
  const qs = clip.tracks.filter((t) => t.rotation)
  assert.equal(new Set(qs.map((t) => t.bone)).size, 51)
  assert.equal(clip.restHip.y, 0.91)
  assert.ok(clip.offsets!.get('leftLowerArm')!.x > 0.2)
  assert.ok(Math.abs(clip.offsets!.get('leftLowerArm')!.y) < 1e-7)
  for (const t of qs) {
    assert.ok(mapping[t.bone])
    assert.deepEqual(Array.from(t.times), [0, 1, 2])
    const q = new Q().fromArray(t.values)
    assert.ok(Math.abs(q.length() - 1) < 1e-6)
    assert.ok(q.dot(new Q().fromArray(t.values, 4)) > 0.99999)
  }
  const root = clip.tracks.find((t) => !t.rotation)!
  assert.equal(root.bone, 'hips')
  assert.ok(Math.abs(root.values[0] + 0.1) < 1e-6)
  // Under FK the normalized T offsets reproduce the mirrored A-pose.
  const arm = qs.find((t) => t.bone === 'leftUpperArm')!
  const elbow = clip
    .offsets!.get('leftLowerArm')!
    .clone()
    .applyQuaternion(new Q().fromArray(arm.values))
  assert.ok(elbow.distanceTo(new V(0.108, -0.207, 0)) < 1e-6)
  // The wrist is 2 mm forward of the forearm. These are offsets from
  // the wrist, not from the elbow or the world origin.
  for (const side of ['left', 'right']) {
    assert.equal(clip.offsets!.get(side + 'RingProximal')!.z, -0.005)
    assert.equal(clip.offsets!.get(side + 'LittleProximal')!.z, -0.022)
  }
  for (const bad of [
    row(0, 1).slice(1),
    row(0, 0),
    row(0, 1).fill(NaN, 4, 5),
    row(0, 1).fill(91, 1, 2),
  ])
    assert.throws(() => convertAjian({ duration: 2, poses: [row(0, 1), bad] }))
  assert.throws(() => convertAjian({ ...src, duration: 21 }))
})
test('old masks stay narrow, fingers are explicit and translation is opt-in for standing full body only', async () => {
  const { sha256, rootMotion, ...legacy } = pack('horizon')
  assert.ok(sha256)
  assert.equal(rootMotion, 'none')
  assert.equal(packSchema.parse(legacy).rootMotion, 'none')
  const fingers = Object.values(mapping).filter(isDigit)
  assert.equal(fingers.length, 30)
  for (const bone of fingers) {
    for (const m of ['neckHead', 'torsoHead', 'torsoArms'] as const)
      assert.equal(maskAllows(m, bone), false)
    for (const m of ['upperBody', 'fullBody'] as const) assert.equal(maskAllows(m, bone), true)
  }
  for (const bone of ['pelvis', 'thigh_l', 'foot_r', 'ball_l']) {
    assert.equal(maskAllows('upperBody', bone), false)
    assert.equal(maskAllows('fullBody', bone), true)
  }
  assert.ok(packSchema.safeParse({ ...legacy, seconds: 20 }).success)
  assert.ok(!packSchema.safeParse({ ...legacy, seconds: 20.01 }).success)
  assert.ok(!packSchema.safeParse({ ...legacy, rootMotion: 'vertical' }).success)
  assert.ok(!packSchema.safeParse({ ...legacy, mask: 'fullBody', phase: 'both' }).success)
  const turn = pack('ajian-turn')
  assert.equal(eligible(turn, true), false)
  assert.throws(() => selectPackTracks({ tracks: [], duration: 1, restHip: new V() }, turn))
  for (const p of installed.filter((p) => p.id.startsWith('ajian-'))) {
    const clip = await decodeVrma(read(p.id))
    assert.equal(clip.tracks.filter((t) => t.rotation).length, 51)
    const chosen = selectPackTracks(clip, p)
    assert.equal(chosen.tracks.filter((t) => !t.rotation).length, p.mask === 'fullBody' ? 1 : 0)
    assert.equal(chosen.tracks.filter((t) => t.rotation).length, p.mask === 'upperBody' ? 42 : 51)
    assert.equal(clip.tracks.filter((t) => isDigit(mapping[t.bone])).length, 30)
  }
  const raw = await decodeVrma(read(turn.id)),
    end = raw.duration
  const inplace = bodyPath(raw, 'inPlace', 1)
  assert.equal(inplace.drive(end).x, 0)
  assert.ok(Math.abs(Math.abs(inplace.drive(end).yaw) - Math.PI) < 0.04)
  assert.ok(Math.abs(bodyPath(raw, 'planar', 1).drive(end).z) > 0.05)
  assert.ok(bodyPath(raw, 'vertical', 1).hip(1).x === 0)
  const none = selectPackTracks(raw, { mask: 'fullBody', rootMotion: 'none' })
  assert.ok(!none.tracks.some((t) => !t.rotation))
})
test('MotionDirector leases one root, rejects seated clips, hands back the new heading and goes idle', async (t) => {
  const p = pack('ajian-turn')
  const actor = {
    motionCaps: () => ({ vrma: true }),
    prepareMotion: async () => (s: number) => ({ x: 0, z: 0, yaw: (-Math.PI * s) / p.seconds }),
  }
  const director = new MotionDirector(
    {
      actor: {
        active: true,
        call: (_k: string, fn: (a: typeof actor) => unknown) => fn(actor),
      } as unknown as ConstructorParameters<typeof MotionDirector>[0]['actor'],
      scene: new Scene(),
      reduced: false,
      position: () => ({ at: [1, 0, 2], yaw: 0.4 }),
      busy: () => false,
      request() {},
      clear() {},
      cue() {},
    },
    seating,
  )
  t.after(() => director.dispose())
  const run = (id: string) =>
    director.submit({ v: 1, actorId: 'aiCompanion', op: 'clip', id, key: clipKey(p), strength: 1 })
  await director.restore({ seat: seating[0].ref.objectId, pose: 'closed', hands: 'separate' })
  assert.equal((await run('seated')).reason, 'standRequired')
  director.yieldRoot()
  assert.equal((await run('turn')).event, 'started')
  const start = performance.now() / 1000
  assert.equal((await run('second')).reason, 'busy')
  const mid = director.step(start + p.seconds / 2).frame!
  assert.equal(mid.rootOwner, 'clip')
  assert.ok(Math.abs(mid.yaw - (0.4 - Math.PI / 2)) < 0.05)
  const end = director.step(start + p.seconds + 0.01).frame!
  assert.deepEqual(end.root, [1, 0, 2])
  assert.equal(end.layers.length, 0)
  assert.ok(Math.abs(end.yaw - (0.4 - Math.PI)) < 1e-9)
  assert.equal(director.active(), false)
  assert.equal(director.owned, false)
  assert.equal((await run('stop')).event, 'started')
  director.step(performance.now() / 1000 + 0.4)
  assert.equal(director.interrupt()?.event, 'cancelled')
  director.step(start + 10)
  assert.equal(director.active(), false)
})
