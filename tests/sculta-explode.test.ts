import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createExplosion } from '../plugins/forge-sculta/explode'

function fixture() {
  const group = new THREE.Group()
  group.scale.setScalar(0.01)
  const mesh = (key: string, x: number, y: number) => {
    const value = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    value.name = `${key} / 1`
    value.userData.partKey = key
    value.position.set(x, y, 0)
    group.add(value)
    return value
  }
  const a = mesh('body', 0, 1)
  const a2 = mesh('body', 1, 1)
  const b = mesh('rim', 0.5, 1)
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1))
  shadow.name = 'Contact shadow'
  group.add(shadow)
  return { group, a, a2, b, shadow }
}

test('groups primitives, separates concentric parts and restores geometry and shadow', () => {
  const { group, a, a2, b, shadow } = fixture()
  const original = [a, a2, b].map((mesh) => mesh.position.clone())
  let changes = 0
  const animation = createExplosion(group, () => changes++)
  assert.equal(animation.count, 2)
  animation.set(true, true)
  assert.equal(animation.amount, 1)
  assert.deepEqual(
    a.position.clone().sub(original[0]).toArray(),
    a2.position.clone().sub(original[1]).toArray(),
  )
  assert.notDeepEqual(
    a.position.clone().sub(original[0]).toArray(),
    b.position.clone().sub(original[2]).toArray(),
  )
  assert.equal(shadow.visible, false)
  assert.ok(Math.min(...[a, a2, b].map((m) => m.position.y - 1)) >= 0)
  assert.equal(group.scale.x, 0.01)
  animation.set(false, true)
  assert.deepEqual(
    [a, a2, b].map((mesh) => mesh.position.toArray()),
    original.map((p) => p.toArray()),
  )
  assert.equal(shadow.visible, true)
  assert.equal(changes, 2)
})

test('reverses in flight and stops requesting frames at the endpoint and disposal', () => {
  const oldRequest = globalThis.requestAnimationFrame
  const oldCancel = globalThis.cancelAnimationFrame
  let id = 0
  const pending = new Map<number, FrameRequestCallback>()
  globalThis.requestAnimationFrame = (callback) => {
    pending.set(++id, callback)
    return id
  }
  globalThis.cancelAnimationFrame = (key) => {
    pending.delete(key)
  }
  const step = (time: number) => {
    const callbacks = [...pending.values()]
    pending.clear()
    callbacks.forEach((callback) => callback(time))
  }
  try {
    const { group } = fixture()
    const animation = createExplosion(group, () => {})
    animation.set(true)
    step(0)
    step(210)
    assert.ok(animation.amount > 0 && animation.amount < 1)
    animation.set(false)
    assert.equal(pending.size, 1)
    step(220)
    step(500)
    assert.equal(animation.amount, 0)
    assert.equal(pending.size, 0)
    animation.set(true)
    animation.dispose()
    assert.equal(pending.size, 0)
    assert.equal(animation.amount, 0)
  } finally {
    globalThis.requestAnimationFrame = oldRequest
    globalThis.cancelAnimationFrame = oldCancel
  }
})
