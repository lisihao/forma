import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createNavigation } from '../src/habitat/navigation.ts'
import { encodeViewpoint, parseViewpoint, type Viewpoint } from '../src/habitat/viewpoint.ts'

const win = new EventTarget()
Object.assign(globalThis, { window: win, document: { querySelector: () => null }, Element: class {} })
function setup() {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000)
  const nav = createNavigation(
    camera,
    { clientWidth: 800, clientHeight: 800 } as HTMLCanvasElement,
    () => {},
    false,
    () => {},
    () => {},
  )
  nav.configure({
    bounds: [-20, 20, -20, 20],
    bird: { eye: [0, 8, 0], target: [0, 8, -1] },
    walk: { eye: [0, 0, 0], target: [0, 1, -1] },
    groundHeight: (x: number) => x * 0.2,
  })
  return { camera, nav }
}
function tick(nav: ReturnType<typeof createNavigation>, count: number, start = 0) {
  for (let i = 0; i < count; i++) nav.step(start + i * 16)
}
function key(type: string, code: string) {
  const event = new Event(type, { cancelable: true })
  Object.assign(event, { code, altKey: false, ctrlKey: false, metaKey: false })
  win.dispatchEvent(event)
}

test('viewpoints round trip without precision loss and reject invalid data', () => {
  const pose: Viewpoint = { by: 'drone', at: [1.123456789123, -3, 8, Math.PI, -0.3, 1.23], sun: 1439 }
  assert.deepEqual(parseViewpoint(encodeViewpoint(pose)), pose)
  assert.equal(parseViewpoint('#at=1,2,3,4,5,6&sun=12&by=walk'), undefined)
  assert.equal(parseViewpoint('#at=1,2,3,4,0,1&sun=1440&by=walk'), undefined)
  assert.equal(parseViewpoint('#at=1,2,3,4,0,1&sun=1&sun=2&by=walk'), undefined)
  assert.throws(() => encodeViewpoint({ ...pose, sun: NaN }))
})

test('walking follows a slope, ground tap intersects terrain and motion settles', () => {
  const { camera, nav } = setup()
  nav.setMode('walk')
  tick(nav, 2, performance.now() + 1000)
  nav.drive(1, 0)
  tick(nav, 90, 2000)
  assert.ok(camera.position.x > 1)
  assert.ok(Math.abs(camera.position.y - (camera.position.x * 0.2 + 1.65)) < 1e-8)
  nav.drive(0, 0)
  tick(nav, 200, 4000)
  assert.equal(nav.moving(), false)
  const x = camera.position.x
  tick(nav, 10, 8000)
  assert.equal(camera.position.x, x)
  const goal = new THREE.Vector3(6, 1.2, -2)
  const ray = new THREE.Ray(camera.position.clone(), goal.clone().sub(camera.position).normalize())
  assert.equal(nav.ground(ray), true)
  tick(nav, 600, 10000)
  assert.ok(Math.hypot(camera.position.x - goal.x, camera.position.z - goal.z) < 0.12)
  assert.ok(Math.abs(camera.position.y - (camera.position.x * 0.2 + 1.65)) < 1e-8)
  assert.equal(nav.moving(), false)
  nav.dispose()
})

test('drone accepts keyboard and touch, and restores saved pose', () => {
  const { camera, nav } = setup()
  assert.equal(nav.snapshot(), undefined)
  nav.setMode('bird')
  tick(nav, 2, performance.now() + 1000)
  const initial = camera.position.clone()
  key('keydown', 'KeyW')
  key('keydown', 'KeyE')
  tick(nav, 100, 2000)
  key('keyup', 'KeyW')
  key('keyup', 'KeyE')
  tick(nav, 200, 4000)
  assert.ok(camera.position.y > initial.y && camera.position.z < initial.z)
  assert.equal(nav.moving(), false)
  const saved = nav.snapshot()!
  nav.drive(1, 0, -1)
  tick(nav, 100, 8000)
  nav.drive(0, 0)
  assert.equal(nav.restore(saved), true)
  assert.deepEqual(nav.snapshot(), saved)
  assert.equal(nav.moving(), false)
  nav.dispose()
})

test('restored viewpoints and free flight respect terrain and world limits', () => {
  const { camera, nav } = setup()
  assert.equal(nav.restore({ by: 'walk', at: [2, -900, 0, 0, 0, 1] }), true)
  assert.equal(camera.position.y, 2 * 0.2 + 1.65)
  assert.equal(nav.restore({ by: 'walk', at: [21, 1, 0, 0, 0, 1] }), false)
  assert.equal(nav.restore({ by: 'drone', at: [51, 10, 0, 0, 0, 1] }), false)
  assert.equal(nav.restore({ by: 'drone', at: [0, -1, 0, 0, 0, 1] }), false)
  assert.equal(nav.restore({ by: 'drone', at: [0, 55, 0, 0, 0, 1] }), false)
  assert.equal(nav.restore({ by: 'drone', at: [0, 10, 0, 0, 0, 100] }), false)
  assert.equal(parseViewpoint('#at=0,10,0,0,0,100&sun=1&by=drone'), undefined)
  assert.equal(nav.restore({ by: 'drone', at: [49.9, 53.9, 0, 0, 0, 1] }, true), true)
  assert.equal(nav.transitioning(), true)
  tick(nav, 2, performance.now() + 1000)
  assert.equal(nav.transitioning(), false)
  nav.drive(1, 0, 1)
  tick(nav, 500, 5000)
  assert.ok(camera.position.x <= 50 && camera.position.y <= 54)
  nav.drive(0, 0, -1)
  tick(nav, 1000, 14000)
  assert.ok(camera.position.y >= camera.position.x * 0.2 + 0.2 - 1e-9)
  nav.drive(0, 0, 0)
  tick(nav, 200, 32000)
  assert.equal(nav.moving(), false)
  nav.dispose()
})

test('sharing a dive to the meadow records the reachable endpoint even over open water', () => {
  const { nav, camera } = setup()
  assert.ok(nav.restore({ by: 'drone', at: [31, 14, -36, 0.6, -0.25, 1.4] }))
  nav.setMode('walk')
  nav.step(performance.now() + 80)
  assert.ok(nav.transitioning() && camera.position.z < -20)
  const share = nav.snapshot()!
  assert.equal(share.by, 'walk')
  assert.deepEqual(share.at.slice(0, 3), [0, 1.65, 0])
  nav.step(performance.now() + 1000)
  assert.deepEqual(nav.snapshot(), share)
  assert.ok(nav.restore(share))
  nav.dispose()
})
