import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group, PerspectiveCamera, Texture, Vector3, Quaternion } from 'three'
import type { ActorContext } from '../src/plugins/types'
import type { MotionFrame } from '../src/motion/contracts'
import { mountReal, resources } from '../plugins/actor-gnm-real'
import { createActor } from '../plugins/actor-gnm-real/runtime'
import { decodePack } from '../plugins/actor-gnm-real/pack'
import { startingLooks } from '../plugins/actor-gnm-real/customize'
import '../src/plugins/catalog'

test('each gait locks the supporting foot on GNM after a height change without double pitching or a fresh download', async (t) => {
  const src = decodePack(readFileSync('public' + resources[0]))
  const controller = new AbortController()
  const root = new Group(),
    camera = new PerspectiveCamera()
  camera.position.set(0, 1.5, 2.6)
  const ctx = {
    root,
    camera,
    signal: controller.signal,
    request() {},
    error(m: string) {
      assert.fail(m)
    },
  } as unknown as ActorContext
  const actor = createActor(ctx, src, new Texture(), new Texture())
  const mounted = mountReal(ctx, async () => actor)
  await new Promise((r) => setImmediate(r))
  const loads: string[] = []
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const files = Object.getOwnPropertyDescriptor(globalThis, '__formaResource')
  const restore = (id: string, d?: PropertyDescriptor) =>
    d ? Object.defineProperty(globalThis, id, d) : Reflect.deleteProperty(globalThis, id)
  t.after(() => {
    mounted.dispose()
    restore('location', prior)
    restore('__formaResource', files)
  })
  Object.defineProperty(globalThis, 'location', {
    value: new URL('http://127.0.0.1/'),
    configurable: true,
  })
  Object.defineProperty(globalThis, '__formaResource', {
    configurable: true,
    value: async (path: string) => {
      loads.push(path)
      return readFileSync('public' + path)
    },
  })
  assert.equal(mounted.canManipulate?.(), false)
  assert.deepEqual(mounted.motionCaps?.()?.gripHands, [])
  assert.equal(loads.length, 0)
  const ids = ['mesh-walk-female', 'accad-walk-cycle']
  await mounted.prepareMotion!(ids, controller.signal)
  assert.equal(mounted.motionCaps!()?.gaits[0], 'captured')
  mounted.locomote!({ position: [0, 0, 0], yaw: 0, walking: true })
  mounted.tick!(1)
  mounted.locomote!({ position: [0, 0, 0.24], yaw: 0, walking: true })
  mounted.tick!(1.24)
  assert.equal(mounted.motionReport!()?.gait?.id, 'accad-walk-cycle')
  mounted.locomote!(undefined)
  const mesh = actor.root
  const before = actor.diagnostics()
  for (const [i, id] of ids.entries()) {
    if (i) mounted.previewAppearance!({ adapterData: { 'gnm-real': startingLooks[1].value } })
    const anchor = new Vector3()
    for (const x of [0.16, 0.2, 0.25]) {
      const cycle = x + 0.5 * (1 - i)
      const stride = i ? 1.22 : 1.08
      const f: MotionFrame = {
        epoch: i,
        requestId: 'walk',
        phase: 'approach',
        phaseS: 0,
        u: 0.5,
        rootOwner: 'navigation',
        root: [0, 0, cycle * stride],
        yaw: 0,
        hands: 'free',
        seated: 0,
        clearance: 0,
        base: { id, tS: cycle * (i ? 1.2 : 4 / 3), weight: 1 },
        layers: [],
        swing: 0,
        travel: cycle * stride,
        stride,
        mode: 'live',
      }
      mounted.setMotion!(f)
      mounted.tick!(2 + x)
      const m = mounted.motionReport!()!
      assert.ok(m.support[0], id)
      if (x === 0.16) anchor.fromArray(m.feet[0])
      assert.ok(anchor.distanceTo(new Vector3(...m.feet[0])) < 0.0001)
      const direction = new Vector3(0, 0, 1).applyQuaternion(
        mesh.skeleton.bones[62].getWorldQuaternion(new Quaternion()),
      )
      assert.ok(Math.abs(Math.asin(-direction.y) - 0.563) < 1e-5)
      assert.ok(mesh.skeleton.bones.slice(64).some((b) => Math.abs(b.quaternion.w) < 0.99999))
      assert.ok(mesh.skeleton.bones.every((b) => b.matrixWorld.elements.every(Number.isFinite)))
    }
  }
  const after = actor.diagnostics()
  assert.ok(after.motionBinding.generation > before.motionBinding.generation)
  assert.notDeepEqual(after.pivot, before.pivot)
  assert.equal(loads.length, 2)
  assert.ok(loads.every((p) => p.endsWith('.vrma')))
})
