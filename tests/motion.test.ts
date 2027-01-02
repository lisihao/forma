import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { Vector3, Matrix4, Quaternion, Scene } from 'three'
import catalog from '../src/motion/catalog.json'
import { motionIntent } from '../src/motion/contracts'
import {
  closeWalkingCycle,
  decodeFpm,
  maskAllows,
  sample,
  isDigit,
  mapping,
  type Clip,
} from '../src/motion/pose/clips'
import { decodeVrma, retarget } from '../src/motion/pose/vrma'
import { chair } from '../src/motion/seats'
import { seating } from '../plugins/world-coastal-valley/seats'

test('motion intents cannot replace the root or inject bone transforms', () => {
  const intent = {
    v: 1,
    actorId: 'aiCompanion',
    op: 'sit',
    id: 'request',
    seat: seating[0].ref,
    style: 'composed',
  }
  assert.deepEqual(motionIntent.parse(intent), intent)
  assert.ok(!motionIntent.safeParse({ ...intent, root: [1, 0, 0] }).success)
  assert.ok(!maskAllows('torsoHead', 'hand_l') && !maskAllows('torsoHead', 'upperarm_l'))
  assert.ok(maskAllows('neckHead', 'neck_01') && !maskAllows('neckHead', 'spine_03'))
})
test('a seat comes from the mounted cushion, rejects a second lease, and releases', () => {
  const scene = new Scene()
  const seat = chair(scene, seating[0])
  const a = seat.reserve('guest')
  assert.throws(() => seat.reserve('visitor'))
  seat.release('guest')
  scene.children[0].position.x += 0.3
  assert.ok(Math.abs(seat.reserve('visitor').originWorldM[0] - a.originWorldM[0] - 0.3) < 1e-6)
  seat.dispose()
  assert.equal(scene.children.length, 0)
})
test('all twelve VRMA and corresponding Pilot clips verify and sample without absent finger overrides', async () => {
  const file = async (path: string, digest: string) => {
    const b = await readFile('public/plugins/' + path)
    assert.equal(createHash('sha256').update(b).digest('hex'), digest)
    return b
  }
  assert.equal(catalog.clips.length, 12)
  for (const c of catalog.clips) {
    const motion = await decodeVrma(
      await file('motion-poise/' + c.vrma, c.vrmaSha256),
      c.absentRotations,
    )
    const clip = decodeFpm(await file('actor-anime-code/motion/' + c.id + '.fpm', c.pilotSha256), c.id)
    if (c.root === 'navigation') {
      const standard = closeWalkingCycle({
        duration: motion.duration,
        tracks: motion.tracks.map((t) => ({
          ...t,
          canonical: mapping[t.bone],
          values: t.values.slice(),
        })),
      })
      assert.equal(standard.tracks.filter((t) => t.canonical && isDigit(t.canonical)).length, 0)
      assert.ok(standard.tracks.some((t) => t.canonical === 'hand_r'))
      for (const track of closeWalkingCycle(clip).tracks) {
        assert.equal(isDigit(track.bone), false, 'the walk clip never controls the fingers')
        const width = track.rotation ? 4 : 3
        assert.deepEqual(track.values.slice(-width), track.values.slice(0, width))
      }
    }
    assert.ok(Math.abs(motion.duration - clip.duration) < 0.002, c.id)
    for (const t of [...motion.tracks, ...clip.tracks]) {
      const at = sample(t, c.durationS * 0.39, t.rotation ? new Quaternion() : new Vector3())
      assert.ok(at.toArray().every(Number.isFinite))
    }
    if (c.absentRotations.some((name) => name === 'leftIndexProximal'))
      assert.ok(!clip.tracks.some((t) => t.bone === 'index_01_l'))
  }
})
test('an absent target upperChest folds through neck and shoulders without manufacturing fingers', () => {
  const rotation = (bone: string, x: number, y: number, z: number): Clip['tracks'][number] => ({
    bone,
    times: new Float32Array([0]),
    rotation: true,
    step: false,
    values: new Float32Array(new Quaternion().setFromAxisAngle(new Vector3(x, y, z), 0.35).toArray()),
  })
  const a = rotation('upperChest', 1, 0, 0)
  const b = rotation('neck', 0, 1, 0)
  const bones = new Map(
    ['neck', 'leftShoulder', 'rightShoulder'].map((target) => [
      target,
      { target, parentWorld: new Quaternion(), world: new Quaternion() },
    ]),
  )
  const result = retarget(
    {
      restHip: new Vector3(0, 0.88, 0),
      duration: 1,
      tracks: [a, b, { ...b, bone: 'leftShoulder' }, { ...b, bone: 'rightShoulder' }],
    },
    { restHip: new Vector3(0, 0.91, 0), bones, parentInverse: new Matrix4() },
  )
  assert.equal(result.tracks.length, 3)
  const expected = new Quaternion()
    .fromArray(a.values)
    .multiply(new Quaternion().fromArray(b.values))
    .normalize()
  for (const t of result.tracks)
    assert.ok(expected.angleTo(new Quaternion().fromArray(t.values).normalize()) < 1e-6)
})

test('walk, sitting approach, planner and task locomotion use the actor’s first available gait', async () => {
  const { MotionDirector } = await import('../src/habitat/motion-director')
  const { preferredGaits, taskStride } = await import('../src/motion/gait')
  const { plannedGait } = await import('../src/motion/planner')
  const { motionContext } = await import('../src/motion/scope')
  for (const gaits of [preferredGaits, ['styled', 'captured'] as const]) {
    const clip = gaits[0] === 'captured' ? 'accad-walk-cycle' : 'mesh-walk-female'
    const loaded: string[] = []
    const actor = {
      motionCaps: () => ({ vrma: true, gaits }),
      prepareMotion: async (names: string[]) => {
        loaded.push(...names)
      },
    }
    const d = new MotionDirector(
      {
        actor: {
          active: true,
          call: (_: string, fn: (a: typeof actor) => unknown) => fn(actor),
        } as unknown as ConstructorParameters<typeof MotionDirector>[0]['actor'],
        scene: new Scene(),
        reduced: false,
        position: () => ({ at: [0, 0, 2], yaw: 0 }),
        busy: () => false,
        request() {},
        clear() {},
        cue() {},
      },
      seating,
    )
    try {
      assert.equal(plannedGait('走到窗边的椅子', motionContext()?.gaits), gaits[0])
      assert.equal(plannedGait('用合成步态走过去', gaits), 'styled')
      for (const op of ['walk', 'sit'] as const) {
        loaded.length = 0
        const target = seating[1].ref
        const request = motionIntent.parse({
          v: 1,
          id: op,
          op,
          actorId: 'aiCompanion',
          ...(op === 'walk' ? { targetId: target.objectId } : { seat: target, style: 'composed' }),
        })
        assert.equal((await d.submit(request)).event, 'started')
        assert.equal(d.step(performance.now() / 1000 + 1.5).frame?.base?.id, clip)
        assert.deepEqual(
          loaded.filter((id) => id.includes('walk')),
          [clip],
        )
        d.interrupt()
        d.yieldRoot()
      }
      const task = taskStride(gaits, (id) => loaded.push(id))
      task.advance({ position: [0, 0, 0], yaw: 0, walking: true })
      assert.equal(task.frame(undefined), undefined)
      task.advance({ position: [0.2, 0, 0], yaw: 0, walking: true })
      assert.equal(task.frame(1)?.base?.id, clip)
      assert.equal(loaded.at(-1), clip)
    } finally {
      d.dispose()
    }
  }
  assert.throws(() => plannedGait('走过去', []))
  assert.throws(() => plannedGait('合成步态', ['captured']))
})

test('heel strike, planted sole, push-off and free swing are separate phases', async () => {
  const { rocker } = await import('../src/motion/pose/stride')
  const { swingProgress } = await import('../src/motion/route')
  assert.ok(rocker(0).pitch < 0)
  assert.equal(rocker(0.2).pitch, 0)
  assert.ok(rocker(0.48).pitch > 0 && rocker(0.48).flight === 0)
  assert.equal(swingProgress(0.53), 0)
  assert.ok(rocker(0.68).flight > 0.9)
  assert.equal(swingProgress(1), 1)
})
