import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { portraitCamera, type PortraitReference } from '../src/habitat/portrait'

const near = (a: number, b: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`)
const reference = (): PortraitReference => ({
  origin: new THREE.Vector3(3, 0.2, -4),
  yaw: Math.PI / 2,
  head: new THREE.Vector3(3.1, 1.774, -4.1),
})
const setup = () => {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  return { camera, portrait: portraitCamera(camera), ref: reference() }
}

test('frames the mounted position, height, head and facing in world coordinates', () => {
  const { camera, portrait, ref } = setup()
  portrait.frame('full', 0, 0, ref, true)
  portrait.step(0, ref)
  near(camera.position.x, 3 + Math.cos(0.032) * 5.165)
  near(camera.position.z, -4)
  portrait.frame('face', 0, 0, ref, true)
  portrait.step(0, ref)
  near(camera.position.x, 3.1 + 1.01)
  near(camera.position.y, 1.774)
  near(camera.position.z, -4.1)
  portrait.frame('full', Math.PI, 0, ref, true)
  portrait.step(0, ref)
  near(camera.position.x, 3 - Math.cos(0.032) * 5.165)
})

test('uses the shortest angular path, interrupts smoothly, and stops on the exact final tick', () => {
  const { camera, portrait, ref } = setup()
  ref.yaw = 0
  portrait.frame('full', Math.PI - 0.1, 0, ref, true)
  portrait.step(0, ref)
  portrait.frame('full', -Math.PI + 0.1, 0, ref)
  assert.equal(portrait.step(210, ref), true)
  near(camera.position.x, ref.origin.x)
  assert.ok(camera.position.z < ref.origin.z)
  const previous = camera.position.clone()
  portrait.frame('face', 0, 210, ref)
  portrait.step(210, ref)
  near(camera.position.distanceTo(previous), 0)
  assert.equal(portrait.step(629, ref), true)
  assert.equal(portrait.step(630, ref), false)
  assert.equal(portrait.moving(), false)
  assert.equal(portrait.step(631, ref), false)
})

test('gesture takes over an intermediate shot and resize updates projection without motion', () => {
  const { camera, portrait, ref } = setup()
  portrait.frame('full', 0, 0, ref, true)
  portrait.step(0, ref)
  portrait.frame('face', 0, 0, ref)
  portrait.step(210, ref)
  const before = camera.position.clone()
  portrait.orbit(0, 0)
  portrait.step(210, ref)
  near(camera.position.distanceTo(before), 0)
  assert.equal(portrait.moving(), false)
  const zoom = camera.zoom
  camera.aspect = 0.3
  portrait.place(ref)
  assert.ok(camera.zoom < zoom)
  portrait.magnify(1.2)
  portrait.place(ref)
  assert.ok(camera.zoom > 0)
  portrait.frame(undefined, undefined, 300, ref)
  assert.equal(portrait.moving(), false)
  assert.equal(portrait.active(), false)
})

test('ignores placeholder head anchors and respects reduced motion', () => {
  const { camera, portrait, ref } = setup()
  ref.head = new THREE.Vector3(99, 1.2, 99)
  portrait.frame('face', 0, 0, ref, true)
  assert.equal(portrait.step(0, ref), false)
  near(camera.position.y, 0.2 + 1.574)
  assert.ok(camera.position.x < 10)
})

test('fits arbitrary offset and size bounds at front and back across phone aspects', () => {
  for (const aspect of [0.35, 0.6, 1.8, 3]) {
    for (const angle of [0, Math.PI, Math.PI / 3]) {
      for (const scale of [0.002, 1, 1000]) {
        const { camera, portrait, ref } = setup()
        camera.aspect = aspect
        ref.origin.set(0, 0, 0)
        ref.yaw = 0.4
        ref.head = undefined
        ref.bounds = new THREE.Box3(
          new THREE.Vector3(20, 10, -13).multiplyScalar(scale),
          new THREE.Vector3(24, 13, -11).multiplyScalar(scale),
        )
        portrait.frame('full', angle, 0, ref, true)
        portrait.step(0, ref)
        const { min, max } = ref.bounds
        for (const x of [min.x, max.x])
          for (const y of [min.y, max.y])
            for (const z of [min.z, max.z]) {
              const point = new THREE.Vector3(x, y, z).project(camera)
              assert.ok(
                Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && Math.abs(point.z) < 1,
                `aspect=${aspect} scale=${scale} point=${point.toArray()}`,
              )
            }
        portrait.frame(undefined, undefined, 1, ref)
        near(camera.near, 0.1)
        near(camera.far, 100)
      }
    }
  }
})

test('a supported bust fits down to the floor without moving its face target', () => {
  const { camera, portrait, ref } = setup()
  ref.pedestal = true
  ref.bounds = new THREE.Box3(new THREE.Vector3(2.7, 1.3, -4.2), new THREE.Vector3(3.3, 2, -3.8))
  for (const angle of [0, Math.PI]) {
    portrait.frame('full', angle, 0, ref, true)
    portrait.step(0, ref)
    for (const y of [ref.origin.y, ref.bounds.max.y])
      assert.ok(Math.abs(new THREE.Vector3(3, y, -4).project(camera).y) < 1)
  }
  portrait.frame('face', 0, 0, ref, true)
  portrait.step(0, ref)
  near(ref.head!.clone().project(camera).y, 0)
  near(ref.bounds.min.y, 1.3)
})
test('uses a real head when present, and reframes after asynchronous bounds arrive', () => {
  const { camera, portrait, ref } = setup()
  ref.head = undefined
  portrait.frame('full', 0, 0, ref, true)
  portrait.step(0, ref)
  portrait.orbit(10, 0)
  ref.bounds = new THREE.Box3(new THREE.Vector3(10, 20, 30), new THREE.Vector3(14, 28, 34))
  portrait.step(1, ref)
  const aim = new THREE.Vector3(12, 24, 32).project(camera)
  near(aim.x, 0)
  near(aim.y, 0)
  portrait.frame('face', 0, 2, ref, true)
  portrait.step(2, ref)
  const fallback = new THREE.Vector3(12, 26.56, 32).project(camera)
  near(fallback.x, 0)
  near(fallback.y, 0)
  ref.head = new THREE.Vector3(11, 21, 31)
  portrait.step(3, ref)
  const head = ref.head.clone().project(camera)
  near(head.x, 0)
  near(head.y, 0)
})
