import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {
  elevation,
  groundHeight,
  growing,
  seaLevel,
  trail,
} from '../plugins/world-coastal-valley/landscape'
import {
  recovery,
  recoverySeconds,
  stepRadius,
  trampleField,
} from '../plugins/world-coastal-valley/trample'
import { addMeadow } from '../plugins/world-coastal-valley/meadow'
import { coastalUniforms } from '../plugins/world-coastal-valley/uniforms'
import { lightningPulse, outdoorWeather } from '../plugins/world-coastal-valley/weather'
import type { WorldContext } from '../src/plugins/types'

test('deck, open gate, bluff and hill trail form a continuous dry walk', () => {
  assert.equal(groundHeight(4, 2), 0)
  assert.equal(groundHeight(-4.5, -10), 0)
  assert.equal(groundHeight(11, -10), 0.29)
  assert.equal(groundHeight(2, -30), seaLevel)
  assert.ok(elevation(2, -29) < seaLevel)
  assert.equal(growing(4, 2), false)
  assert.equal(growing(11, 2.5), true)
  const route = [
    [7, 2.5],
    [14, 2.5],
    [16, 9],
    [21, 12],
    [12, 17],
    [5, 8],
    [5, 4.5],
  ]
  let lowest = Infinity,
    highest = -Infinity
  for (let i = 1; i < route.length; i++) {
    const [x, z] = route[i - 1],
      [endX, endZ] = route[i]
    let last = groundHeight(x, z)
    for (let n = 0; n <= 100; n++) {
      const a = x + ((endX - x) * n) / 100,
        b = z + ((endZ - z) * n) / 100
      const y = groundHeight(a, b)
      assert.ok(Math.abs(last - y) < 0.09 && y > seaLevel + 0.8)
      if (growing(a, b)) assert.equal(y, elevation(a, b))
      last = y
      lowest = Math.min(lowest, y)
      highest = Math.max(highest, y)
    }
  }
  assert.ok(highest - lowest > 1.65)
  assert.ok(trail(10, 8.5) < 0.25 && trail(10, 6) > 1)
})

test('directional pressure parts both sides, persists behind the walker and clears exactly once', () => {
  const field = trampleField()
  assert.equal(field.step(0, { x: 10, z: 6 }), false)
  assert.equal(field.step(0.2, { x: 10, z: 6.6 }), true)
  const image = field.texture.image
  const sample = (x: number, z: number) => {
    const i = Math.floor(((x - field.origin.x) * image.width) / field.extent)
    const j = Math.floor(((z - field.origin.y) * image.height) / field.extent)
    const k = (j * image.width + i) * 4
    return Array.from(image.data!.slice(k, k + 3))
  }
  assert.ok(sample(10, 6.6)[1] > 180)
  assert.ok(sample(9.6, 6.6)[0] < 128 && sample(10.4, 6.6)[0] > 128)
  assert.equal(sample(10 + stepRadius + 0.1, 6.6)[2], 0)
  const pressure = sample(10, 6.6)[2]
  assert.ok(pressure >= 250)
  assert.equal(field.step(2.8), true)
  assert.ok(sample(10, 6.6)[2] < pressure && sample(10, 6.6)[2] > 0)
  assert.equal(field.step(0.2 + recoverySeconds), false)
  assert.equal(field.count(), 0)
  assert.equal(sample(10, 6.6)[2], 0)
  const version = field.texture.version
  field.step(10, { x: 4, z: 6 })
  field.step(11, { x: 17, z: 16 })
  assert.equal(field.count(), 0)
  assert.equal(field.texture.version, version)
  assert.deepEqual(
    [recovery(0), recovery(0.5), recovery(3.24), recovery(7)].map((x) => Math.round(x * 100)),
    [100, 100, 50, 0],
  )
  field.dispose()
})

test('the weather law owns the settled sky, a flash expires, demo cannot clear a real risk', () => {
  let paints = 0
  const ctx = {
    lighting: {
      sun: new THREE.DirectionalLight(),
      fill: new THREE.DirectionalLight(),
      hemi: new THREE.HemisphereLight(),
      lamp: new THREE.PointLight(),
      sky: new THREE.Color(),
      fog: new THREE.Fog(0, 1, 2),
    },
    request: () => {
      paints++
    },
  } as WorldContext
  const u = coastalUniforms(),
    weather = outdoorWeather(ctx, u, false)
  weather.sync(1)
  assert.equal(weather.step(0), false)
  const initial = weather.read()
  assert.equal(initial.minutes, 1172)
  assert.ok(Math.abs(initial.elevation - 15) < 0.001)
  weather.sync(0.5)
  assert.equal(weather.read().storm, 0.5)
  weather.sync(0)
  assert.ok(weather.step(1000))
  assert.equal(u.uFlash.value, 1)
  assert.ok(lightningPulse(0.2) > lightningPulse(0.16))
  for (let t = 1100; t < 2500; t += 100) weather.step(t)
  assert.equal(weather.step(2500), false)
  assert.equal(u.uFlash.value, 0)
  weather.control({ lightning: true })
  assert.ok(weather.step(3000))
  for (let i = 1; i <= 56; i++) weather.step(3000 + i * 100)
  assert.equal(u.uStrike.value, 1)
  weather.control({ lightning: false })
  assert.equal(weather.step(8700), false)
  assert.equal(u.uStorm.value, 1)
  weather.sync(1)
  assert.equal(u.uStorm.value, 0)
  assert.ok(u.uGold.value > 0.99)
  weather.control({ minutes: 720, breeze: true })
  assert.ok(weather.read().elevation > 50 && weather.step(8800))
  weather.control({ breeze: false, minutes: NaN })
  assert.equal(weather.read().minutes, 720)
  assert.equal(weather.step(8900), false)
  // Rebinding the two sides of a comparison cannot schedule a discharge.
  weather.sync(0)
  weather.sync(1)
  assert.equal(weather.step(9000), false)
  assert.equal(u.uFlash.value, 0)
  assert.equal(paints, 4)
})

test('the same meadow buffers thin in the distance and cull outside the 65 m field', () => {
  const meshes: THREE.Mesh[] = []
  const meadow = addMeadow(
    (geometry, material, name) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.name = name
      meshes.push(mesh)
      return mesh
    },
    coastalUniforms(),
    true,
    true,
  )
  const camera = new THREE.PerspectiveCamera(67, 1.5, 0.02, 180)
  const target = new THREE.Vector3(15, 1, 6)
  const tile = meshes.find(
    (m) => m.name === 'meadow-blade' && m.geometry.boundingBox?.containsPoint(target),
  )!
  assert.ok(tile)
  const geo = tile.geometry as THREE.InstancedBufferGeometry
  const roots = geo.getAttribute('root')
  const pose = (distance: number) => {
    camera.position.copy(geo.boundingSphere!.center)
    camera.position.z += distance + geo.boundingSphere!.radius
    camera.lookAt(geo.boundingSphere!.center)
    meadow.prepare(camera)
    assert.equal(geo.getAttribute('root'), roots)
    return tile.visible ? [geo.drawRange.count, geo.instanceCount] : []
  }
  assert.deepEqual(pose(21), [24, roots.count])
  const medium = pose(31)
  assert.equal(medium[0], 9)
  assert.ok(medium[1] < roots.count)
  const far = pose(52)
  assert.equal(far[0], 3)
  assert.ok(far[1] > 0 && far[1] < medium[1])
  assert.deepEqual(pose(66), [])
  assert.deepEqual(pose(10), [24, roots.count])
  assert.equal(meadow.stats().tracks, 0)
  meadow.dispose()
  for (const mesh of meshes) mesh.geometry.dispose()
  for (const mat of new Set(meshes.map((m) => m.material as THREE.Material))) mat.dispose()
})
