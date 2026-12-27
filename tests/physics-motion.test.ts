import test from 'node:test'
import assert from 'node:assert/strict'
import { createKinematic } from '../src/physics/kinematic'
import { createDynamics } from '../plugins/physics-dynamics'
import type { PhysicsScene } from '../src/physics/types'

const scene: PhysicsScene = {
  objects: [
    {
      id: 'box',
      position: [0, 0, 0],
      articulation: {
        joints: [
          {
            id: 'door',
            part: 'door',
            type: 'revolute',
            axis: [0, 1, 0],
            pivot: [0, 0, 0],
            range: [0, 90],
            initial: 0,
          },
        ],
        colliders: [],
        slots: [
          { id: 'shelf', position: [0, 0, 0], size: [1, 1, 1], requiresJoint: { id: 'door', min: 60 } },
        ],
        dynamics: { mass: 1, friction: 0.5, restitution: 0.2, damping: 12 },
      },
    },
    { id: 'cup', position: [3, 0, 0], size: [0.2, 0.2, 0.2] },
    { id: 'large', position: [5, 0, 0], size: [2, 2, 2] },
  ],
}
const joint = { type: 'joint', id: 'box', joint: 'door', value: 120 } as const
const place = { type: 'place', id: 'box', slot: 'shelf', item: 'cup' } as const

test('kinematic motion clamps, gates and checks placement atomically', () => {
  const p = createKinematic()
  p.load(scene)
  assert.throws(() => p.act(place), /请先打开箱门/)
  p.act(joint)
  p.step(150)
  assert.ok(p.observe().joints.box_door > 0 && p.observe().joints.box_door < 90)
  p.step(150)
  assert.equal(p.observe().joints.box_door, 90)
  assert.throws(() => p.act({ ...place, item: 'large' }), /尺寸|边界/)
  p.act(place)
  assert.equal(p.observe().slots.box_shelf, 'cup')
  const before = p.snapshot()
  assert.throws(() => p.act(place), /占用/)
  assert.deepEqual(p.snapshot(), before)
  p.act({ type: 'take', id: 'box', slot: 'shelf' })
  assert.equal(p.observe().slots.box_shelf, null)
})

test('dynamics preserves snapshot across providers and falls to sleep deterministically', () => {
  const a = createKinematic()
  a.load(scene)
  a.act(joint)
  a.step(150)
  const b = createDynamics()
  b.load(scene)
  b.restore(a.snapshot())
  assert.deepEqual(b.snapshot(), a.snapshot())
  b.step(170)
  const c = createKinematic()
  c.load(scene)
  c.restore(b.snapshot())
  assert.deepEqual(c.snapshot(), b.snapshot())
  c.step(300)
  assert.equal(c.observe().joints.box_door, 90)
  c.act(place)
  const d = createDynamics()
  d.load(scene)
  d.restore(c.snapshot())
  d.act({ type: 'take', id: 'box', slot: 'shelf' })
  d.act(place)
  assert.ok(d.observe().heights.box_shelf > 0)
  const e = createDynamics()
  e.load(scene)
  e.restore(d.snapshot())
  d.step(2000)
  for (let i = 0; i < 20; i++) e.step(100)
  assert.deepEqual(d.snapshot(), e.snapshot())
  assert.equal(d.observe().heights.box_shelf, 0)
  assert.equal(d.observe().sleeping, true)
})

test('idle and very small movements settle exactly, drawer requires opening', () => {
  const drawer: PhysicsScene = structuredClone(scene)
  const articulation = drawer.objects[0].articulation!
  articulation.joints[0].type = 'prismatic'
  const p = createKinematic()
  p.load(drawer)
  const initial = p.snapshot()
  p.step(103.25)
  assert.deepEqual(p.snapshot(), initial)
  assert.throws(() => p.act(place), /请先拉开抽屉/)
  p.act({ ...joint, value: 1e-12 })
  assert.equal(p.observe().sleeping, false)
  p.step(300)
  assert.equal(p.observe().joints.box_door, 1e-12)
  assert.equal(p.observe().sleeping, true)
})

test('dynamics metadata, friction, restitution and heavy props', () => {
  const heavy: PhysicsScene = structuredClone(scene)
  heavy.objects[0].articulation!.dynamics = { mass: 14, friction: 0.5, restitution: 0.5, damping: 0.4 }
  const p = createDynamics()
  p.load(heavy)
  assert.equal(p.tier, 'browser-rigid')
  assert.equal(p.capabilities.rigidBody, false)
  assert.equal(p.capabilities.forceTorque, false)
  p.act(joint)
  let rebounded = false
  for (let i = 0; i < 150; i++) {
    p.step(10)
    if (p.snapshot().joints.box_door.velocity < 0) rebounded = true
  }
  assert.ok(rebounded)
  assert.equal(p.observe().joints.box_door, 90)
  assert.equal(p.observe().sleeping, true)
  const state = p.snapshot()
  state.joints.box_door = { value: 89, target: 90, velocity: 1000 }
  p.restore(state)
  p.step(10)
  assert.equal(p.observe().joints.box_door, 90)
  assert.ok(p.snapshot().joints.box_door.velocity < 0)
  const lowFriction = structuredClone(heavy)
  lowFriction.objects[0].articulation!.dynamics!.friction = 0
  const highFriction = structuredClone(heavy)
  highFriction.objects[0].articulation!.dynamics!.friction = 10
  const low = createDynamics(),
    high = createDynamics()
  low.load(lowFriction)
  high.load(highFriction)
  low.act(joint)
  high.act(joint)
  low.step(100)
  high.step(100)
  assert.ok(low.observe().joints.box_door > high.observe().joints.box_door)
})

test('zero-gravity placement rests without a drop and suspended rest survives switching', () => {
  const zero: PhysicsScene = structuredClone(scene)
  zero.gravity = [0, 0, 0]
  zero.objects[0].articulation!.joints[0].initial = 90
  const p = createDynamics()
  p.load(zero)
  p.act(place)
  assert.equal(p.observe().heights.box_shelf, 0)
  assert.equal(p.observe().sleeping, true)
  const state = p.snapshot()
  state.slots.box_shelf!.height = 0.05
  p.restore(state)
  const kinematic = createKinematic()
  kinematic.load(zero)
  kinematic.restore(p.snapshot())
  kinematic.step(100)
  assert.equal(kinematic.observe().heights.box_shelf, 0.05)
  assert.equal(kinematic.observe().sleeping, true)
})
