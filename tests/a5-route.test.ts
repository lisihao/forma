import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frame, defaultOrbit, sampleLens, calibrate, type FrameSpec } from '../src/spatial/interior'
import { samples } from '../src/home/selection'
const baseRoom = { w: 7, d: 7, clearance: 1, obstacles: [], route: [] as { x: number; z: number }[] }
const model = samples()[0].model!
const spec = (route: { x: number; z: number }[], count = 2): FrameSpec => ({
  room: { ...baseRoom, route },
  source: calibrate(baseRoom, sampleLens),
  sample: false,
  orbit: defaultOrbit('plan'),
  actors: [
    {
      owner: 9,
      alert: true,
      pose: { x: 3, z: 3, yaw: 0.2 },
      model: { ...model, pieces: Array.from({ length: count }, () => ({ ...model.pieces[0] })) },
    },
  ],
  guides: true,
  warn: true,
  debug: false,
})
test('empty, single point, and multi segment routes retain exact endpoints', () => {
  for (const route of [
    [],
    [{ x: 1.2, z: 3.4 }],
    [
      { x: 0.5, z: 2 },
      { x: 4, z: 2 },
      { x: 4, z: 6 },
    ],
  ]) {
    const a = frame(spec(route), 1.5).view.assembly
    assert.equal(a[9], route.length)
    assert.equal(a[10], 2)
    assert.equal(a[12], route.length ? 2 : 0)
    assert.deepEqual(
      a.slice(15 + 2 * 18),
      route.flatMap((p) => [p.x, p.z]),
    )
    assert.equal(a[15 + 14], 9)
    assert.equal(a[15 + 18 + 14], 9)
  }
})
test('220 pieces and 512 points fit the agreed worker buffer exactly', () => {
  const route = Array.from({ length: 512 }, (_, i) => ({ x: i / 100, z: Math.sin(i / 10) }))
  const a = frame(spec(route, 220), 1).view.assembly
  assert.equal(a[9], 512)
  assert.equal(a[10], 220)
  assert.equal(a.length + 15, 30 + 220 * 18 + 512 * 2)
  assert.deepEqual(
    a.slice(15 + 220 * 18),
    route.flatMap((p) => [p.x, p.z]),
  )
  assert.throws(() => frame(spec(route, 221), 1))
  assert.throws(() => frame(spec([...route, { x: 0, z: 0 }]), 1))
})
test('invalid route data fails and inspect mode suppresses guides', () => {
  for (const point of [
    { x: NaN, z: 0 },
    { x: 0, z: Infinity },
    { x: 1_000_001, z: 0 },
  ])
    assert.throws(() => frame(spec([point]), 1))
  const s = spec([{ x: 1, z: 2 }])
  s.orbit = defaultOrbit('inspect')
  assert.equal(frame(s, 1).view.assembly[12], 0)
})

test('an orbit changes the physical eye while preserving the subject on screen', async () => {
  const { lensFor, project } = await import('../src/spatial/interior')
  const scene = spec([])
  scene.orbit = defaultOrbit('room')
  const target = { x: 3.6, y: 1.25, z: 1.72 }
  scene.framing = { target, span: 0.47, height: 0.55, at: { x: 0.5, y: 0.49 }, orbitDistance: 1.55 }
  let first = 0
  for (const slide of [-0.74, 0, 0.74]) {
    scene.orbit.slide = slide
    const camera = lensFor(scene, 2.28)
    assert.ok(Math.abs(Math.hypot(camera.x - target.x, camera.z - target.z) - 1.55) < 1e-7)
    const uv = project(camera, target)
    assert.ok(Math.abs(uv.x - 0.5) + Math.abs(uv.y - 0.49) < 1e-7)
    if (slide === -0.74) first = camera.x
    if (slide === 0.74) assert.ok(Math.abs(camera.x - first) > 1.7)
  }
  scene.framing.orbitDistance = 0
  assert.throws(() => lensFor(scene, 2.28), /环绕/)
})
