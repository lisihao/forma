import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { taskMotion } from '../src/habitat/task-motion'
import type { ActorLocomotion } from '../src/plugins/types'

test('task follows a live leased part, reaches it, settles, then returns on completion', () => {
  const owner = {},
    actor = {},
    lease = {},
    target = new THREE.Vector3(2, 1, 2)
  let pose: ActorLocomotion | undefined,
    points = 0,
    clears = 0,
    frames = 0
  const machine = taskMotion({
    owner: () => owner,
    actor: () => actor,
    lease: () => lease,
    position: () => new THREE.Vector3(0, 0, 0),
    home: () => new THREE.Vector3(),
    target: (id, part) => (id === 'desk' && part === 'glass' ? target : undefined),
    table: () => new THREE.Box3(new THREE.Vector3(1, 0, 1), new THREE.Vector3(3, 1, 3)),
    apply: (value) => {
      pose = value
    },
    point: () => {
      points++
    },
    clear: () => {
      clears++
    },
    request() {},
  })
  const task = { id: 'job', phase: 'started' as const, targetId: 'desk', partName: 'glass' }
  machine.set(task)
  while (machine.step(++frames * 16) && frames < 500) {}
  assert.ok(frames > 1 && frames < 500)
  assert.equal(points, 1)
  assert.equal(pose?.walking, false)
  assert.equal(machine.active(), false)
  machine.set({ ...task, phase: 'completed' })
  while (machine.step(++frames * 16) && frames < 1000) {}
  assert.equal(machine.diagnostics(), null)
  assert.equal(pose, undefined)
  assert.ok(clears > 0)
})

test('unavailable or replaced targets do not create a gesture or a perpetual frame loop', () => {
  const owner = {},
    actor = {},
    first = {},
    replacement = {}
  let lease: object | undefined,
    points = 0
  const machine = taskMotion({
    owner: () => owner,
    actor: () => actor,
    lease: () => lease,
    position: () => new THREE.Vector3(),
    home: () => new THREE.Vector3(),
    target: () => (lease ? new THREE.Vector3(2, 1, 1) : undefined),
    table: () => undefined,
    apply() {},
    point: () => {
      points++
    },
    clear() {},
    request() {},
  })
  machine.set({ id: 'job', phase: 'started', targetId: 'object' })
  assert.equal(machine.step(0), false)
  assert.equal(machine.active(), false)
  lease = first
  assert.equal(machine.step(16), true)
  lease = replacement
  assert.equal(machine.step(32), false)
  assert.equal(machine.diagnostics(), null)
  assert.equal(points, 0)
})

test('the active task replans from the live anchor after the object moves', () => {
  const identity = {},
    actor = {},
    lease = {},
    anchor = new THREE.Vector3(1, 1, 1)
  let points = 0,
    position: ActorLocomotion | undefined,
    frame = 0
  const machine = taskMotion({
    owner: () => identity,
    actor: () => actor,
    lease: () => lease,
    position: () => new THREE.Vector3(),
    home: () => new THREE.Vector3(),
    target: () => anchor,
    table: () => undefined,
    apply(value) {
      position = value
    },
    point() {
      points++
    },
    clear() {},
    request() {},
  })
  machine.set({ id: 'job', phase: 'working', targetId: 'object' })
  while (machine.step(++frame * 16) && frame < 800) {}
  assert.equal(points, 1)
  const before = position!.position.slice()
  anchor.x += 1
  assert.equal(machine.step(++frame * 16), true)
  while (machine.step(++frame * 16) && frame < 1600) {}
  assert.equal(points, 2)
  assert.notDeepEqual(position!.position, before)
})

test('a requested missing part never falls back to an unrelated whole object', () => {
  const owner = {},
    actor = {},
    lease = {},
    wanted: string[] = []
  let points = 0
  const machine = taskMotion({
    owner: () => owner,
    actor: () => actor,
    lease: () => lease,
    position: () => new THREE.Vector3(),
    home: () => new THREE.Vector3(),
    target: (_id, part) => {
      wanted.push(part ?? 'whole')
      return part === 'unknown-part' ? undefined : new THREE.Vector3(1, 1, 1)
    },
    table: () => undefined,
    apply() {},
    point: () => {
      points++
    },
    clear() {},
    request() {},
  })
  machine.set({ id: 'job', phase: 'working', targetId: 'object', partName: 'unknown-part' })
  assert.equal(machine.step(16), false)
  assert.equal(machine.active(), false)
  assert.deepEqual(wanted, ['unknown-part'])
  assert.equal(points, 0)
})

test('only measured fingertip contact moves a task tool, which expires on lease loss', () => {
  const actor = {},
    owner = {}
  let lease = {},
    releases = 0,
    samples = 0,
    error = 0.02,
    pose: ActorLocomotion | undefined
  const target = new THREE.Vector3(0, 1, 0.3)
  const tool = {
    standing: new THREE.Vector3(),
    facing: 0,
    target,
    scan: () => target.clone(),
    sample() {
      samples++
    },
    dispose() {
      releases++
    },
  }
  const machine = taskMotion({
    owner: () => owner,
    actor: () => actor,
    lease: () => lease,
    position: () => new THREE.Vector3(),
    home: () => new THREE.Vector3(),
    target: () => target,
    table: () => undefined,
    apply: (value) => {
      pose = value
    },
    point() {
      assert.fail('transient input must not point at an unrelated design')
    },
    clear() {},
    request() {},
    mount: () => tool,
    fingertip: () => pose?.touch?.target.clone().addScalar(error),
  })
  const task = { id: 'read', phase: 'started' as const, targetId: 'reference' }
  machine.set(task, () => tool)
  machine.step(0)
  machine.step(800)
  assert.equal(samples, 0)
  error = 0.002
  machine.step(1100)
  assert.equal(samples, 1)
  machine.step(2200)
  assert.equal(machine.active(), false)
  assert.equal(machine.diagnostics()?.surface?.scanning, false)
  lease = {}
  assert.equal(machine.step(2300), false)
  machine.dispose()
  assert.equal(releases, 1)
  assert.equal(pose, undefined)
})

test('sparse paints cover the elapsed approach and still require a measured fingertip', () => {
  const owner = {},
    target = new THREE.Vector3(0, 1, 1.8)
  let samples = 0
  const machine = taskMotion({
    owner: () => owner,
    actor: () => owner,
    lease: () => owner,
    position: () => new THREE.Vector3(),
    home: () => new THREE.Vector3(),
    target: () => target,
    table: () => undefined,
    apply() {},
    point() {
      assert.fail('unexpected point')
    },
    clear() {},
    request() {},
    mount: (create) => create(new THREE.Scene(), new THREE.Box3(), new THREE.Vector3()),
    fingertip: () => target.clone(),
  })
  machine.set({ id: 'touch', targetId: 'radio', phase: 'started' }, () => ({
    standing: new THREE.Vector3(0, 0, 1.4),
    facing: 0,
    target,
    scan: () => target,
    sample() {
      samples++
    },
    dispose() {},
  }))
  for (const t of [0, 1000, 2000, 3000]) machine.step(t)
  assert.equal(samples, 0)
  machine.step(5500)
  assert.equal(samples, 1)
  machine.step(6700)
  assert.equal(machine.active(), false)
  machine.dispose()
})
